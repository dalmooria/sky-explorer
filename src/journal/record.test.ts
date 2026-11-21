import { describe, expect, it } from 'vitest';
import { checkReferences, DATA_VERSION, newRecordId, parseRecord, type SavedState } from './record';
import { sameEquipment } from '../optics/equipment';
import { localToInstant, MAX_LOCAL, MIN_LOCAL } from '../time/zoned';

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

const obs = (over: Record<string, unknown> = {}) => ({
  kind: 'observation', id: 'r1', savedAt: '2026-11-21T12:00:00.000Z', targetId: 'moon', state: state(), ...over,
});
const found = (over: Record<string, unknown> = {}) => ({
  kind: 'found', id: 'r2', savedAt: '2026-11-21T12:00:00.000Z', iau: 'Ori', state: state({ targetId: null }), ...over,
});
const cmp = (over: Record<string, unknown> = {}) => ({
  kind: 'comparison', id: 'r3', savedAt: '2026-11-21T12:00:00.000Z',
  subject: { type: 'target', id: 'moon' }, varies: 'instant', aim: 'sameSubject',
  a: state(), b: state({ instantIso: '2026-11-22T12:00:00.000Z' }), ...over,
});
const known = { constellations: new Set(['Ori']) };
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

describe('parseRecord: 올바른 기록', () => {
  it('세 종류가 그대로 나온다', () => {
    for (const r of [obs(), found(), cmp()]) expect(parseRecord(clone(r))).toEqual(r);
  });
  it('알 수 없는 키는 빠지고 입력과 다른 새 객체다', () => {
    const input = obs({ extra: 1 }) as Record<string, unknown>;
    (input.state as Record<string, unknown>).junk = 2;
    ((input.state as { place: Record<string, unknown> }).place).junk = 3;
    const out = parseRecord(input);
    expect(out).toEqual(obs());
    expect(out).not.toBe(input);
    expect((out as { state: unknown }).state).not.toBe(input.state);
  });
  it('장비 비교는 aim 이 null 이다', () => {
    const r = cmp({
      varies: 'equipment', aim: null,
      a: state(), b: state({ equipment: { kind: 'binocular', binocularId: 'cometron-7x50' } }),
    });
    expect(parseRecord(clone(r))).toEqual(r);
  });
  it('내 위치는 0.1 의 배수 좌표만', () => {
    const mine = { id: 'my-location', nameKo: '내 위치', latDeg: 37.5, lonDeg: 127.1, elevationM: 0, timeZone: 'Asia/Seoul' };
    expect(parseRecord(obs({ state: state({ place: mine }) }))).not.toBeNull();
    expect(parseRecord(obs({ state: state({ place: { ...mine, latDeg: 37.55 } }) }))).toBeNull();
    expect(parseRecord(obs({ state: state({ place: { ...mine, lonDeg: 127.123 } }) }))).toBeNull();
  });
});

describe('parseRecord: 틀린 입력은 null', () => {
  it('객체가 아닌 것', () => {
    for (const x of [null, undefined, 1, 'a', [], [obs()], true]) expect(parseRecord(x)).toBeNull();
  });
  it('kind 와 필수 필드', () => {
    expect(parseRecord(obs({ kind: 'x' }))).toBeNull();
    expect(parseRecord(obs({ state: undefined }))).toBeNull();
    expect(parseRecord(obs({ state: null }))).toBeNull();
    expect(parseRecord(found({ iau: undefined }))).toBeNull();
    expect(parseRecord(cmp({ subject: { type: 'x' } }))).toBeNull();
    expect(parseRecord(cmp({ subject: null }))).toBeNull();
    expect(parseRecord(cmp({ b: undefined }))).toBeNull();
  });
  it('id, savedAt', () => {
    for (const id of ['', 'a'.repeat(65), 'a b', 'a/b', 1, null]) expect(parseRecord(obs({ id }))).toBeNull();
    expect(parseRecord(obs({ id: 'a'.repeat(64) }))).not.toBeNull();
    for (const savedAt of ['2026-11-21', 'nope', '2026-11-21T12:00:00Z', 5, null]) expect(parseRecord(obs({ savedAt }))).toBeNull();
  });
  it('instantIso: 형식, 범위', () => {
    for (const instantIso of ['nope', '2026-11-21', 7, null, '+275760-09-13T00:00:00.000Z']) {
      expect(parseRecord(obs({ state: state({ instantIso }) }))).toBeNull();
    }
    expect(parseRecord(obs({ state: state({ instantIso: '1899-12-31T15:32:08.000Z' }) }))).not.toBeNull();
    expect(parseRecord(obs({ state: state({ instantIso: '1899-12-31T15:32:07.000Z' }) }))).toBeNull();
  });
  it('서울의 최솟값과 최댓값 끝(밀리초)', () => {
    const min = localToInstant('Asia/Seoul', MIN_LOCAL).getTime();
    const max = localToInstant('Asia/Seoul', MAX_LOCAL).getTime();
    const at = (ms: number) => parseRecord(obs({ state: state({ instantIso: new Date(ms).toISOString() }) }));
    expect(at(min)).not.toBeNull();
    expect(at(min - 1)).toBeNull();
    expect(at(max)).not.toBeNull();
    expect(at(max + 1)).toBeNull();
  });
  it('place', () => {
    const p = state().place;
    const bad = (o: Record<string, unknown>) => parseRecord(obs({ state: state({ place: { ...p, ...o } }) }));
    expect(bad({ id: '' })).toBeNull();
    expect(bad({ id: 'a'.repeat(41) })).toBeNull();
    expect(bad({ nameKo: '' })).toBeNull();
    expect(bad({ nameKo: '가'.repeat(41) })).toBeNull();
    expect(bad({ timeZone: 'Mars/Base' })).toBeNull();
    expect(bad({ timeZone: '' })).toBeNull();
    expect(bad({ latDeg: 90.1 })).toBeNull();
    expect(bad({ latDeg: NaN })).toBeNull();
    expect(bad({ lonDeg: 180.1 })).toBeNull();
    expect(bad({ lonDeg: '1' })).toBeNull();
    expect(bad({ elevationM: -501 })).toBeNull();
    expect(bad({ elevationM: 9001 })).toBeNull();
    expect(bad({ elevationM: Infinity })).toBeNull();
    expect(bad({ latDeg: 90, lonDeg: -180, elevationM: 9000 })).not.toBeNull();
  });
  it('equipment 모양', () => {
    const bad = (equipment: unknown) => parseRecord(obs({ state: state({ equipment }) }));
    for (const e of [null, 'eye', {}, { kind: 'x' }, { kind: 'binocular' }, { kind: 'binocular', binocularId: '' },
      { kind: 'scope', scopeId: 'a' }, { kind: 'scope', eyepieceId: 'a' }, { kind: 'scope', scopeId: 'a'.repeat(41), eyepieceId: 'b' }]) {
      expect(bad(e)).toBeNull();
    }
  });
  it('targetId', () => {
    const bad = (targetId: unknown) => parseRecord(found({ state: state({ targetId }) }));
    expect(bad('sun')).toBeNull();
    expect(bad('')).toBeNull();
    expect(bad('a'.repeat(41))).toBeNull();
    expect(bad(5)).toBeNull();
    expect(bad(undefined)).toBeNull();
    expect(bad(null)).not.toBeNull();
  });
  it('view', () => {
    const v = state().view;
    const bad = (o: Record<string, unknown>) => parseRecord(obs({ state: state({ view: { ...v, ...o } }) }));
    expect(bad({ azDeg: -0.1 })).toBeNull();
    expect(bad({ azDeg: 360 })).toBeNull();
    expect(bad({ azDeg: 359.9 })).not.toBeNull();
    expect(bad({ altDeg: 90.1 })).toBeNull();
    expect(bad({ altDeg: -90.1 })).toBeNull();
    expect(bad({ fovDeg: 9.9 })).toBeNull();
    expect(bad({ fovDeg: 120.1 })).toBeNull();
    expect(bad({ fovDeg: NaN })).toBeNull();
    expect(bad({ mode: 'fly' })).toBeNull();
    expect(bad({ fovDeg: 10 })).not.toBeNull();
  });
  it('zoom, options, data', () => {
    for (const zoom of [2, 0, '1', null]) expect(parseRecord(obs({ state: state({ zoom }) }))).toBeNull();
    for (const zoom of [1, 4, 16]) expect(parseRecord(obs({ state: state({ zoom }) }))).not.toBeNull();
    expect(parseRecord(obs({ state: state({ options: { lines: 1, names: false } }) }))).toBeNull();
    expect(parseRecord(obs({ state: state({ options: { lines: true } }) }))).toBeNull();
    expect(parseRecord(obs({ state: state({ options: null }) }))).toBeNull();
    expect(parseRecord(obs({ state: state({ data: { ...DATA_VERSION, stars: -1 } }) }))).toBeNull();
    expect(parseRecord(obs({ state: state({ data: { ...DATA_VERSION, app: 1.5 } }) }))).toBeNull();
    expect(parseRecord(obs({ state: state({ data: { stars: 1, constellations: 1, targets: 1 } }) }))).toBeNull();
  });
  it('observation: targetId 일치, null 불가', () => {
    expect(parseRecord(obs({ targetId: 'mars' }))).toBeNull();
    expect(parseRecord(obs({ targetId: null, state: state({ targetId: null }) }))).toBeNull();
    expect(parseRecord(obs({ targetId: undefined }))).toBeNull();
  });
  it('found: iau', () => {
    for (const iau of ['', 'Orion', 'O1', 'O-i', 5]) expect(parseRecord(found({ iau }))).toBeNull();
    expect(parseRecord(found({ iau: 'CMa' }))).not.toBeNull();
  });
  it('comparison 규칙', () => {
    expect(parseRecord(cmp({ varies: 'time' }))).toBeNull();
    expect(parseRecord(cmp({ aim: null }))).toBeNull();
    expect(parseRecord(cmp({ aim: 'x' }))).toBeNull();
    expect(parseRecord(cmp({ aim: 'sameDirection' }))).not.toBeNull();
    expect(parseRecord(cmp({ subject: { type: 'sky' }, aim: 'sameSubject' }))).toBeNull();
    expect(parseRecord(cmp({ subject: { type: 'sky' }, aim: 'sameDirection' }))).not.toBeNull();
    expect(parseRecord(cmp({ subject: { type: 'constellation', iau: 'Orion' } }))).toBeNull();
    expect(parseRecord(cmp({ subject: { type: 'constellation', iau: 'Ori' } }))).not.toBeNull();
    const eq = { varies: 'equipment', aim: null, b: state({ equipment: { kind: 'binocular', binocularId: 'cometron-7x50' } }) };
    expect(parseRecord(cmp({ ...eq, aim: 'sameSubject' }))).toBeNull();
    expect(parseRecord(cmp({ ...eq, subject: { type: 'sky' } }))).toBeNull();
    expect(parseRecord(cmp({ ...eq, subject: { type: 'constellation', iau: 'Ori' } }))).toBeNull();
    expect(parseRecord(cmp({ ...eq, subject: { type: 'target', id: 'mars' } }))).toBeNull();
    expect(parseRecord(cmp({ ...eq, b: state({ targetId: 'mars', equipment: { kind: 'binocular', binocularId: 'cometron-7x50' } }) }))).toBeNull();
  });
});

describe('parseRecord: 위험한 키', () => {
  it('맨 위의 __proto__', () => {
    const raw = JSON.parse(`{"__proto__": {"polluted": true}, "kind":"observation","id":"r1","savedAt":"2026-11-21T12:00:00.000Z","targetId":"moon","state":${JSON.stringify(state())}}`);
    expect(Object.keys(raw)).toContain('__proto__');
    expect(parseRecord(raw)).toBeNull();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it('state.place 안의 __proto__', () => {
    const p = JSON.stringify(state().place).replace('{', '{"__proto__": {"polluted": true},');
    const raw = JSON.parse(`{"kind":"observation","id":"r1","savedAt":"2026-11-21T12:00:00.000Z","targetId":"moon","state":${JSON.stringify(state()).replace(JSON.stringify(state().place), p)}}`);
    expect(Object.keys(raw.state.place)).toContain('__proto__');
    expect(parseRecord(raw)).toBeNull();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it('constructor 와 prototype 키, 비교의 깊은 곳', () => {
    expect(parseRecord(obs({ constructor: 1 }))).toBeNull();
    expect(parseRecord(obs({ prototype: 1 }))).toBeNull();
    expect(parseRecord(cmp({ a: state({ view: { azDeg: 1, altDeg: 1, fovDeg: 60, mode: 'sky', constructor: 1 } }) }))).toBeNull();
    expect(parseRecord(cmp({ subject: { type: 'sky', prototype: {} }, aim: 'sameDirection' }))).toBeNull();
  });
});

describe('checkReferences', () => {
  it('지금 자료에 없는 대상은 parseRecord 는 통과하고 checkReferences 가 거른다', () => {
    const r = parseRecord(obs({ targetId: 'ghost', state: state({ targetId: 'ghost' }) }));
    expect(r).not.toBeNull();
    expect(checkReferences(r!, known)).toBe('unknownTarget');
  });
  it('있는 기록은 null', () => {
    for (const r of [obs(), found(), cmp()]) expect(checkReferences(parseRecord(r)!, known)).toBeNull();
  });
  it('모르는 별자리', () => {
    expect(checkReferences(parseRecord(found({ iau: 'Zzz' }))!, known)).toBe('unknownConstellation');
    const c = parseRecord(cmp({ subject: { type: 'constellation', iau: 'Zzz' } }))!;
    expect(checkReferences(c, known)).toBe('unknownConstellation');
  });
  it('모르는 장비는 어느 쪽 상태든', () => {
    const e = { kind: 'scope', scopeId: 'ghost', eyepieceId: 'x' };
    expect(checkReferences(parseRecord(obs({ state: state({ equipment: e }) }))!, known)).toBe('unknownEquipment');
    expect(checkReferences(parseRecord(cmp({ varies: 'equipment', aim: null, b: state({ equipment: e }) }))!, known)).toBe('unknownEquipment');
  });
  it('비교의 대상과 각 상태의 targetId', () => {
    expect(checkReferences(parseRecord(cmp({ subject: { type: 'target', id: 'ghost' } }))!, known)).toBe('unknownTarget');
    expect(checkReferences(parseRecord(cmp({ subject: { type: 'sky' }, aim: 'sameDirection', b: state({ targetId: 'ghost' }) }))!, known)).toBe('unknownTarget');
  });
});

describe('newRecordId', () => {
  it('같은 시각에 두 번 불러도 다르다', () => {
    let n = 0;
    const seq = [0.1, 0.9, 0.5, 0.2, 0.7, 0.3, 0.6, 0.8, 0.4, 0.05, 0.95, 0.15];
    const rnd = () => seq[n++ % seq.length];
    const now = new Date('2026-11-21T00:00:00Z');
    const a = newRecordId(now, rnd);
    const b = newRecordId(now, rnd);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^r[0-9a-z]+$/);
    expect(a.startsWith('r' + now.getTime().toString(36))).toBe(true);
    expect(parseRecord(obs({ id: a }))).not.toBeNull();
  });
  it('난수가 1 에 가까워도 [0-9a-z] 6자', () => {
    const id = newRecordId(new Date(0), () => 0.9999999);
    expect(id).toBe('r0' + 'zzzzzz');
  });
});

describe('sameEquipment', () => {
  it('옮겨도 같은 동작', () => {
    expect(sameEquipment({ kind: 'eye' }, { kind: 'eye' })).toBe(true);
    expect(sameEquipment({ kind: 'eye' }, { kind: 'binocular', binocularId: 'a' })).toBe(false);
    expect(sameEquipment({ kind: 'scope', scopeId: 'a', eyepieceId: 'b' }, { kind: 'scope', scopeId: 'a', eyepieceId: 'c' })).toBe(false);
  });
});
