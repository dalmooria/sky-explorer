import { describe, expect, it } from 'vitest';
import { decodeJournal, encodeJournal, exportFileName, hasMyLocation, IMPORT_MAX_BYTES } from './codec';
import { isValidComparison, makeComparison } from '../compare/compare';
import { checkReferences, DATA_VERSION, parseRecord, type JournalRecord, type SavedState } from './record';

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
const obs = (over: Record<string, unknown> = {}): JournalRecord => ({
  kind: 'observation', id: 'r1', savedAt: '2026-11-21T12:00:00.000Z', targetId: 'moon', state: state(), ...over,
} as JournalRecord);
const found = (over: Record<string, unknown> = {}): JournalRecord => ({
  kind: 'found', id: 'r2', savedAt: '2026-11-21T12:00:00.000Z', iau: 'Ori', state: state({ targetId: null }), ...over,
} as JournalRecord);
const cmp = (over: Record<string, unknown> = {}): JournalRecord => ({
  kind: 'comparison', id: 'r3', savedAt: '2026-11-21T12:00:00.000Z',
  subject: { type: 'target', id: 'moon' }, varies: 'instant', aim: 'sameSubject',
  a: state(), b: state({ instantIso: '2026-11-22T12:00:00.000Z' }), ...over,
} as JournalRecord);
const known = { constellations: new Set(['Ori']) };
const NOW = new Date('2026-11-21T15:00:00.000Z');
const envelope = (records: unknown[], over: Record<string, unknown> = {}): string =>
  JSON.stringify({ app: 'sky-explorer', kind: 'journal', v: 1, exportedAt: NOW.toISOString(), records, ...over });

describe('내보내기', () => {
  it('파일 이름은 UTC 날짜', () => {
    expect(exportFileName(NOW)).toBe('sky-explorer-journal-20261121.json');
    expect(exportFileName(new Date('2026-01-02T23:59:59.000Z'))).toBe('sky-explorer-journal-20260102.json');
  });
  it('키는 정해진 순서로 다섯 개뿐', () => {
    const o = JSON.parse(encodeJournal([obs()], NOW)) as Record<string, unknown>;
    expect(Object.keys(o)).toEqual(['app', 'kind', 'v', 'exportedAt', 'records']);
    expect(o).toMatchObject({ app: 'sky-explorer', kind: 'journal', v: 1, exportedAt: NOW.toISOString() });
  });
  it('왕복: 같은 기록, 같은 순서', () => {
    const rs = [obs(), found(), cmp()];
    const out = decodeJournal(encodeJournal(rs, NOW), known);
    expect(out).toEqual({ ok: true, records: rs, dropped: 0 });
  });
});

describe('가져오기 거절', () => {
  it('너무 큼(UTF-8 바이트)', () => {
    expect(decodeJournal('a'.repeat(IMPORT_MAX_BYTES + 1), known)).toEqual({ ok: false, reason: 'tooBig' });
    expect(decodeJournal('가'.repeat(333_334), known)).toEqual({ ok: false, reason: 'tooBig' }); // 글자 수는 적어도 1,000,002바이트
    expect(decodeJournal(' '.repeat(IMPORT_MAX_BYTES) , known)).toEqual({ ok: false, reason: 'notJson' });
  });
  it('JSON 이 아님', () => {
    for (const t of ['abc', '', '{', '{"a":1,}']) expect(decodeJournal(t, known)).toEqual({ ok: false, reason: 'notJson' });
  });
  it('일지가 아님', () => {
    for (const t of ['"abc"', '{}', '[]', 'null', '5', envelope([], { app: 'other' }), envelope([], { kind: 'x' }),
      JSON.stringify({ app: 'sky-explorer', kind: 'journal', v: 1, records: {} }), envelope([], { v: '1' }), envelope([], { v: 0 }),
      envelope([], { v: null }), envelope([], { v: 1.5 }).replace('1.5', 'null')]) {
      expect(decodeJournal(t, known)).toEqual({ ok: false, reason: 'notJournal' });
    }
  });
  it('더 새로운 버전', () => {
    expect(decodeJournal(envelope([], { v: 2 }), known)).toEqual({ ok: false, reason: 'newerVersion' });
    expect(decodeJournal(envelope([], { v: 1.5 }), known)).toEqual({ ok: false, reason: 'newerVersion' });
  });
  it('빈 기록 목록은 받는다', () => {
    expect(decodeJournal(envelope([]), known)).toEqual({ ok: true, records: [], dropped: 0 });
  });
});

describe('섞인 파일', () => {
  const j = (r: unknown) => JSON.stringify(r);
  const good = [obs({ id: 'g1' }), found({ id: 'g2' }), cmp({ id: 'g3' })];
  const bad: string[] = [
    j(obs({ id: 'b1', state: state({ place: { ...state().place, nameKo: '<script>alert(1)</script>'.padEnd(41, 'x') } }) })),
    j(obs({ id: 'b2' })).replace('"latDeg":37.5', '"latDeg":null'),
    j(obs({ id: 'b3' })).replace('"lonDeg":127', '"lonDeg":1e999'),
    j(obs({ id: 'b4', targetId: 'no-such-thing', state: state({ targetId: 'no-such-thing' }) })),
    j(obs({ id: 'b5' })).replace('{"kind"', '{"__proto__":{"polluted":1},"kind"'),
    j(obs({ id: 'b6', targetId: 'moon', state: state({ targetId: 'jupiter' }) })),
    j(cmp({ id: 'b7', varies: 'place' })),
  ];
  it('맞는 3개만 받고 틀린 7개는 dropped', () => {
    expect(bad[4]).toContain('"__proto__"');
    const text = `{"app":"sky-explorer","kind":"journal","v":1,"exportedAt":"x","records":[${[...bad.slice(0, 3), j(good[0]), ...bad.slice(3, 5), j(good[1]), ...bad.slice(5), j(good[2])].join(',')}]}`;
    const out = decodeJournal(text, known);
    expect(out).toEqual({ ok: true, records: good, dropped: 7 });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it('지금 자료에 없는 별자리는 버린다', () => {
    const out = decodeJournal(envelope([found({ id: 'x', iau: 'Zzz' })]), known);
    expect(out).toEqual({ ok: true, records: [], dropped: 1 });
  });
  it('같은 id 는 첫째만', () => {
    const out = decodeJournal(envelope([obs({ id: 'dup' }), found({ id: 'dup' }), found({ id: 'other' })]), known);
    expect(out.ok && out.records.map((r) => r.kind + ':' + r.id)).toEqual(['observation:dup', 'found:other']);
    expect(out.ok && out.dropped).toBe(1);
  });
  it('객체가 아닌 원소도 dropped', () => {
    const out = decodeJournal(envelope([null, 1, 'a', [], obs()]), known);
    expect(out.ok && out.dropped).toBe(4);
  });
});

describe('hasMyLocation', () => {
  const mine = { id: 'my-location', nameKo: '내 위치', latDeg: 37.6, lonDeg: 127.1, elevationM: 0, timeZone: 'Asia/Seoul' };
  it('관측, 찾음, 비교의 a 와 b 를 본다', () => {
    expect(hasMyLocation([obs(), found(), cmp()])).toBe(false);
    expect(hasMyLocation([obs({ state: state({ place: mine }) })])).toBe(true);
    expect(hasMyLocation([found({ state: state({ targetId: null, place: mine }) })])).toBe(true);
    expect(hasMyLocation([cmp({ b: state({ place: mine, instantIso: '2026-11-21T12:00:00.000Z' }), varies: 'place' })])).toBe(true);
    expect(hasMyLocation([cmp({ a: state({ place: mine }) })])).toBe(true);
    expect(hasMyLocation([])).toBe(false);
  });
});

describe('내 위치 개인정보', () => {
  it('내보낸 글의 위도·경도는 0.1 의 배수이고 긴 소수가 없다', () => {
    const mine = { id: 'my-location', nameKo: '내 위치', latDeg: 37.6, lonDeg: 127.1, elevationM: 0, timeZone: 'Asia/Seoul' };
    const rs = [obs({ state: state({ place: mine }) }), cmp({ a: state({ place: mine }), b: state({ place: mine, instantIso: '2026-11-22T12:00:00.000Z' }) })];
    const text = encodeJournal(rs, NOW);
    expect(text).toContain('"latDeg":37.6');
    expect(text).toContain('"lonDeg":127.1');
    expect(text).not.toContain('37.60000');
    expect(text).not.toContain('127.10000');
    const walk = (x: unknown): void => {
      if (Array.isArray(x)) x.forEach(walk);
      else if (typeof x === 'object' && x !== null) {
        const o = x as Record<string, unknown>;
        if (o.id === 'my-location') {
          for (const k of ['latDeg', 'lonDeg']) {
            const v = o[k] as number;
            expect(Math.abs(v * 10 - Math.round(v * 10))).toBeLessThanOrEqual(1e-9);
          }
        }
        Object.values(o).forEach(walk);
      }
    };
    walk(JSON.parse(text));
    expect(decodeJournal(text, known)).toMatchObject({ ok: true, dropped: 0 });
  });
});

describe('크기 경계와 BOM, 이상한 날짜', () => {
  const byteLen = (t: string) => new TextEncoder().encode(t).length;
  const padTo = (text: string, bytes: number): string => text.replace('{', '{' + ' '.repeat(bytes - byteLen(text)));
  const rs = [obs(), found(), cmp()];
  it('정확히 1,000,000바이트는 받고 1바이트 더는 tooBig', () => {
    const base = encodeJournal(rs, NOW);
    const exact = padTo(base, IMPORT_MAX_BYTES);
    expect(byteLen(exact)).toBe(IMPORT_MAX_BYTES);
    expect(decodeJournal(exact, known)).toEqual({ ok: true, records: rs, dropped: 0 });
    expect(decodeJournal(padTo(base, IMPORT_MAX_BYTES + 1), known)).toEqual({ ok: false, reason: 'tooBig' });
  });
  it('앞의 BOM 은 떼고 읽는다', () => {
    expect(decodeJournal('\uFEFF' + encodeJournal(rs, NOW), known)).toEqual({ ok: true, records: rs, dropped: 0 });
  });
  it('잘못된 Date 는 던지지 않고 1970 으로', () => {
    const bad = new Date(NaN);
    expect(exportFileName(bad)).toBe('sky-explorer-journal-19700101.json');
    expect(() => encodeJournal(rs, bad)).not.toThrow();
    expect((JSON.parse(encodeJournal(rs, bad)) as { exportedAt: string }).exportedAt).toBe('1970-01-01T00:00:00.000Z');
  });
});

describe('내 위치는 가져올 때도 0.1 로', () => {
  it('좌표는 0.1 로 반올림하고 고도는 0', () => {
    const mine = { id: 'my-location', nameKo: '내 위치', latDeg: 37.6, lonDeg: 127.10000000001, elevationM: 123.456789, timeZone: 'Asia/Seoul' };
    const out = decodeJournal(envelope([obs({ state: state({ place: mine }) })]), known);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.records[0]!.kind === 'observation' && out.records[0]!.state.place).toMatchObject({ latDeg: 37.6, lonDeg: 127.1, elevationM: 0 });
    const text = encodeJournal(out.records, NOW);
    expect(text).toContain('127.1');
    expect(text).not.toContain('127.10000000001');
  });
});

describe('튼튼함: 무작위로 망가뜨린 파일', () => {
  it('200번 던지지 않고, 받은 기록은 모두 다시 검사해도 통과한다', () => {
    const SEED = 12345;
    let seed = SEED;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    const pick = <T,>(a: T[]): T => a[Math.floor(rnd() * a.length)]!;
    const base = encodeJournal([obs(), found(), cmp()], NOW);
    type Doc = { records: Record<string, unknown>[] };
    const mutate = (): { text: string; count: number | null } => {
      const kind = Math.floor(rnd() * 10);
      if (kind === 4) return { text: `{"app":"sky-explorer","kind":"journal","v":1,"records":${'['.repeat(1000)}${']'.repeat(1000)}}`, count: null };
      if (kind === 2) return { text: base.slice(0, Math.floor(rnd() * base.length)), count: null };
      const o = JSON.parse(base) as Doc;
      const walkables: Record<string, unknown>[] = [];
      const collect = (x: unknown): void => {
        if (typeof x === 'object' && x !== null) {
          if (!Array.isArray(x)) walkables.push(x as Record<string, unknown>);
          Object.values(x).forEach(collect);
        }
      };
      collect(o);
      const target = pick(walkables);
      const key = pick(Object.keys(target));
      if (kind === 0) delete target[key];
      else if (kind === 1) target[key] = pick([null, 7, 'x', true, [], {}, -1, 1e308]);
      else if (kind === 3) target[key] = 'z'.repeat(2_000_000);
      else if (kind === 5) o.records.push(structuredClone(pick(o.records)));
      else if (kind === 6) {
        const c = o.records[2]!;
        [c.a, c.b] = [c.b, c.a];
      } else if (kind === 7) {
        const r = pick(o.records);
        const st = (r.state ?? r.a) as Record<string, unknown>;
        st.targetId = 'no-such-target';
      } else if (kind === 8) o.records[2]!.varies = pick(['place', 'instant', 'equipment', 'x']);
      else {
        const r = pick(o.records);
        const k2 = pick(Object.keys(r));
        r[k2] = pick([null, 3, 'q', false, {}]);
      }
      return { text: JSON.stringify(o), count: Array.isArray(o.records) ? o.records.length : null };
    };
    for (let i = 0; i < 200; i++) {
      const { text, count } = mutate();
      const msg = `seed=${SEED} i=${i} text=${text.slice(0, 200)}`;
      let out: ReturnType<typeof decodeJournal> | undefined;
      expect(() => { out = decodeJournal(text, known); }, msg).not.toThrow();
      if (!out?.ok) continue;
      if (count !== null) expect(out.records.length + out.dropped, msg).toBe(count);
      for (const r of out.records) {
        expect(parseRecord(JSON.parse(JSON.stringify(r))), msg).toEqual(r);
        if (r.kind === 'comparison') expect(isValidComparison(r), msg).toBe(true);
        expect(checkReferences(r, known), msg).toBeNull();
      }
    }
  });
  it('입력이 이상해도 던지지 않는다', () => {
    for (const x of [undefined, null, 5, {}] as unknown as string[]) expect(() => decodeJournal(x, known)).not.toThrow();
  });
});

describe('가져오기: 시점이 다른 하늘 비교', () => {
  it('내보낸 뒤 b 의 시점만 걷기로 바꾼 장소 비교는 읽을 수 없는 것으로 센다', () => {
    const st = (over: Partial<SavedState> = {}): SavedState => ({
      place: { id: 'seoul', nameKo: '서울', latDeg: 37.5, lonDeg: 127, elevationM: 38, timeZone: 'Asia/Seoul' },
      instantIso: '2026-11-21T12:00:00.000Z', equipment: { kind: 'eye' }, targetId: null,
      view: { azDeg: 180, altDeg: 30, fovDeg: 70, mode: 'sky' }, zoom: 1, options: { lines: true, names: false },
      data: { ...DATA_VERSION }, ...over,
    });
    const sydney = { id: 'sydney', nameKo: '시드니', latDeg: -33.9, lonDeg: 151.2, elevationM: 58, timeZone: 'Australia/Sydney' };
    const r = makeComparison('rcmp1', '2026-11-21T13:00:00.000Z', 'sky', { type: 'constellation', iau: 'Ori' }, 'sameSubject', st(), st({ place: sydney }))!;
    expect(r).not.toBeNull();
    const text = encodeJournal([r], new Date('2026-11-22T00:00:00.000Z'));
    const okOutcome = decodeJournal(text, { constellations: new Set(['Ori']) });
    expect(okOutcome).toMatchObject({ ok: true, dropped: 0 });
    const doc = JSON.parse(text);
    doc.records[0].b.view.mode = 'walk';
    expect(decodeJournal(JSON.stringify(doc), { constellations: new Set(['Ori']) })).toEqual({ ok: true, records: [], dropped: 1 });
  });
});
