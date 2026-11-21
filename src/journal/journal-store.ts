// 도감(발견 일지)의 저장. localStorage 를 주입받는 순수 모듈이고 화면이 없다.
// 쓰기 전에 항상 저장소를 다시 읽는다(다른 탭의 변경을 지우거나 되살리지 않기 위해).
// 모든 저장소 접근은 try 안에서 하고, 실패는 결과로 돌려준다.
import { isValidComparison } from '../compare/compare';
import { parseRecord, type JournalRecord } from './record';

export const JOURNAL_KEY = 'sky-explorer:journal';
export const JOURNAL_BROKEN_KEY = 'sky-explorer:journal.broken';
export const JOURNAL_LIMIT = 400;
const PROBE_KEY = 'sky-explorer:journal.probe';

export type SaveResult = { ok: true } | { ok: false; reason: 'full' | 'storage' };
export interface JournalStore {
  all(): readonly JournalRecord[];
  add(record: JournalRecord): SaveResult;
  addMany(records: readonly JournalRecord[]): { added: number; skippedDuplicate: number; skippedFull: number; result: SaveResult };
  remove(id: string): SaveResult;
  reload(): void;
  subscribe(listener: () => void): () => void;
  status(): { writable: boolean; recoveredBroken: boolean };
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function defaultStorage(): Store | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 저장된 글을 읽는다. 봉투가 틀리면 null(깨짐), 맞으면 올바른 기록만 남긴 목록. */
function parseStored(raw: string): JournalRecord[] | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const env = value as { v?: unknown; records?: unknown };
  if (env.v !== 1 || !Array.isArray(env.records)) return null;
  const out: JournalRecord[] = [];
  const seen = new Set<string>();
  for (const item of env.records as unknown[]) {
    const r = parseRecord(item);
    if (!r || seen.has(r.id)) continue;
    if (r.kind === 'comparison') {
      let ok = false;
      try {
        ok = isValidComparison(r);
      } catch {
        ok = false;
      }
      if (!ok) continue;
    }
    seen.add(r.id);
    out.push(r);
  }
  return out;
}

const serialise = (records: readonly JournalRecord[]): string => JSON.stringify(records);

export function createJournalStore(deps: { storage?: Store | null }): JournalStore {
  const storage: Store | null = deps.storage === undefined ? defaultStorage() : deps.storage;
  let records: JournalRecord[] = [];
  let snapshot = serialise(records);
  let writable = false;
  let recoveredBroken = false;
  const listeners = new Set<() => void>();

  type Fresh = { kind: 'ok'; records: JournalRecord[] } | { kind: 'unreadable' } | { kind: 'stuck' };

  /** 저장소를 지금 다시 읽는다. 깨진 값은 .broken 으로 옮긴다. 옮기지 못하면 'stuck'(원래 값을 건드리지 않는다). */
  function readFresh(): Fresh {
    if (!storage) return { kind: 'unreadable' };
    let raw: string | null;
    try {
      raw = storage.getItem(JOURNAL_KEY);
    } catch {
      return { kind: 'unreadable' };
    }
    if (raw === null || raw === undefined) return { kind: 'ok', records: [] };
    const parsed = parseStored(String(raw));
    if (parsed) return { kind: 'ok', records: parsed };
    try {
      storage.setItem(JOURNAL_BROKEN_KEY, String(raw));
    } catch {
      writable = false;
      return { kind: 'stuck' };
    }
    recoveredBroken = true;
    try {
      storage.removeItem(JOURNAL_KEY);
    } catch {
      // 지우지 못해도 사본은 안전하다. 다음 쓰기가 덮어쓴다.
    }
    return { kind: 'ok', records: [] };
  }

  function setMemory(next: JournalRecord[]): void {
    const s = serialise(next);
    records = next;
    if (s === snapshot) return;
    snapshot = s;
    for (const l of [...listeners]) {
      try {
        l();
      } catch {
        // 듣는 쪽의 오류가 저장을 막지 않는다.
      }
    }
  }

  /** 다시 읽고(fresh) 바꾼 목록을 쓴다. 쓸 것이 없으면 plan 이 null 을 돌려준다. */
  function mutate(plan: (fresh: JournalRecord[]) => { next: JournalRecord[] | null; early?: SaveResult }): SaveResult {
    const fresh = readFresh();
    if (fresh.kind !== 'ok') {
      if (fresh.kind === 'unreadable') writable = false;
      return { ok: false, reason: 'storage' };
    }
    const { next, early } = plan(fresh.records);
    if (next === null) {
      setMemory(fresh.records);
      return early ?? { ok: true };
    }
    try {
      storage!.setItem(JOURNAL_KEY, JSON.stringify({ v: 1, records: next }));
    } catch {
      writable = false;
      setMemory(fresh.records);
      return { ok: false, reason: 'storage' };
    }
    writable = true;
    setMemory(next);
    return { ok: true };
  }

  // 만들 때: 저장소를 한 번 읽고 시험 쓰기를 한다(비공개 창은 여기서 알 수 있다).
  {
    const fresh = readFresh();
    if (fresh.kind === 'ok') setMemory(fresh.records);
    if (storage && fresh.kind !== 'unreadable') {
      try {
        storage.setItem(PROBE_KEY, '1');
        storage.removeItem(PROBE_KEY);
        writable = true;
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
      return mutate((fresh) => {
        if (fresh.some((r) => r.id === record.id)) return { next: null };
        if (fresh.length >= JOURNAL_LIMIT) return { next: null, early: { ok: false, reason: 'full' } };
        return { next: [...fresh, record] };
      });
    },
    addMany(input) {
      let added = 0;
      let skippedDuplicate = 0;
      let skippedFull = 0;
      const result = mutate((fresh) => {
        const next = [...fresh];
        const ids = new Set(next.map((r) => r.id));
        for (const r of input) {
          if (ids.has(r.id)) skippedDuplicate++;
          else if (next.length >= JOURNAL_LIMIT) skippedFull++;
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
      if (fresh.kind === 'ok') setMemory(fresh.records);
      else if (fresh.kind === 'stuck') setMemory([]);
      else writable = false;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    status: () => ({ writable, recoveredBroken }),
  };
}
