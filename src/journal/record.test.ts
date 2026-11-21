import { describe, expect, it } from 'vitest';
import { checkReferences, DATA_VERSION, newRecordId, parseRecord, toSavedOptions, toSkyOptions, type SavedState } from './record';
import { isValidComparison } from '../compare/compare';
import phase4 from './__fixtures__/journal-v1-phase4.json';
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
  it('내 위치는 0.1 로 반올림하고 고도는 0 으로 저장한다', () => {
    const mine = { id: 'my-location', nameKo: '내 위치', latDeg: -0.00000000001, lonDeg: 127.10000000001, elevationM: 123.456789, timeZone: 'Asia/Seoul' };
    const out = parseRecord(obs({ state: state({ place: mine }) })) as { state: SavedState } | null;
    expect(out?.state.place.lonDeg).toBe(127.1);
    expect(Object.is(out?.state.place.latDeg, 0)).toBe(true);
    expect(out?.state.place.elevationM).toBe(0);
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

describe('고침 1차: newRecordId', () => {
  it('이상한 난수와 날짜에도 형식을 지킨다', () => {
    const ok = new Date('2026-11-21T00:00:00Z');
    for (const x of [0, 0.999999, 1, NaN, Infinity, -1]) expect(newRecordId(ok, () => x)).toMatch(/^r[0-9a-z]+$/);
    expect(newRecordId(ok, () => NaN).endsWith('000000')).toBe(true);
    expect(newRecordId(ok, () => 1).endsWith('zzzzzz')).toBe(true);
    expect(newRecordId(ok, () => 0).endsWith('000000')).toBe(true);
    expect(newRecordId(new Date(NaN), () => 0.5)).toMatch(/^r0[0-9a-z]{6}$/);
  });
});

describe('고침 1차: 값 정리', () => {
  it('-0 은 0 으로', () => {
    const out = parseRecord(obs({
      state: state({ view: { azDeg: -0, altDeg: -0, fovDeg: 60, mode: 'sky' }, place: { ...state().place, latDeg: -0, lonDeg: -0, elevationM: -0 } }),
    })) as { state: SavedState } | null;
    expect(out).not.toBeNull();
    for (const v of [out!.state.view.azDeg, out!.state.view.altDeg, out!.state.place.latDeg, out!.state.place.lonDeg, out!.state.place.elevationM]) {
      expect(Object.is(v, 0)).toBe(true);
    }
  });
  it('시간대는 정식 이름으로', () => {
    const tz = (timeZone: string) => (parseRecord(obs({ state: state({ place: { ...state().place, timeZone } }) })) as { state: SavedState }).state.place.timeZone;
    expect(tz('asia/seoul')).toBe('Asia/Seoul');
    expect(tz('Asia/Seoul')).toBe('Asia/Seoul');
    expect(tz('utc')).toBe('UTC');
    expect(tz('UTC')).toBe('UTC');
  });
  it('물려받은 속성만 있는 입력은 거절', () => {
    expect(parseRecord(Object.create(obs()))).toBeNull();
    expect(parseRecord(obs({ state: Object.create(state()) }))).toBeNull();
    expect(parseRecord(obs({ state: state({ view: Object.create(state().view) }) }))).toBeNull();
  });
  it('읽을 때마다 값이 달라지는 입력도 한 번만 읽는다', () => {
    let reads = 0;
    const raw = obs();
    Object.defineProperty(raw, 'targetId', { enumerable: true, get: () => (reads++ === 0 ? 'moon' : 'sun') });
    const out = parseRecord(raw) as { targetId: string } | null;
    expect(out === null || out.targetId !== 'sun').toBe(true);
    if (out) expect(out.targetId).toBe((out as unknown as { state: SavedState }).state.targetId);
  });
});

describe('고침 1차: 빠졌던 시험', () => {
  it('sun 은 어느 자리에서도 거절', () => {
    expect(parseRecord(cmp({ subject: { type: 'target', id: 'sun' } }))).toBeNull();
    expect(parseRecord(obs({ targetId: 'sun', state: state({ targetId: 'sun' }) }))).toBeNull();
    expect(parseRecord(cmp({ a: state({ targetId: 'sun' }) }))).toBeNull();
  });
  it('어떤 입력에도 던지지 않는다', () => {
    const cyc: Record<string, unknown> = obs();
    cyc.self = cyc;
    const getter = obs();
    Object.defineProperty(getter, 'state', { enumerable: true, get() { throw new Error('boom'); } });
    const thrower = () => { throw new Error('trap'); };
    const proxy = new Proxy({}, { get: thrower, has: thrower, ownKeys: thrower, getOwnPropertyDescriptor: thrower, getPrototypeOf: thrower });
    let deep: unknown = 1;
    for (let i = 0; i < 30; i++) deep = { x: deep };
    const deepRec = obs({ extra: deep });
    for (const x of [getter, proxy, deepRec, 10n, Symbol('s'), () => 1, new Date(), Object.create(null)]) {
      expect(() => parseRecord(x)).not.toThrow();
      expect(parseRecord(x)).toBeNull();
    }
    // 순환은 알 수 없는 키 안에만 있으면 버려지고, 결과에는 남지 않는다.
    const kept = parseRecord(cyc) as unknown as Record<string, unknown> | null;
    expect(kept === null || !('self' in kept)).toBe(true);
  });
  it('깊이 12 를 넘는 중첩은 거절', () => {
    let deep: unknown = { ok: 1 };
    for (let i = 0; i < 13; i++) deep = { n: deep };
    expect(parseRecord(obs({ extra: deep }))).toBeNull();
  });
  it('위험한 키가 배열 안에 있어도 거절', () => {
    const danger = JSON.parse('{"__proto__": {"polluted": true}}');
    expect(parseRecord(obs({ extra: [1, danger] }))).toBeNull();
    expect(parseRecord(obs({ extra: [[{ constructor: 1 }]] }))).toBeNull();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it('결과는 입력과 참조를 나누지 않는 일반 객체뿐', () => {
    const input = clone(cmp({ varies: 'equipment', aim: null, b: state({ equipment: { kind: 'binocular', binocularId: 'cometron-7x50' } }) })) as Record<string, unknown>;
    const inputs = new Set<object>();
    const collect = (x: unknown) => {
      if (typeof x !== 'object' || x === null) return;
      inputs.add(x);
      for (const v of Object.values(x)) collect(v);
    };
    collect(input);
    const out = parseRecord(input);
    expect(out).not.toBeNull();
    const seen = new Set<object>();
    const walk = (x: unknown) => {
      if (typeof x !== 'object' || x === null) return;
      expect(inputs.has(x)).toBe(false);
      expect(seen.has(x)).toBe(false);
      seen.add(x);
      expect(Object.getPrototypeOf(x)).toBe(Object.prototype);
      expect(Array.isArray(x)).toBe(false);
      for (const d of Object.values(Object.getOwnPropertyDescriptors(x))) {
        expect('value' in d).toBe(true);
        walk(d.value);
      }
    };
    walk(out);
  });
  it.each(['Australia/Sydney', 'Europe/Oslo', 'UTC', 'Asia/Seoul', 'Pacific/Honolulu'])('%s: 순간 범위 양 끝(포함)과 1ms 바깥', (timeZone) => {
    const min = localToInstant(timeZone, MIN_LOCAL).getTime();
    const max = localToInstant(timeZone, MAX_LOCAL).getTime();
    const at = (ms: number) => parseRecord(obs({ state: state({ place: { ...state().place, timeZone }, instantIso: new Date(ms).toISOString() }) }));
    expect(at(min)).not.toBeNull();
    expect(at(min - 1)).toBeNull();
    expect(at(max)).not.toBeNull();
    expect(at(max + 1)).toBeNull();
  });
  it('checkReferences: a 쪽의 모르는 장비와 검사 순서', () => {
    const e = { kind: 'scope', scopeId: 'ghost', eyepieceId: 'x' };
    expect(checkReferences(parseRecord(cmp({ varies: 'equipment', aim: null, a: state({ equipment: e }), b: state({ equipment: { kind: 'binocular', binocularId: 'cometron-7x50' } }) }))!, known)).toBe('unknownEquipment');
    expect(checkReferences(parseRecord(found({ iau: 'Zzz', state: state({ targetId: 'ghost' }) }))!, known)).toBe('unknownTarget');
  });
  it('sameEquipment: 같은 쌍안경과 같은 망원경', () => {
    expect(sameEquipment({ kind: 'binocular', binocularId: 'a' }, { kind: 'binocular', binocularId: 'a' })).toBe(true);
    expect(sameEquipment({ kind: 'binocular', binocularId: 'a' }, { kind: 'binocular', binocularId: 'b' })).toBe(false);
    expect(sameEquipment({ kind: 'scope', scopeId: 'a', eyepieceId: 'b' }, { kind: 'scope', scopeId: 'a', eyepieceId: 'b' })).toBe(true);
    expect(sameEquipment({ kind: 'scope', scopeId: 'a', eyepieceId: 'b' }, { kind: 'scope', scopeId: 'z', eyepieceId: 'b' })).toBe(false);
  });
});

describe('parseRecord: control and bidi characters in free text', () => {
  const p = state().place;
  const withPlace = (o: Record<string, unknown>) => parseRecord(obs({ state: state({ place: { ...p, ...o } }) }));
  const BAD = ['\u0000', '\u001F', '\n', '\t', '\u007F', '\u0085', '\u009F', '؜', '‎', '‏', '‪', '‮', '⁦', '⁩'];
  it.each(BAD)('a place name containing U+%s is rejected', (ch) => {
    expect(withPlace({ nameKo: `서${ch}울` })).toBeNull();
    expect(withPlace({ id: `a${ch}b` })).toBeNull();
  });
  it('other free text is checked too: equipment ids and target ids', () => {
    expect(parseRecord(obs({ state: state({ equipment: { kind: 'binocular', binocularId: 'x‮y' } }) }))).toBeNull();
    expect(parseRecord(obs({ targetId: 'mo\u0000on', state: state({ targetId: 'mo\u0000on' }) }))).toBeNull();
  });
  it('comparison places are checked', () => {
    expect(parseRecord(cmp({ b: state({ instantIso: '2026-11-22T12:00:00.000Z', place: { ...p, nameKo: '서‮울' } }) }))).toBeNull();
  });
  it('legit names with spaces, Hangul, Latin and punctuation stay valid', () => {
    for (const n of ['서울', '내 위치', 'New York', "Côte d'Ivoire", '가-나 (다)']) expect(withPlace({ nameKo: n })).not.toBeNull();
    expect(withPlace({ nameKo: '​서울' })).not.toBeNull(); // zero-width space is not in the rejected set
  });
});

describe('표시 설정의 그림(art): 기록에는 켜져 있을 때만 있다', () => {
  it('toSavedOptions: art 가 거짓이면 키가 없고, 참이면 art: true', () => {
    const off = toSavedOptions({ lines: true, names: false, art: false });
    expect(off).toStrictEqual({ lines: true, names: false });
    expect('art' in off).toBe(false);
    expect(toSavedOptions({ lines: false, names: true, art: true })).toStrictEqual({ lines: false, names: true, art: true });
  });
  it('toSkyOptions: art 가 없으면 false', () => {
    expect(toSkyOptions({ lines: true, names: false })).toStrictEqual({ lines: true, names: false, art: false });
    expect(toSkyOptions({ lines: false, names: true, art: true })).toStrictEqual({ lines: false, names: true, art: true });
  });
  it('왕복하면 그대로', () => {
    for (const lines of [true, false]) for (const names of [true, false]) for (const art of [true, false]) {
      const o = { lines, names, art };
      expect(toSkyOptions(toSavedOptions(o))).toStrictEqual(o);
      const s = toSavedOptions(o);
      expect(toSavedOptions(toSkyOptions(s))).toStrictEqual(s);
    }
  });
  it('parseRecord: art 가 없는 기록은 그대로(art 키 없음), art: true 는 받는다', () => {
    const none = parseRecord(clone(obs()));
    expect(none).toStrictEqual(obs());
    expect('art' in (none as { state: SavedState }).state.options).toBe(false);
    const on = obs({ state: state({ options: { lines: true, names: false, art: true } }) });
    expect(parseRecord(clone(on))).toStrictEqual(on);
  });
  it('parseRecord: art 가 true 가 아닌 값이면 거절한다(false 도)', () => {
    for (const art of [false, 1, 0, 'true', null, {}, []]) {
      expect(parseRecord(obs({ state: state({ options: { lines: true, names: false, art } }) }))).toBeNull();
    }
  });
});

describe('4단계 형식의 기록 400개(고정 자료)', () => {
  const records = phase4 as unknown[];
  it('400개이고 어디에도 art 가 없다', () => {
    expect(records).toHaveLength(400);
    expect(JSON.stringify(records).includes('"art"')).toBe(false);
  });
  it('모두 통과하고, 다시 직렬화하면 같으며, art 키가 생기지 않는다', () => {
    for (const r of records) {
      const p = parseRecord(clone(r));
      expect(p).not.toBeNull();
      expect(JSON.stringify(p)).toBe(JSON.stringify(r));
      const states = p!.kind === 'comparison' ? [p!.a, p!.b] : [p!.state];
      for (const s of states) expect('art' in s.options).toBe(false);
    }
  });
  it('비교 기록은 모두 isValidComparison 을 통과하고 지금 자료를 가리킨다', () => {
    let n = 0;
    for (const r of records) {
      const p = parseRecord(clone(r))!;
      expect(checkReferences(p, { constellations: new Set(['Ori', 'UMa', 'Cas', 'Cyg', 'Lyr', 'Sco', 'Leo', 'Tau', 'Gem', 'Peg', 'Sgr', 'Cru']) })).toBeNull();
      if (p.kind !== 'comparison') continue;
      n++;
      expect(isValidComparison(p)).toBe(true);
    }
    expect(n).toBe(150);
  });
});
