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

export type SaveResult = { ok: true } | { ok: false; reason: 'full' | 'storage' | 'newer' };
// 'newer': 저장된 값이 더 새로운 앱의 형식이라 이번 세션은 쓰지 않는다(status().newerFormat).
export interface JournalStore {
  all(): readonly JournalRecord[];
  add(record: JournalRecord): SaveResult;
  addMany(records: readonly JournalRecord[]): { added: number; skippedDuplicate: number; skippedFull: number; result: SaveResult };
  remove(id: string): SaveResult;
  reload(): void;
  subscribe(listener: () => void): () => void;
  /**
   * writable: 마지막 쓰기 시도(또는 처음의 시험 쓰기 setItem)가 성공했는가. 시험 쓰기 뒤의 removeItem 실패는 세지 않는다.
   * recoveredBroken: 깨진 값을 .broken 사본으로 옮긴 적이 있는가.
   * unreadable: 지금 읽을 수 없어 그대로 보관만 하는 항목 수(all() 에는 없고 400 한도에는 든다).
   * newerFormat: 저장된 값이 더 새 형식이다. 건드리지 않고 이번 세션은 읽기 전용이다.
   */
  status(): { writable: boolean; recoveredBroken: boolean; unreadable: number; newerFormat: boolean };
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

/** 저장된 글을 읽는다. 맞는 기록은 records, 객체지만 지금 읽을 수 없는 것은 pass(그대로 보관), 객체가 아닌 것은 버린다. */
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
  const seen = new Set<string>();
  for (const item of env.records as unknown[]) {
    if (!isObjectLike(item)) continue;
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
    if (seen.has(r.id)) continue;
    seen.add(r.id);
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
  let recoveredBroken = false;
  let probeLeft = false;
  let cache: { raw: string; parsed: Extract<Parsed, { kind: 'ok' }> } | null = null;
  const listeners = new Set<() => void>();

  type Fresh =
    | { kind: 'ok'; records: JournalRecord[]; pass: unknown[] }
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
    if (raw === null || raw === undefined) return { kind: 'ok', records: [], pass: [] };
    const text = String(raw);
    if (cache && cache.raw === text) return { kind: 'ok', records: cache.parsed.records, pass: cache.parsed.pass };
    const parsed = parseStored(text);
    if (parsed.kind === 'ok') {
      cache = { raw: text, parsed };
      return parsed;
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
    return { kind: 'ok', records: [], pass: [] };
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
      setMemory([]);
    } else if (fresh.kind === 'stuck') {
      pass = [];
      newerFormat = false;
      setMemory([]);
    }
  }

  /** 다시 읽고(fresh) 바꾼 목록을 쓴다. 쓸 것이 없으면 plan 이 null 을 돌려준다. */
  function mutate(plan: (fresh: JournalRecord[], passCount: number) => { next: JournalRecord[] | null; early?: SaveResult }): SaveResult {
    const fresh = readFresh();
    if (fresh.kind !== 'ok') {
      if (fresh.kind === 'unreadable') writable = false;
      else adopt(fresh);
      return { ok: false, reason: fresh.kind === 'newer' ? 'newer' : 'storage' };
    }
    const { next, early } = plan(fresh.records, fresh.pass.length);
    if (next === null) {
      adopt(fresh);
      return early ?? { ok: true };
    }
    const text = JSON.stringify({ v: 1, records: [...next, ...fresh.pass] });
    let stored = false;
    try {
      storage!.setItem(JOURNAL_KEY, text);
      stored = storage!.getItem(JOURNAL_KEY) === text; // 던지지 않고 무시하는 저장소도 있다
    } catch {
      stored = false;
    }
    if (!stored) {
      writable = false;
      const again = readFresh();
      adopt(again.kind === 'unreadable' ? fresh : again);
      return { ok: false, reason: 'storage' };
    }
    writable = true;
    cache = { raw: text, parsed: { kind: 'ok', records: next, pass: fresh.pass } };
    if (probeLeft) {
      try {
        storage!.removeItem(PROBE_KEY);
        probeLeft = false;
      } catch {
        // 다음 쓰기에서 다시 지운다.
      }
    }
    pass = fresh.pass;
    newerFormat = false;
    setMemory(next);
    return { ok: true };
  }

  // 만들 때: 저장소를 한 번 읽고 시험 쓰기를 한다(비공개 창은 여기서 알 수 있다). writable 은 setItem 결과만 본다.
  {
    const fresh = readFresh();
    adopt(fresh);
    if (storage && fresh.kind !== 'unreadable') {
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
      }
    }
    if (fresh.kind === 'stuck') writable = false;
    snapshot = serialise(records);
  }

  return {
    all: () => records,
    add(record) {
      return mutate((fresh, extra) => {
        if (fresh.some((r) => r.id === record.id)) return { next: null };
        if (fresh.length + extra >= JOURNAL_LIMIT) return { next: null, early: { ok: false, reason: 'full' } };
        return { next: [...fresh, record] };
      });
    },
    addMany(input) {
      let added = 0;
      let skippedDuplicate = 0;
      let skippedFull = 0;
      const result = mutate((fresh, extra) => {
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
      return mutate((fresh) => {
        if (!fresh.some((r) => r.id === id)) return { next: null };
        return { next: fresh.filter((r) => r.id !== id) };
      });
    },
    reload() {
      const fresh = readFresh();
      if (fresh.kind === 'unreadable') writable = false;
      else adopt(fresh);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    status: () => ({ writable: writable && !newerFormat, recoveredBroken, unreadable: pass.length, newerFormat }),
  };
}
