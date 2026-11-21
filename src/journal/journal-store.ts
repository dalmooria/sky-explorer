// 도감(발견 일지)의 저장. localStorage 를 주입받는 순수 모듈이고 화면이 없다.
// 쓰기 전에 항상 저장소를 다시 읽는다(다른 탭의 변경을 지우거나 되살리지 않기 위해).
// 모든 저장소 접근은 try 안에서 하고, 실패는 결과로 돌려준다.
import { isValidComparison } from '../compare/compare';
import { parseRecord, type JournalRecord } from './record';

export const JOURNAL_KEY = 'sky-explorer:journal';
export const JOURNAL_BROKEN_KEY = 'sky-explorer:journal.broken';
const BROKEN_SLOTS = [JOURNAL_BROKEN_KEY, `${JOURNAL_BROKEN_KEY}.2`, `${JOURNAL_BROKEN_KEY}.3`];
export const JOURNAL_LIMIT = 400;
const PROBE_KEY = 'sky-explorer:journal.probe';

export type SaveResult = { ok: true } | { ok: false; reason: 'full' | 'storage' | 'newer' | 'duplicate' };
// 'newer': 저장된 값이 더 새로운 앱의 형식이라 이번 세션은 쓰지 않는다(status().newerFormat).
// 'duplicate': 같은 id 의 기록이 이미 있어 이번 기록은 저장하지 않았다(add 만. addMany 는 skippedDuplicate 로 센다).
export interface JournalStore {
  all(): readonly JournalRecord[];
  add(record: JournalRecord): SaveResult;
  addMany(records: readonly JournalRecord[]): { added: number; skippedDuplicate: number; skippedFull: number; result: SaveResult };
  remove(id: string): SaveResult;
  reload(): void;
  subscribe(listener: () => void): () => void;
  /**
   * writable: 마지막 쓰기 시도(또는 처음의 시험 쓰기 setItem)가 성공했는가. 시험 쓰기 뒤의 removeItem 실패는 세지 않는다.
   * deletable: 지금 저장된 것보다 크지 않은 쓰기(지우기)는 될 수 있는가. 늘리는 쓰기(기록, 가져오기)가 던지며 실패하면
   *   같은 값을 그대로 다시 써 보아 정한다(저장 공간이 가득 찬 때는 늘리는 쓰기만 실패한다). 지우기가 실패하거나,
   *   쓴 값과 다른 값이 남거나, 저장소를 읽을 수 없거나, 깨진 값을 옮기지 못했거나, 더 새 형식이면 false.
   *   writable 이 false 여도 deletable 이면 지우기는 할 수 있다(지운 뒤에는 다시 기록할 수 있다). 시도는 늘 한다.
   * recoveredBroken: 깨진 값을 .broken 사본으로 옮긴 적이 있는가.
   * unreadable: 지금 읽을 수 없어 그대로 보관만 하는 항목 수(all() 에는 없고 400 한도에는 든다. 내보내기에도 없다).
   *   지금 형식으로 읽을 수 없는 객체, 기록이 아닌 값(수, 글, null, 배열), 앞의 기록과 id 가 같은데 내용이 다른 기록.
   * newerFormat: 저장된 값이 더 새 형식이다. 건드리지 않고 이번 세션은 읽기 전용이다.
   */
  status(): { writable: boolean; deletable: boolean; recoveredBroken: boolean; unreadable: number; newerFormat: boolean };
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultStorage(): Store | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

type Parsed =
  | { kind: 'ok'; records: JournalRecord[]; pass: unknown[] }
  | { kind: 'newer' }
  | { kind: 'broken' };

const isObjectLike = (x: unknown): boolean => typeof x === 'object' && x !== null && !Array.isArray(x);

/** 저장된 글을 읽는다. 맞는 기록은 records, 나머지는 모두 pass(그대로 보관하고 다시 쓸 때마다 그대로 쓴다):
 *  지금 읽을 수 없는 객체, 객체가 아닌 값, 앞의 기록과 id 가 같은데 내용이 다른 기록. 내용까지 같은 기록은 하나로 친다. */
function parseStored(raw: string): Parsed {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { kind: 'broken' };
  }
  if (!isObjectLike(value)) return { kind: 'broken' };
  const env = value as { v?: unknown; records?: unknown };
  if (typeof env.v === 'number' && env.v > 1) return { kind: 'newer' };
  if (!Array.isArray(env.records)) return { kind: 'broken' };
  if (env.v !== 1) return { kind: 'broken' };
  const records: JournalRecord[] = [];
  const pass: unknown[] = [];
  const seen = new Map<string, string>(); // id → 읽은 기록의 JSON
  for (const item of env.records as unknown[]) {
    if (!isObjectLike(item)) {
      pass.push(item);
      continue;
    }
    const r = parseRecord(item);
    let ok = r !== null;
    if (r && r.kind === 'comparison') {
      try {
        ok = isValidComparison(r);
      } catch {
        ok = false;
      }
    }
    if (!r || !ok) {
      pass.push(item);
      continue;
    }
    const json = JSON.stringify(r);
    const first = seen.get(r.id);
    if (first !== undefined) {
      if (first !== json) pass.push(item); // 다른 기록이다: 지우지 않고 보관한다
      continue;
    }
    seen.set(r.id, json);
    records.push(r);
  }
  return { kind: 'ok', records, pass };
}

const serialise = (records: readonly JournalRecord[]): string => JSON.stringify(records);

export function createJournalStore(deps: { storage?: Store | null }): JournalStore {
  const storage: Store | null = deps.storage === undefined ? defaultStorage() : deps.storage;
  let records: JournalRecord[] = [];
  let pass: unknown[] = [];
  let newerFormat = false;
  let snapshot = serialise(records);
  let writable = false;
  let deletable = false;
  let recoveredBroken = false;
  /**
   * 쓴 값과 다른 값이 저장소에 남았고(망가진 사본) 되돌려 놓지도 못했을 때: 그 값(raw)과 그 쓰기 직전에 저장소에 있던 목록.
   * 저장소에 그 값이 그대로 있는 동안은 그 목록을 저장된 것으로 본다(망가진 값을 깨진 값으로 옮기고 빈 목록을 쓰지 않는다).
   * 그 값은 이 저장소가 가진 목록의 망가진 사본일 뿐이라 .broken 칸에 옮기지 않는다(칸을 채우면 진짜 깨진 값을 옮길 곳이 없어진다).
   */
  let held: { raw: string | null; records: JournalRecord[]; pass: unknown[] } | null = null;
  let probeLeft = false;
  let cache: { raw: string; parsed: Extract<Parsed, { kind: 'ok' }> } | null = null;
  const listeners = new Set<() => void>();

  type Fresh =
    | { kind: 'ok'; records: JournalRecord[]; pass: unknown[]; raw: string | null }
    | { kind: 'unreadable' }
    | { kind: 'stuck' }
    | { kind: 'newer' };

  /** 깨진 값의 사본을 .broken, .broken.2, .broken.3 중 하나에 둔다. 다른 값이 든 칸은 덮어쓰지 않는다. 읽어서 확인된 뒤에만 true. */
  function keepCopy(raw: string): boolean {
    for (const slot of BROKEN_SLOTS) {
      try {
        const existing = storage!.getItem(slot);
        if (existing === raw) return true;
        if (existing !== null && existing !== undefined) continue;
        storage!.setItem(slot, raw);
        return storage!.getItem(slot) === raw;
      } catch {
        return false;
      }
    }
    return false;
  }

  /** 저장소를 지금 다시 읽는다. 깨진 값은 사본을 확인한 뒤에만 옮긴다. 못 옮기면 'stuck'(원래 값을 건드리지 않는다). */
  function readFresh(): Fresh {
    if (!storage) return { kind: 'unreadable' };
    let raw: string | null;
    try {
      raw = storage.getItem(JOURNAL_KEY);
    } catch {
      return { kind: 'unreadable' };
    }
    const now = raw === null || raw === undefined ? null : String(raw);
    if (held) {
      if (now === held.raw) return { kind: 'ok', records: held.records, pass: held.pass, raw: now };
      held = null; // 다른 쪽이 값을 바꿨다: 그 값을 따른다
    }
    if (now === null) return { kind: 'ok', records: [], pass: [], raw: null };
    const text = now;
    if (cache && cache.raw === text) return { kind: 'ok', records: cache.parsed.records, pass: cache.parsed.pass, raw: text };
    const parsed = parseStored(text);
    if (parsed.kind === 'ok') {
      cache = { raw: text, parsed };
      return { ...parsed, raw: text };
    }
    if (parsed.kind === 'newer') return { kind: 'newer' };
    if (!keepCopy(text)) {
      writable = false;
      return { kind: 'stuck' };
    }
    recoveredBroken = true;
    try {
      storage.removeItem(JOURNAL_KEY);
    } catch {
      // 지우지 못해도 사본은 안전하다. 다음 쓰기가 덮어쓴다.
    }
    return { kind: 'ok', records: [], pass: [], raw: null };
  }

  /** 지금 저장된 값을 같은 값으로 다시 써 본다(늘지 않는 쓰기). 그대로 읽히면 true. 저장된 값이 없거나 그새 바뀌었으면 false. */
  function rewrites(raw: string | null): boolean {
    if (raw === null || !storage) return false;
    try {
      if (storage.getItem(JOURNAL_KEY) !== raw) return false;
      storage.setItem(JOURNAL_KEY, raw);
      return storage.getItem(JOURNAL_KEY) === raw;
    } catch {
      return false;
    }
  }

  /**
   * 쓴 값(text)과 다른 값(back)이 남았다. back 이 읽을 수 있는 값이면(다른 탭이 썼다) 그대로 따른다.
   * 아니면 쓰기 전의 값(fresh.raw)을 되돌려 놓아 보고, 그래도 안 되면 held 로 쓰기 전의 목록을 붙들어 둔다.
   */
  function keepWhatWasThere(fresh: Extract<Fresh, { kind: 'ok' }>, back: string | null): void {
    if (back !== null && parseStored(back).kind !== 'broken') return;
    if (fresh.records.length === 0 && fresh.pass.length === 0) return; // 잃을 것이 없다
    let now: string | null = back;
    try {
      if (fresh.raw !== null) storage!.setItem(JOURNAL_KEY, fresh.raw);
      const g = storage!.getItem(JOURNAL_KEY);
      now = g === null || g === undefined ? null : String(g);
    } catch {
      // 되돌리지 못했다: 아래에서 붙들어 둔다
    }
    if (now !== null && now === fresh.raw) return; // 되돌려 놓았다
    held = { raw: now, records: fresh.records, pass: fresh.pass };
  }

  function setMemory(next: JournalRecord[]): void {
    const s = serialise(next);
    records = next;
    if (s === snapshot) return;
    snapshot = s;
    for (const l of [...listeners]) {
      if (!listeners.has(l)) continue; // 도는 중에 구독을 끊은 것은 부르지 않는다
      try {
        l();
      } catch (e) {
        console.error('journal listener failed', e);
      }
    }
  }

  function adopt(fresh: Fresh): void {
    if (fresh.kind === 'ok') {
      pass = fresh.pass;
      newerFormat = false;
      setMemory(fresh.records);
    } else if (fresh.kind === 'newer') {
      pass = [];
      newerFormat = true;
      deletable = false;
      setMemory([]);
    } else if (fresh.kind === 'stuck') {
      pass = [];
      newerFormat = false;
      deletable = false;
      setMemory([]);
    }
  }

  /** 다시 읽고(fresh) 바꾼 목록을 쓴다. 쓸 것이 없으면 plan 이 null 을 돌려준다. grows: 저장된 값이 커지는 쓰기(기록, 가져오기). */
  function mutate(grows: boolean, plan: (fresh: JournalRecord[], passCount: number) => { next: JournalRecord[] | null; early?: SaveResult }): SaveResult {
    const fresh = readFresh();
    if (fresh.kind !== 'ok') {
      if (fresh.kind === 'unreadable') {
        writable = false;
        deletable = false;
      } else adopt(fresh);
      return { ok: false, reason: fresh.kind === 'newer' ? 'newer' : 'storage' };
    }
    const { next, early } = plan(fresh.records, fresh.pass.length);
    if (next === null) {
      adopt(fresh);
      return early ?? { ok: true };
    }
    const text = JSON.stringify({ v: 1, records: [...next, ...fresh.pass] });
    let threw = false;
    let back: string | null | undefined; // 다시 읽은 값(읽지 못했으면 undefined)
    try {
      storage!.setItem(JOURNAL_KEY, text);
    } catch {
      threw = true;
    }
    if (!threw) {
      try {
        const g = storage!.getItem(JOURNAL_KEY); // 던지지 않고 무시하거나 망가뜨리는 저장소도 있다
        back = g === null || g === undefined ? null : String(g);
      } catch {
        back = undefined;
      }
    }
    if (threw || back !== text) {
      writable = false;
      if (threw) {
        // 던진 쓰기는 저장된 값을 바꾸지 않는다. 늘리는 쓰기만 실패했다면(가득 참) 같은 크기의 쓰기는 된다.
        deletable = grows && rewrites(fresh.raw);
      } else {
        deletable = false;
        if (back !== undefined && back !== fresh.raw) keepWhatWasThere(fresh, back);
      }
      // 쓰기 전의 목록을 그대로 둔다(망가진 값을 받아들이거나 비우지 않는다). 다른 탭이 쓴 읽을 수 있는 값이면 그것을 따른다.
      const again = readFresh();
      adopt(again.kind === 'ok' || again.kind === 'newer' ? again : fresh);
      return { ok: false, reason: 'storage' };
    }
    writable = true;
    deletable = true;
    held = null;
    // 보관만 하는 항목이 있으면 쓴 값을 다시 읽는다: 지운 기록과 id 가 같던 보관 기록은 이제 읽힌다(새로 연 저장소와 같게 본다).
    const reparsed = fresh.pass.length > 0 ? parseStored(text) : null;
    const parsed: Extract<Parsed, { kind: 'ok' }> = reparsed?.kind === 'ok' ? reparsed : { kind: 'ok', records: next, pass: fresh.pass };
    cache = { raw: text, parsed };
    if (probeLeft) {
      try {
        storage!.removeItem(PROBE_KEY);
        probeLeft = false;
      } catch {
        // 다음 쓰기에서 다시 지운다.
      }
    }
    pass = parsed.pass;
    newerFormat = false;
    setMemory(parsed.records);
    return { ok: true };
  }

  // 만들 때: 저장소를 한 번 읽고 시험 쓰기를 한다(비공개 창은 여기서 알 수 있다). writable 은 setItem 결과만 본다.
  {
    const fresh = readFresh();
    adopt(fresh);
    if (storage && fresh.kind !== 'unreadable') {
      let threw = false;
      try {
        storage.setItem(PROBE_KEY, '1');
        writable = storage.getItem(PROBE_KEY) === '1';
        try {
          storage.removeItem(PROBE_KEY);
        } catch {
          probeLeft = true;
        }
      } catch {
        writable = false;
        threw = true;
      }
      // 시험 쓰기는 값을 늘린다. 그것이 던졌으면(가득 참일 수 있다) 같은 크기의 쓰기로 지우기를 할 수 있는지 본다.
      deletable = writable || (threw && fresh.kind === 'ok' && rewrites(fresh.raw));
    }
    if (fresh.kind === 'stuck') {
      writable = false;
      deletable = false;
    }
    snapshot = serialise(records);
  }

  return {
    all: () => records,
    add(record) {
      return mutate(true, (fresh, extra) => {
        if (fresh.some((r) => r.id === record.id)) return { next: null, early: { ok: false, reason: 'duplicate' } };
        if (fresh.length + extra >= JOURNAL_LIMIT) return { next: null, early: { ok: false, reason: 'full' } };
        return { next: [...fresh, record] };
      });
    },
    addMany(input) {
      let added = 0;
      let skippedDuplicate = 0;
      let skippedFull = 0;
      const result = mutate(true, (fresh, extra) => {
        const next = [...fresh];
        const ids = new Set(next.map((r) => r.id));
        for (const r of input) {
          if (ids.has(r.id)) skippedDuplicate++;
          else if (next.length + extra >= JOURNAL_LIMIT) skippedFull++;
          else {
            next.push(r);
            ids.add(r.id);
            added++;
          }
        }
        return { next: added > 0 ? next : null };
      });
      if (!result.ok) added = 0;
      return { added, skippedDuplicate, skippedFull, result };
    },
    remove(id) {
      return mutate(false, (fresh) => {
        if (!fresh.some((r) => r.id === id)) return { next: null };
        return { next: fresh.filter((r) => r.id !== id) };
      });
    },
    reload() {
      const fresh = readFresh();
      if (fresh.kind === 'unreadable') {
        writable = false;
        deletable = false;
      } else adopt(fresh);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    status: () => ({ writable: writable && !newerFormat, deletable: deletable && !newerFormat, recoveredBroken, unreadable: pass.length, newerFormat }),
  };
}
