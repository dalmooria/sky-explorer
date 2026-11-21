import { describe, expect, test } from 'vitest';
import { PLACES } from '../data/places';
import { NAKED_EYE } from '../optics/equipment';
import type { ObserveSnapshot } from '../ui/observe-screen';
import type { Conditions } from '../state/conditions';
import { captureState, createRecordFactory } from './capture';
import { DATA_VERSION, parseRecord } from './record';

const SEOUL = PLACES.find((p) => p.id === 'seoul')!;
const INSTANT = new Date('1899-12-31T15:32:08.000Z');
const cond = (over: Partial<Conditions> = {}): Conditions => ({ place: SEOUL, instant: INSTANT, equipment: NAKED_EYE, targetId: 'saturn', ...over });
const VIEW = { azDeg: 123.4, altDeg: 30, fovDeg: 70 };
const OPTS = { lines: true, names: false };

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
    const o = { lines: false, names: true };
    const s = captureState({ conditions: cond(), view: VIEW, mode: 'sky', zoom: 16, options: o });
    expect(s.view).toEqual({ ...VIEW, mode: 'sky' });
    expect(s.zoom).toBe(16);
    expect(s.options).toEqual(o);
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

describe('createRecordFactory', () => {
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
