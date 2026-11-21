import { describe, expect, test } from 'vitest';
import { PLACES } from '../data/places';
import { NAKED_EYE } from '../optics/equipment';
import type { ObserveSnapshot } from '../ui/observe-screen';
import type { Conditions } from '../state/conditions';
import { captureState, createRecordFactory } from './capture';
import { DATA_VERSION, parseRecord } from './record';
import { MY_LOCATION_ID } from '../location/my-location';
import { samePlace } from '../location/same-place';
import { placeOf } from './replay';
import { createJournalStore } from './journal-store';

const memoryStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

const SEOUL = PLACES.find((p) => p.id === 'seoul')!;
const INSTANT = new Date('1899-12-31T15:32:08.000Z');
const cond = (over: Partial<Conditions> = {}): Conditions => ({ place: SEOUL, instant: INSTANT, equipment: NAKED_EYE, targetId: 'saturn', ...over });
const VIEW = { azDeg: 123.4, altDeg: 30, fovDeg: 70 };
const OPTS = { lines: true, names: false, art: false };

describe('captureState', () => {
  test('순간은 그대로이고 parseRecord 를 통과한다', () => {
    const s = captureState({ conditions: cond(), view: VIEW, mode: 'sky', zoom: 4, options: OPTS });
    expect(s.instantIso).toBe('1899-12-31T15:32:08.000Z');
    const rec = { kind: 'found' as const, id: 'r1', savedAt: '2026-11-21T00:00:00.000Z', iau: 'Ori', state: s };
    expect(parseRecord(rec)).toEqual(rec);
  });
  test('밀리초가 있는 순간도 그대로', () => {
    const s = captureState({ conditions: cond({ instant: new Date('2026-11-20T12:00:00.123Z') }), view: VIEW, mode: 'walk', zoom: 1, options: OPTS });
    expect(s.instantIso).toBe('2026-11-20T12:00:00.123Z');
  });
  test('장소는 여섯 필드만(climate 없음), 데이터 버전은 DATA_VERSION', () => {
    const s = captureState({ conditions: cond({ place: { ...SEOUL, climate: 'temperate' as never } }), view: VIEW, mode: 'walk', zoom: 1, options: OPTS });
    expect(Object.keys(s.place).sort()).toEqual(['elevationM', 'id', 'latDeg', 'lonDeg', 'nameKo', 'timeZone']);
    expect(s.data).toEqual(DATA_VERSION);
  });
  test('시선·확대·표시 설정·장비·대상이 들어가고 입력과 같은 객체를 쓰지 않는다', () => {
    const o = { lines: false, names: true, art: false };
    const s = captureState({ conditions: cond(), view: VIEW, mode: 'sky', zoom: 16, options: o });
    expect(s.view).toEqual({ ...VIEW, mode: 'sky' });
    expect(s.zoom).toBe(16);
    expect(s.options).toEqual({ lines: false, names: true });
    expect(s.options).not.toBe(o);
    expect(s.equipment).toEqual(NAKED_EYE);
    expect(s.equipment).not.toBe(NAKED_EYE);
    expect(s.targetId).toBe('saturn');
  });
  test('방위를 0~360 으로 접는다', () => {
    const s = captureState({ conditions: cond(), view: { azDeg: -10, altDeg: 0, fovDeg: 70 }, mode: 'walk', zoom: 1, options: OPTS });
    expect(s.view.azDeg).toBe(350);
    const r = captureState({ conditions: cond(), view: { azDeg: 360, altDeg: 0, fovDeg: 70 }, mode: 'walk', zoom: 1, options: OPTS });
    expect(r.view.azDeg).toBe(0);
  });
});

describe('captureState: 내 위치와 한계', () => {
  const mine = { id: MY_LOCATION_ID, nameKo: '내 위치', latDeg: 37.56651, lonDeg: 126.97812, elevationM: 123, timeZone: 'Asia/Seoul' };
  test('내 위치는 0.1° 로 반올림하고 고도는 0 이며 parseRecord 를 통과한다', () => {
    const s = captureState({ conditions: cond({ place: mine, instant: MID }), view: VIEW, mode: 'walk', zoom: 1, options: OPTS });
    expect(s.place.latDeg).toBe(37.6);
    expect(s.place.lonDeg).toBe(127);
    expect(s.place.elevationM).toBe(0);
    const rec = { kind: 'found' as const, id: 'r1', savedAt: '2026-11-21T00:00:00.000Z', iau: 'Ori', state: s };
    expect(parseRecord(rec)).toEqual(rec);
  });
  test('다른 장소의 좌표와 고도는 그대로', () => {
    const s = captureState({ conditions: cond(), view: VIEW, mode: 'walk', zoom: 1, options: OPTS });
    expect(s.place.latDeg).toBe(SEOUL.latDeg);
    expect(s.place.elevationM).toBe(SEOUL.elevationM);
  });
  test('시선을 범위로 자른다(고도 ±90, 시야각 10~120, 숫자가 아니면 안전한 값)', () => {
    const f = (view: { azDeg: number; altDeg: number; fovDeg: number }) => captureState({ conditions: cond(), view, mode: 'sky', zoom: 1, options: OPTS }).view;
    expect(f({ azDeg: 0, altDeg: 95, fovDeg: 200 })).toMatchObject({ altDeg: 90, fovDeg: 120 });
    expect(f({ azDeg: 0, altDeg: -95, fovDeg: 1 })).toMatchObject({ altDeg: -90, fovDeg: 10 });
    expect(f({ azDeg: NaN, altDeg: NaN, fovDeg: NaN })).toMatchObject({ azDeg: 0, altDeg: -90, fovDeg: 10 });
    expect(f({ azDeg: 720.5, altDeg: 0, fovDeg: 70 }).azDeg).toBe(0.5);
  });
});

describe('createRecordFactory', () => {
  test('taken: 이미 있는 id 이면 한 번 다시 뽑는다', () => {
    const cur = () => ({ conditions: cond({ targetId: null }), view: VIEW, mode: 'sky' as const, options: OPTS });
    const first = createRecordFactory({ now: () => new Date(0), random: () => 0.1, current: cur }).found('Ori').id;
    let n = 0;
    const seq = [0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5]; // 처음 여섯은 같은 id, 다시 뽑으면 다르다
    const taken = new Set([first]);
    const second = createRecordFactory({ now: () => new Date(0), random: () => seq[n++], taken: (id) => taken.has(id), current: cur }).found('Ori').id;
    expect(second).not.toBe(first);
    expect(n).toBe(12);
  });
  test('taken: 다시 뽑아도 계속 있는 id 이면 끝내 쓰이지 않은 id 를 준다(형식에 맞는)', () => {
    const cur = () => ({ conditions: cond({ targetId: null }), view: VIEW, mode: 'sky' as const, options: OPTS });
    const base = createRecordFactory({ now: () => new Date(0), random: () => 0.1, current: cur }).found('Ori').id;
    const taken = new Set([base, `${base}-2`, `${base}-3`]);
    let asked = 0;
    const f = createRecordFactory({ now: () => new Date(0), random: () => 0.1, taken: (id) => (asked++, taken.has(id)), current: cur });
    const r = f.found('Ori');
    expect(taken.has(r.id)).toBe(false);
    expect(parseRecord(JSON.parse(JSON.stringify(r)))).toEqual(r);
    expect(asked).toBeLessThan(100);
  });
  test('기록 공장과 도감: 시계와 무작위가 같아도 두 기록이 모두 남는다', () => {
    const journal = createJournalStore({ storage: memoryStorage() });
    const cur = () => ({ conditions: cond({ targetId: null }), view: VIEW, mode: 'sky' as const, options: OPTS });
    const f = createRecordFactory({ now: () => new Date(0), random: () => 0.1, taken: (id) => journal.all().some((x) => x.id === id), current: cur });
    expect(journal.add(f.found('Ori'))).toEqual({ ok: true });
    expect(journal.add(f.found('UMi'))).toEqual({ ok: true });
    expect(journal.all().map((x) => x.kind === 'found' && x.iau)).toEqual(['Ori', 'UMi']);
  });
  const NOW = new Date('2026-11-21T10:00:00.000Z');
  const current = () => ({ conditions: cond({ targetId: null }), view: VIEW, mode: 'sky' as const, options: OPTS });
  const snap = (over: Partial<ObserveSnapshot> = {}): ObserveSnapshot => ({ conditions: cond(), zoom: 4, drew: true, ...over });
  const make = (random: () => number = () => 0.5) => createRecordFactory({ now: () => NOW, random, current });

  test('별자리 기록: 확대 1, 그때의 시선과 모드, 지금 조건', () => {
    const r = make().found('Ori');
    expect(r).toMatchObject({ kind: 'found', iau: 'Ori', savedAt: NOW.toISOString() });
    expect(r.state.zoom).toBe(1);
    expect(r.state.view).toEqual({ ...VIEW, mode: 'sky' });
    expect(r.state.targetId).toBeNull();
    expect(parseRecord(r)).toEqual(r);
  });
  test('관측 기록은 스냅샷의 조건과 확대를 쓴다(저장소가 움직였어도)', () => {
    const other = new Date('2026-12-01T00:00:00.000Z');
    const f = createRecordFactory({
      now: () => NOW, random: () => 0.1,
      current: () => ({ conditions: cond({ instant: other, targetId: 'jupiter' }), view: VIEW, mode: 'walk', options: OPTS }),
    });
    const r = f.observation(snap());
    expect(r.targetId).toBe('saturn');
    expect(r.state.targetId).toBe('saturn');
    expect(r.state.instantIso).toBe(INSTANT.toISOString());
    expect(r.state.zoom).toBe(4);
    expect(r.state.view.mode).toBe('walk');
    expect(parseRecord(r)).toEqual(r);
  });
  test('같은 밀리초에 random 이 다르면 id 가 다르다', () => {
    let n = 0;
    const f = make(() => (n++ % 36) / 36);
    expect(f.found('Ori').id).not.toBe(f.found('Ori').id);
  });
  test('대상이 없는 스냅샷은 던진다', () => {
    expect(() => make().observation(snap({ conditions: cond({ targetId: null }) }))).toThrow();
  });
  test('비교: 거절되면 null, 되면 parseRecord 를 통과한다', () => {
    const f = make();
    const a = captureState({ conditions: cond(), view: VIEW, mode: 'sky', zoom: 1, options: OPTS });
    expect(f.comparison('sky', { type: 'sky' }, 'sameDirection', a, a)).toBeNull();
    const b = captureState({ conditions: cond({ instant: new Date(INSTANT.getTime() + 3600_000) }), view: VIEW, mode: 'sky', zoom: 1, options: OPTS });
    const r = f.comparison('sky', { type: 'sky' }, 'sameDirection', a, b)!;
    expect(r.varies).toBe('instant');
    expect(parseRecord(r)).toEqual(r);
  });
});

const MID = new Date('2026-11-21T12:00:00.000Z');
describe('시간대 이름: 새 기록과 다시 읽은 기록은 같다', () => {
  test('도시 목록의 모든 곳: 기록 → JSON → parseRecord 는 처음과 같은 곳이고 placeOf 는 목록의 객체', () => {
    for (const city of PLACES) {
      const s = captureState({ conditions: cond({ place: city, instant: MID }), view: VIEW, mode: 'sky', zoom: 1, options: OPTS });
      const rec = { kind: 'found' as const, id: 'r1', savedAt: '2026-11-21T00:00:00.000Z', iau: 'Ori', state: s };
      const back = parseRecord(JSON.parse(JSON.stringify(rec)));
      expect(back, city.id).not.toBeNull();
      if (back?.kind !== 'found') throw new Error('not found');
      expect(back, city.id).toEqual(rec); // 새 기록과 다시 읽은 기록이 똑같다
      expect(samePlace(back.state.place, city), city.id).toBe(true);
      expect(placeOf(back.state.place), city.id).toBe(city);
    }
  });
  test('내 위치도 새 기록과 다시 읽은 기록이 같다', () => {
    const mine = { id: MY_LOCATION_ID, nameKo: '내 위치', latDeg: 22.6, lonDeg: 88.4, elevationM: 0, timeZone: 'Asia/Kolkata' };
    const s = captureState({ conditions: cond({ place: mine, instant: MID }), view: VIEW, mode: 'sky', zoom: 1, options: OPTS });
    const rec = { kind: 'found' as const, id: 'r1', savedAt: '2026-11-21T00:00:00.000Z', iau: 'Ori', state: s };
    expect(parseRecord(JSON.parse(JSON.stringify(rec)))).toEqual(rec);
    expect(samePlace(s.place, mine)).toBe(true);
  });
});

describe('captureState: 그림(art)', () => {
  test('art 가 켜져 있을 때만 art: true 를 넣는다', () => {
    const on = captureState({ conditions: cond(), view: VIEW, mode: 'sky', zoom: 1, options: { lines: true, names: true, art: true } });
    expect(on.options).toStrictEqual({ lines: true, names: true, art: true });
    const off = captureState({ conditions: cond(), view: VIEW, mode: 'sky', zoom: 1, options: { lines: true, names: true, art: false } });
    expect(off.options).toStrictEqual({ lines: true, names: true });
    expect('art' in off.options).toBe(false);
    const rec = { kind: 'found' as const, id: 'r1', savedAt: '2026-11-21T00:00:00.000Z', iau: 'Ori', state: on };
    expect(parseRecord(rec)).toStrictEqual(rec);
  });
});
