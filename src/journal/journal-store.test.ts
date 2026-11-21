import { describe, expect, test, vi } from 'vitest';
import * as recordModule from './record';
import {
  createJournalStore, JOURNAL_BROKEN_KEY, JOURNAL_KEY, JOURNAL_LIMIT,
} from './journal-store';
import { DATA_VERSION, parseRecord, type JournalRecord, type SavedState } from './record';

const PROBE_KEY = 'sky-explorer:journal.probe';

// 작은 도우미: 만든 기록이 정말 올바른지 parseRecord 로 확인한다.
const state = (over: Record<string, unknown> = {}): SavedState => ({
  place: { id: 'seoul', nameKo: '서울', latDeg: 37.5, lonDeg: 127, elevationM: 38, timeZone: 'Asia/Seoul' },
  instantIso: '2026-11-21T12:00:00.000Z',
  equipment: { kind: 'eye' },
  targetId: 'moon',
  view: { azDeg: 180, altDeg: 30, fovDeg: 60, mode: 'sky' },
  zoom: 1,
  options: { lines: true, names: false },
  data: { ...DATA_VERSION },
  ...over,
} as SavedState);
const valid = (raw: unknown): JournalRecord => {
  const r = parseRecord(JSON.parse(JSON.stringify(raw)));
  if (!r) throw new Error('test helper built an invalid record');
  return r;
};
const obs = (id: string, targetId = 'moon') =>
  valid({ kind: 'observation', id, savedAt: '2026-11-21T12:00:00.000Z', targetId, state: state({ targetId }) });
const found = (id: string) =>
  valid({ kind: 'found', id, savedAt: '2026-11-21T12:00:00.000Z', iau: 'Ori', state: state({ targetId: null }) });
const cmp = (id: string) =>
  valid({
    kind: 'comparison', id, savedAt: '2026-11-21T12:00:00.000Z',
    subject: { type: 'target', id: 'moon' }, varies: 'instant', aim: 'sameSubject',
    a: state(), b: state({ instantIso: '2026-11-22T12:00:00.000Z' }),
  });

interface Fake {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
  m: Map<string, string>;
  failSet: Set<string> | 'all' | null;
  failGet: boolean;
}
const memory = (init: Record<string, string> = {}): Fake => {
  const m = new Map(Object.entries(init));
  const f: Fake = {
    m, failSet: null, failGet: false,
    getItem: (k) => {
      if (f.failGet) throw new Error('blocked');
      return m.get(k) ?? null;
    },
    setItem: (k, v) => {
      if (f.failSet === 'all' || f.failSet?.has(k)) throw new Error('quota');
      m.set(k, v);
    },
    removeItem: (k) => void m.delete(k),
  };
  return f;
};
const envelope = (records: unknown[]) => JSON.stringify({ v: 1, records });

describe('journal store', () => {
  test('empty: null storage or no value', () => {
    const none = createJournalStore({ storage: null });
    expect(none.all()).toEqual([]);
    expect(none.status().writable).toBe(false);
    expect(none.add(obs('a'))).toEqual({ ok: false, reason: 'storage' });
    const s = createJournalStore({ storage: memory() });
    expect(s.all()).toEqual([]);
    expect(s.status()).toEqual({ writable: true, deletable: true, recoveredBroken: false, unreadable: 0, newerFormat: false });
  });

  test('write then read in a new store keeps order and the envelope format', () => {
    const f = memory();
    const a = createJournalStore({ storage: f });
    expect(a.add(obs('a'))).toEqual({ ok: true });
    expect(a.add(found('b'))).toEqual({ ok: true });
    expect(a.add(cmp('c'))).toEqual({ ok: true });
    const raw = f.m.get(JOURNAL_KEY)!;
    expect(raw.startsWith('{"v":1,"records":[')).toBe(true);
    expect(JSON.parse(raw)).toEqual({ v: 1, records: [obs('a'), found('b'), cmp('c')] });
    expect(createJournalStore({ storage: f }).all()).toEqual([obs('a'), found('b'), cmp('c')]);
    expect(f.m.has(PROBE_KEY)).toBe(false);
  });

  test('a record whose target is not in today\'s data survives (D22)', () => {
    const f = memory();
    createJournalStore({ storage: f }).add(obs('g', 'ghost'));
    const b = createJournalStore({ storage: f });
    expect(b.all()).toEqual([obs('g', 'ghost')]);
    expect(b.add(obs('h'))).toEqual({ ok: true });
    expect(createJournalStore({ storage: f }).all().map((r) => r.id)).toEqual(['g', 'h']);
  });

  test.each([
    ['not json', 'not json {'],
    ['v is not 1', JSON.stringify({ v: 0, records: [] })],
    ['v is a string', JSON.stringify({ v: '1', records: [] })],
    ['records is not an array', JSON.stringify({ v: 1, records: {} })],
    ['a bare array', '[]'],
    ['null', 'null'],
  ])('broken value (%s) is moved aside and the store starts empty', (_n, raw) => {
    const f = memory({ [JOURNAL_KEY]: raw });
    const s = createJournalStore({ storage: f });
    expect(s.all()).toEqual([]);
    expect(f.m.get(JOURNAL_BROKEN_KEY)).toBe(raw);
    expect(s.status().recoveredBroken).toBe(true);
    expect(s.add(obs('a'))).toEqual({ ok: true });
    expect(f.m.get(JOURNAL_BROKEN_KEY)).toBe(raw);
    expect(createJournalStore({ storage: f }).all()).toEqual([obs('a')]);
  });

  test('unreadable object elements, non-objects and different records with a repeated id are kept aside, nothing is called broken', () => {
    const bad = { ...obs('x'), targetId: 'sun' };
    const dup = { ...obs('a'), savedAt: '2026-11-22T12:00:00.000Z' };
    const raw = envelope([obs('a'), bad, 5, null, 'str', [1], found('b'), dup, cmp('c')]);
    const f = memory({ [JOURNAL_KEY]: raw });
    const s = createJournalStore({ storage: f });
    expect(s.all()).toEqual([obs('a'), found('b'), cmp('c')]);
    expect(s.status()).toMatchObject({ unreadable: 6, recoveredBroken: false, newerFormat: false });
    expect(f.m.has(JOURNAL_BROKEN_KEY)).toBe(false);
  });

  test('when the broken value cannot be moved, it is not overwritten', () => {
    const f = memory({ [JOURNAL_KEY]: 'garbage' });
    f.failSet = new Set([JOURNAL_BROKEN_KEY]);
    const s = createJournalStore({ storage: f });
    expect(s.all()).toEqual([]);
    expect(s.add(obs('a'))).toEqual({ ok: false, reason: 'storage' });
    expect(f.m.get(JOURNAL_KEY)).toBe('garbage');
    expect(s.all()).toEqual([]);
    expect(s.status().recoveredBroken).toBe(false);
    // 나중에 옮길 수 있게 되면 그때 옮기고 쓴다.
    f.failSet = null;
    expect(s.add(obs('a'))).toEqual({ ok: true });
    expect(f.m.get(JOURNAL_BROKEN_KEY)).toBe('garbage');
    expect(s.status().recoveredBroken).toBe(true);
  });

  test('a 2 MB garbage string does not throw', () => {
    const f = memory({ [JOURNAL_KEY]: 'x'.repeat(2 * 1024 * 1024) });
    const s = createJournalStore({ storage: f });
    expect(s.all()).toEqual([]);
    expect(f.m.get(JOURNAL_BROKEN_KEY)!.length).toBe(2 * 1024 * 1024);
  });

  test('getItem throwing: empty, not writable, no throw', () => {
    const f = memory();
    f.failGet = true;
    const s = createJournalStore({ storage: f });
    expect(s.all()).toEqual([]);
    expect(s.status().writable).toBe(false);
    expect(s.add(obs('a'))).toEqual({ ok: false, reason: 'storage' });
    expect(() => s.reload()).not.toThrow();
  });

  test('setItem throwing: add reports storage, nothing is kept, writable turns false', () => {
    const f = memory();
    const s = createJournalStore({ storage: f });
    expect(s.add(obs('a'))).toEqual({ ok: true });
    f.failSet = 'all';
    expect(s.add(obs('b'))).toEqual({ ok: false, reason: 'storage' });
    expect(s.all()).toEqual([obs('a')]);
    expect(s.status().writable).toBe(false);
    expect(s.remove('a')).toEqual({ ok: false, reason: 'storage' });
    expect(s.all()).toEqual([obs('a')]);
    f.failSet = null;
    expect(s.add(obs('b'))).toEqual({ ok: true });
    expect(s.status().writable).toBe(true);
  });

  test('a failed write leaves memory as the fresh re-read list', () => {
    const f = memory();
    const a = createJournalStore({ storage: f });
    const b = createJournalStore({ storage: f });
    a.add(obs('a'));
    f.failSet = 'all';
    expect(b.add(obs('b'))).toEqual({ ok: false, reason: 'storage' });
    expect(b.all()).toEqual([obs('a')]);
  });

  test('probe write on creation: unwritable storage starts not writable', () => {
    const f = memory();
    f.failSet = 'all';
    const s = createJournalStore({ storage: f });
    expect(s.status().writable).toBe(false);
    expect(s.all()).toEqual([]);
    const ok = memory();
    createJournalStore({ storage: ok });
    expect(ok.m.has(PROBE_KEY)).toBe(false);
  });

  test('limit: add is full at 400, addMany takes what fits', () => {
    const f = memory();
    const s = createJournalStore({ storage: f });
    const many = Array.from({ length: JOURNAL_LIMIT - 1 }, (_, i) => obs(`r${i}`));
    expect(s.addMany(many)).toEqual({ added: JOURNAL_LIMIT - 1, skippedDuplicate: 0, skippedFull: 0, result: { ok: true } });
    expect(s.add(obs('last'))).toEqual({ ok: true });
    expect(s.all()).toHaveLength(JOURNAL_LIMIT);
    expect(s.add(obs('over'))).toEqual({ ok: false, reason: 'full' });
    const t = createJournalStore({ storage: memory() });
    t.addMany(Array.from({ length: JOURNAL_LIMIT - 2 }, (_, i) => obs(`r${i}`)));
    const res = t.addMany([obs('n1'), obs('r0'), obs('n2'), obs('n3'), obs('n4')]);
    expect(res).toEqual({ added: 2, skippedDuplicate: 1, skippedFull: 2, result: { ok: true } });
    expect(t.all().map((r) => r.id).slice(-2)).toEqual(['n1', 'n2']);
  });

  test('addMany does one write; on failure nothing is added', () => {
    const f = memory();
    let writes = 0;
    const s = createJournalStore({ storage: { ...f, getItem: f.getItem, setItem: (k, v) => { if (k === JOURNAL_KEY) writes++; f.setItem(k, v); }, removeItem: f.removeItem } });
    s.addMany([obs('a'), obs('b'), obs('c')]);
    expect(writes).toBe(1);
    expect(s.addMany([obs('a')])).toEqual({ added: 0, skippedDuplicate: 1, skippedFull: 0, result: { ok: true } });
    expect(writes).toBe(1);
    f.failSet = 'all';
    const res = s.addMany([obs('d'), obs('e')]);
    expect(res.added).toBe(0);
    expect(res.result).toEqual({ ok: false, reason: 'storage' });
    expect(s.all().map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  test('two stores on one storage re-read before writing (D23)', () => {
    const f = memory();
    const a = createJournalStore({ storage: f });
    const b = createJournalStore({ storage: f });
    a.add(obs('a'));
    b.add(obs('b'));
    expect(JSON.parse(f.m.get(JOURNAL_KEY)!).records.map((r: JournalRecord) => r.id)).toEqual(['a', 'b']);
    expect(b.all().map((r) => r.id)).toEqual(['a', 'b']);
    // A 가 지운 것을 B 가 되살리지 않는다.
    a.remove('a');
    b.add(obs('c'));
    expect(createJournalStore({ storage: f }).all().map((r) => r.id)).toEqual(['b', 'c']);
  });

  test('subscribe fires once per visible change and never otherwise', () => {
    const f = memory();
    const a = createJournalStore({ storage: f });
    const b = createJournalStore({ storage: f });
    let na = 0;
    const off = a.subscribe(() => na++);
    a.add(obs('x'));
    expect(na).toBe(1);
    a.add(obs('x')); // 이미 있다
    a.remove('nope');
    a.reload();
    expect(na).toBe(1);
    b.add(obs('y'));
    a.reload();
    expect(na).toBe(2);
    a.reload();
    expect(na).toBe(2);
    a.addMany([obs('p'), obs('q')]);
    expect(na).toBe(3);
    a.remove('p');
    expect(na).toBe(4);
    f.failSet = 'all';
    a.add(obs('z'));
    expect(na).toBe(4);
    off();
    f.failSet = null;
    a.add(obs('z'));
    expect(na).toBe(4);
  });

  test('no window access without storage injection problems', () => {
    // node 환경에는 window 가 없다. 저장소를 생략해도 던지지 않고 저장소 없음으로 다룬다.
    const s = createJournalStore({});
    expect(s.all()).toEqual([]);
    expect(s.status().writable).toBe(false);
  });
});

describe('journal store: no data loss', () => {
  test('a silently ignored .broken copy leaves the original in place', () => {
    const f = memory({ [JOURNAL_KEY]: 'garbage' });
    const set = f.setItem;
    f.setItem = (k, v) => {
      if (k.startsWith(JOURNAL_BROKEN_KEY)) return;
      set(k, v);
    };
    const s = createJournalStore({ storage: f });
    expect(f.m.get(JOURNAL_KEY)).toBe('garbage');
    expect(s.add(obs('a'))).toEqual({ ok: false, reason: 'storage' });
    expect(s.status().writable).toBe(false);
    expect(f.m.get(JOURNAL_KEY)).toBe('garbage');
  });

  test('a second, different broken value gets its own copy', () => {
    const f = memory({ [JOURNAL_KEY]: 'bad1' });
    const s = createJournalStore({ storage: f });
    expect(s.add(obs('a'))).toEqual({ ok: true });
    f.m.set(JOURNAL_KEY, 'bad2');
    s.reload();
    expect(f.m.get(JOURNAL_BROKEN_KEY)).toBe('bad1');
    expect(f.m.get(`${JOURNAL_BROKEN_KEY}.2`)).toBe('bad2');
  });

  test('an identical earlier copy is reused', () => {
    const f = memory({ [JOURNAL_KEY]: 'bad1', [JOURNAL_BROKEN_KEY]: 'bad1' });
    createJournalStore({ storage: f });
    expect(f.m.has(`${JOURNAL_BROKEN_KEY}.2`)).toBe(false);
    expect(f.m.has(JOURNAL_KEY)).toBe(false);
  });

  test('three different copies already: stuck, original untouched', () => {
    const f = memory({
      [JOURNAL_KEY]: 'bad4', [JOURNAL_BROKEN_KEY]: 'bad1',
      [`${JOURNAL_BROKEN_KEY}.2`]: 'bad2', [`${JOURNAL_BROKEN_KEY}.3`]: 'bad3',
    });
    const s = createJournalStore({ storage: f });
    expect(s.add(obs('a'))).toEqual({ ok: false, reason: 'storage' });
    expect(s.status().writable).toBe(false);
    expect(f.m.get(JOURNAL_KEY)).toBe('bad4');
    expect(f.m.get(`${JOURNAL_BROKEN_KEY}.3`)).toBe('bad3');
  });

  test('an unreadable object element survives add, remove, reload and rewrite, and counts toward the limit', () => {
    const odd = { kind: 'telescope3', id: 'z', extra: [1, 2] };
    const f = memory({ [JOURNAL_KEY]: envelope([obs('a'), odd]) });
    const s = createJournalStore({ storage: f });
    const stored = () => JSON.parse(f.m.get(JOURNAL_KEY)!).records as unknown[];
    s.add(obs('b'));
    expect(stored()).toEqual([obs('a'), obs('b'), odd]);
    s.remove('a');
    s.reload();
    expect(stored()).toEqual([obs('b'), odd]);
    expect(createJournalStore({ storage: f }).status().unreadable).toBe(1);
    const g = memory({
      [JOURNAL_KEY]: envelope([...Array.from({ length: JOURNAL_LIMIT - 1 }, (_, i) => obs(`r${i}`)), odd]),
    });
    const t = createJournalStore({ storage: g });
    expect(t.add(obs('over'))).toEqual({ ok: false, reason: 'full' });
    expect(t.addMany([obs('over')])).toMatchObject({ added: 0, skippedFull: 1 });
  });

  test('a newer-format envelope is left byte for byte unchanged and read-only', () => {
    const raw = JSON.stringify({ v: 2, records: [{ kind: 'future' }], extra: true });
    const f = memory({ [JOURNAL_KEY]: raw });
    const s = createJournalStore({ storage: f });
    expect(s.all()).toEqual([]);
    expect(s.status().newerFormat).toBe(true);
    expect(s.add(obs('a'))).toEqual({ ok: false, reason: 'newer' });
    expect(s.addMany([obs('a')]).result).toEqual({ ok: false, reason: 'newer' });
    expect(s.remove('a')).toEqual({ ok: false, reason: 'newer' });
    expect(s.status().writable).toBe(false);
    s.reload();
    expect(f.m.get(JOURNAL_KEY)).toBe(raw);
    expect([...f.m.keys()].filter((k) => k.includes('broken'))).toEqual([]);
    expect(s.status().recoveredBroken).toBe(false);
  });

  test('a stored list of 450 survives remove', () => {
    const f = memory({ [JOURNAL_KEY]: envelope(Array.from({ length: 450 }, (_, i) => obs(`r${i}`))) });
    const s = createJournalStore({ storage: f });
    expect(s.all()).toHaveLength(450);
    expect(s.remove('r0')).toEqual({ ok: true });
    expect(JSON.parse(f.m.get(JOURNAL_KEY)!).records).toHaveLength(449);
  });

  test('a throwing removeItem during the probe does not make the store unwritable', () => {
    const f = memory();
    let failRemove = true;
    f.removeItem = (k) => {
      if (failRemove) throw new Error('nope');
      f.m.delete(k);
    };
    const s = createJournalStore({ storage: f });
    expect(s.status().writable).toBe(true);
    expect(f.m.has(PROBE_KEY)).toBe(true);
    failRemove = false;
    s.add(obs('a'));
    expect(f.m.has(PROBE_KEY)).toBe(false);
  });

  test('re-parsing is skipped for strings this store wrote: parseRecord calls grow linearly', () => {
    const f = memory();
    const s = createJournalStore({ storage: f });
    const spy = vi.spyOn(recordModule, 'parseRecord');
    for (let i = 0; i < 40; i++) s.add(obs(`r${i}`));
    expect(spy.mock.calls.length).toBeLessThanOrEqual(40);
    spy.mockRestore();
  });

  test('a throwing listener does not stop the others and is logged', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const s = createJournalStore({ storage: memory() });
    let seen = 0;
    s.subscribe(() => {
      throw new Error('boom');
    });
    s.subscribe(() => seen++);
    expect(s.add(obs('a'))).toEqual({ ok: true });
    expect(seen).toBe(1);
    expect(err).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });

  test('listener re-entrancy: add, remove and unsubscribing itself', () => {
    const f = memory();
    const s = createJournalStore({ storage: f });
    let calls = 0;
    const off = s.subscribe(() => {
      calls++;
      if (calls === 1) {
        s.add(obs('b'));
        s.remove('a');
      }
      if (calls === 3) off();
    });
    let last: string[] = [];
    s.subscribe(() => {
      last = s.all().map((r) => r.id);
    });
    s.add(obs('a'));
    expect(s.all().map((r) => r.id)).toEqual(['b']);
    expect(last).toEqual(['b']);
    expect(JSON.parse(f.m.get(JOURNAL_KEY)!).records.map((r: JournalRecord) => r.id)).toEqual(['b']);
    expect(calls).toBe(3);
    s.add(obs('c'));
    expect(calls).toBe(3); // 구독을 끊은 뒤에는 불리지 않는다
  });
});

describe('journal store: verified writes', () => {
  const silent = (init: Record<string, string> = {}) => {
    const f = memory(init);
    const set = f.setItem;
    f.setItem = (k, v) => {
      if (k === JOURNAL_KEY) return; // 던지지 않고 무시한다
      set(k, v);
    };
    return f;
  };
  test('a storage that silently ignores writes: add, addMany and remove report failure', () => {
    const base = envelope([obs('a')]);
    const f = silent({ [JOURNAL_KEY]: base });
    const s = createJournalStore({ storage: f });
    expect(s.add(obs('b'))).toEqual({ ok: false, reason: 'storage' });
    expect(s.all()).toEqual([obs('a')]);
    expect(s.addMany([obs('c')])).toMatchObject({ added: 0, result: { ok: false, reason: 'storage' } });
    expect(s.remove('a')).toEqual({ ok: false, reason: 'storage' });
    expect(s.all()).toEqual([obs('a')]);
    expect(f.m.get(JOURNAL_KEY)).toBe(base);
    expect(s.status().writable).toBe(false);
  });
  test('a silently ignored write does not poison the parse cache', () => {
    const f = silent();
    const s = createJournalStore({ storage: f });
    expect(s.add(obs('a'))).toEqual({ ok: false, reason: 'storage' });
    f.m.set(JOURNAL_KEY, envelope([obs('z')]));
    s.reload();
    expect(s.all()).toEqual([obs('z')]);
  });
  test('probe is read back: a storage that ignores the probe write starts not writable', () => {
    const f = memory();
    f.setItem = () => undefined;
    expect(createJournalStore({ storage: f }).status().writable).toBe(false);
  });
  test('{ v: 2, items } is a newer format, not broken', () => {
    const raw = JSON.stringify({ v: 2, items: [1] });
    const f = memory({ [JOURNAL_KEY]: raw });
    const s = createJournalStore({ storage: f });
    expect(s.status()).toMatchObject({ newerFormat: true, recoveredBroken: false, writable: false });
    expect(s.add(obs('a'))).toEqual({ ok: false, reason: 'newer' });
    expect(f.m.get(JOURNAL_KEY)).toBe(raw);
    expect(f.m.has(JOURNAL_BROKEN_KEY)).toBe(false);
  });
});

describe('journal store: a mangled write never costs the journal', () => {
  /** JOURNAL_KEY 에 쓰는 값을 good 번까지는 그대로, 그 뒤로는 앞 100자만 남긴다(던지지 않는다). */
  const truncating = (good: number) => {
    const f = memory();
    const set = f.setItem;
    let writes = 0;
    const ctl = { healthy: false };
    f.setItem = (k, v) => {
      if (k !== JOURNAL_KEY || ctl.healthy) return set(k, v);
      writes++;
      set(k, writes <= good ? v : v.slice(0, 100));
    };
    return { f, ctl };
  };
  const ids = (s: { all(): readonly JournalRecord[] }) => s.all().map((r) => r.id);
  const storedIds = (f: Fake) => (JSON.parse(f.m.get(JOURNAL_KEY)!).records as JournalRecord[]).map((r) => r.id);

  test('after a mangled add the five records stay in memory (also after reload) and the next good write holds all of them', () => {
    const { f, ctl } = truncating(5);
    const s = createJournalStore({ storage: f });
    for (const id of ['a', 'b', 'c', 'd', 'e']) expect(s.add(obs(id))).toEqual({ ok: true });
    expect(s.add(obs('f'))).toEqual({ ok: false, reason: 'storage' });
    expect(ids(s)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(s.status().writable).toBe(false);
    s.reload(); // 다른 탭의 storage 사건도 reload 를 부른다
    expect(ids(s)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(s.add(obs('g'))).toEqual({ ok: false, reason: 'storage' });
    expect(ids(s)).toEqual(['a', 'b', 'c', 'd', 'e']);
    ctl.healthy = true;
    expect(s.add(obs('f'))).toEqual({ ok: true });
    expect(storedIds(f)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(createJournalStore({ storage: f }).all().map((r) => r.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(s.status().writable).toBe(true);
  });

  test('a single mangled write is undone: the previous value is put back and a new store reads all five', () => {
    const f = memory();
    const set = f.setItem;
    let mangleNext = false;
    f.setItem = (k, v) => {
      if (k === JOURNAL_KEY && mangleNext) {
        mangleNext = false;
        return set(k, v.slice(0, 100));
      }
      set(k, v);
    };
    const s = createJournalStore({ storage: f });
    for (const id of ['a', 'b', 'c', 'd', 'e']) s.add(obs(id));
    mangleNext = true;
    expect(s.add(obs('f'))).toEqual({ ok: false, reason: 'storage' });
    expect(ids(s)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(storedIds(f)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(createJournalStore({ storage: f }).all().map((r) => r.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  test('a mangled remove keeps the list too', () => {
    const { f, ctl } = truncating(3);
    const s = createJournalStore({ storage: f });
    for (const id of ['a', 'b', 'c']) s.add(obs(id));
    expect(s.remove('a')).toEqual({ ok: false, reason: 'storage' });
    expect(ids(s)).toEqual(['a', 'b', 'c']);
    ctl.healthy = true;
    expect(s.remove('a')).toEqual({ ok: true });
    expect(storedIds(f)).toEqual(['b', 'c']);
  });
});

describe('journal store: duplicate ids', () => {
  test('add of an id that is already there is a distinct result and stores nothing', () => {
    const f = memory();
    const s = createJournalStore({ storage: f });
    expect(s.add(obs('a'))).toEqual({ ok: true });
    const before = f.m.get(JOURNAL_KEY);
    expect(s.add(found('a'))).toEqual({ ok: false, reason: 'duplicate' });
    expect(f.m.get(JOURNAL_KEY)).toBe(before);
    expect(s.all()).toEqual([obs('a')]);
  });

  test('two different stored records with one id: the later is kept verbatim, counted as unreadable, and comes back when the first is removed', () => {
    const later = { ...obs('a'), savedAt: '2026-11-22T12:00:00.000Z' };
    const f = memory({ [JOURNAL_KEY]: envelope([obs('a'), later, obs('a'), found('b')]) });
    const s = createJournalStore({ storage: f });
    expect(s.all()).toEqual([obs('a'), found('b')]); // 같은 것은 하나로
    expect(s.status().unreadable).toBe(1);
    expect(s.add(obs('c'))).toEqual({ ok: true });
    const stored = () => JSON.parse(f.m.get(JOURNAL_KEY)!).records as unknown[];
    expect(stored()).toEqual([obs('a'), found('b'), obs('c'), later]);
    expect(s.remove('a')).toEqual({ ok: true });
    expect(stored()).toEqual([found('b'), obs('c'), later]);
    // 이 저장소와 새로 만든 저장소가 같게 본다: 남은 'a' 가 이제 읽힌다
    expect(s.all()).toEqual([found('b'), obs('c'), valid(later)]);
    expect(s.status().unreadable).toBe(0);
    expect(createJournalStore({ storage: f }).all()).toEqual(s.all());
  });

  test('non-record items (numbers, strings, null, arrays) are kept verbatim and counted', () => {
    const f = memory({ [JOURNAL_KEY]: envelope([obs('a'), 5, 'str', null, [1]]) });
    const s = createJournalStore({ storage: f });
    expect(s.status().unreadable).toBe(4);
    s.add(obs('b'));
    expect(JSON.parse(f.m.get(JOURNAL_KEY)!).records).toEqual([obs('a'), obs('b'), 5, 'str', null, [1]]);
  });

  test('preserved duplicates count toward the limit', () => {
    const later = { ...obs('r0'), savedAt: '2026-11-22T12:00:00.000Z' };
    const f = memory({ [JOURNAL_KEY]: envelope([...Array.from({ length: JOURNAL_LIMIT - 1 }, (_, i) => obs(`r${i}`)), later]) });
    const s = createJournalStore({ storage: f });
    expect(s.add(obs('over'))).toEqual({ ok: false, reason: 'full' });
  });

  test('addMany keeps its already-there accounting', () => {
    const s = createJournalStore({ storage: memory() });
    s.add(obs('a'));
    expect(s.addMany([obs('a'), obs('b')])).toEqual({ added: 1, skippedDuplicate: 1, skippedFull: 0, result: { ok: true } });
  });
});

describe('journal store: a full storage still lets the child delete', () => {
  /** 모든 값의 길이를 합쳐 cap 을 넘으면 브라우저처럼 QuotaExceededError 를 던진다. */
  const capped = (cap: number) => {
    const f = memory();
    const ctl = { cap };
    const used = () => [...f.m.entries()].reduce((n, [k, v]) => n + k.length + v.length, 0);
    f.setItem = (k, v) => {
      const old = f.m.has(k) ? k.length + f.m.get(k)!.length : 0;
      if (used() - old + k.length + v.length > ctl.cap) throw new DOMException('full', 'QuotaExceededError');
      f.m.set(k, v);
    };
    return { f, ctl, used };
  };

  test('add fails, remove succeeds, then add succeeds', () => {
    const { f, ctl, used } = capped(1_000_000);
    const s = createJournalStore({ storage: f });
    for (const id of ['a', 'b', 'c', 'd', 'e']) s.add(obs(id));
    ctl.cap = used();
    expect(s.add(obs('f'))).toEqual({ ok: false, reason: 'storage' });
    expect(s.status()).toMatchObject({ writable: false, deletable: true });
    expect(s.all()).toHaveLength(5);
    expect(s.remove('a')).toEqual({ ok: true });
    expect(s.status()).toMatchObject({ writable: true, deletable: true });
    expect(s.add(obs('f'))).toEqual({ ok: true });
    expect(s.all().map((r) => r.id)).toEqual(['b', 'c', 'd', 'e', 'f']);
  });

  test('a store opened on a full storage can still delete (the probe write fails, a same-size write does not)', () => {
    const { f, ctl, used } = capped(1_000_000);
    const s = createJournalStore({ storage: f });
    for (const id of ['a', 'b']) s.add(obs(id));
    ctl.cap = used();
    const t = createJournalStore({ storage: f });
    expect(t.status()).toMatchObject({ writable: false, deletable: true });
    expect(t.remove('a')).toEqual({ ok: true });
  });

  test('when nothing can be written, deleting is not offered', () => {
    const f = memory();
    const s = createJournalStore({ storage: f });
    s.add(obs('a'));
    f.failSet = 'all';
    expect(s.add(obs('b'))).toEqual({ ok: false, reason: 'storage' });
    expect(s.status()).toMatchObject({ writable: false, deletable: false });
    expect(createJournalStore({ storage: f }).status()).toMatchObject({ writable: false, deletable: false });
    expect(createJournalStore({ storage: null }).status().deletable).toBe(false);
  });
});
