import { describe, expect, it } from 'vitest';
import { placeById } from '../data/places';
import { DATA_VERSION, parseRecord, type ComparisonRecord, type FoundRecord, type ObservationRecord, type SavedState } from './record';
import { differingConditions, placeOf, planReplay, recordsNote, REPLAY_FAIL_TEXT, STALE_TEXT } from './replay';

const SEOUL = placeById('seoul')!;
const seoulSaved = { id: SEOUL.id, nameKo: SEOUL.nameKo, latDeg: SEOUL.latDeg, lonDeg: SEOUL.lonDeg, elevationM: SEOUL.elevationM, timeZone: SEOUL.timeZone };

const state = (over: Partial<SavedState> = {}): SavedState => ({
  place: { ...seoulSaved },
  instantIso: '2026-11-21T12:00:00.000Z',
  equipment: { kind: 'eye' },
  targetId: 'moon',
  view: { azDeg: 180, altDeg: 30, fovDeg: 60, mode: 'sky' },
  zoom: 1,
  options: { lines: true, names: false },
  data: { ...DATA_VERSION },
  ...over,
});
const obs = (over: Partial<ObservationRecord> = {}): ObservationRecord => ({
  kind: 'observation', id: 'r1', savedAt: '2026-11-21T12:00:00.000Z', targetId: 'moon', state: state({ zoom: 4 }), ...over,
});
const found = (over: Partial<FoundRecord> = {}): FoundRecord => ({
  kind: 'found', id: 'r2', savedAt: '2026-11-21T12:00:00.000Z', iau: 'Ori', state: state({ targetId: null, view: { azDeg: 100, altDeg: 20, fovDeg: 70, mode: 'walk' } }), ...over,
});
const S70 = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' } as const;
const S203X = { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'xcel-lx-9mm' } as const;
const eqCmp = (over: Partial<ComparisonRecord> = {}): ComparisonRecord => ({
  kind: 'comparison', id: 'r3', savedAt: '2026-11-21T12:00:00.000Z',
  subject: { type: 'target', id: 'saturn' }, varies: 'equipment', aim: null,
  a: state({ targetId: 'saturn', equipment: S70 }), b: state({ targetId: 'saturn', equipment: S203X }), ...over,
});
const skyCmp = (over: Partial<ComparisonRecord> = {}): ComparisonRecord => ({
  kind: 'comparison', id: 'r4', savedAt: '2026-11-21T12:00:00.000Z',
  subject: { type: 'sky' }, varies: 'instant', aim: 'sameDirection',
  a: state({ targetId: null }), b: state({ targetId: null, instantIso: '2026-11-21T15:00:00.000Z' }), ...over,
});
const known = { constellations: new Set(['Ori']) as ReadonlySet<string> };

describe('planReplay', () => {
  it('관측 기록은 관측 화면을 연다(apply 는 그 상태)', () => {
    const r = obs();
    expect(planReplay(r, known)).toEqual({ ok: true, stale: false, open: 'observe', apply: r.state });
  });

  it('별자리 기록은 하늘을 연다: 걷기로 저장돼 있어도 apply.view.mode 는 sky', () => {
    const r = found();
    const plan = planReplay(r, known);
    expect(plan).toEqual({ ok: true, stale: false, open: 'sky', apply: { ...r.state, view: { ...r.state.view, mode: 'sky' } } });
    expect(r.state.view.mode).toBe('walk'); // 입력은 바꾸지 않는다
  });

  it('장비 비교 기록은 비교 화면을 연다(a, b, 대상 id)', () => {
    const r = eqCmp();
    expect(planReplay(r, known)).toEqual({ ok: true, stale: false, open: 'eyepieceCompare', a: r.a, b: r.b, targetId: 'saturn' });
  });

  it('하늘 비교(시간)는 frozen 이 a, apply 가 b, aim 과 subject 를 준다', () => {
    const r = skyCmp();
    expect(planReplay(r, known)).toEqual({ ok: true, stale: false, open: 'skyCompare', frozen: r.a, apply: r.b, aim: 'sameDirection', subject: { type: 'sky' } });
  });

  it('하늘 비교(장소, 같은 대상)도 skyCompare', () => {
    const r = skyCmp({ varies: 'place', aim: 'sameSubject', subject: { type: 'constellation', iau: 'Ori' }, b: state({ targetId: null, place: { id: 'sydney', nameKo: '시드니', latDeg: -33.87, lonDeg: 151.21, elevationM: 58, timeZone: 'Australia/Sydney' } }) });
    const plan = planReplay(r, known);
    expect(plan).toMatchObject({ ok: true, open: 'skyCompare', frozen: r.a, apply: r.b, aim: 'sameSubject', subject: { type: 'constellation', iau: 'Ori' } });
  });

  it('지금 자료에 없는 대상, 별자리, 장비는 ok: false', () => {
    expect(planReplay(obs({ targetId: 'nope', state: state({ targetId: 'nope' }) }), known)).toEqual({ ok: false, reason: 'unknownTarget' });
    expect(planReplay(found({ iau: 'Xyz' }), known)).toEqual({ ok: false, reason: 'unknownConstellation' });
    expect(planReplay(obs({ state: state({ equipment: { kind: 'binocular', binocularId: 'gone' } }) }), known)).toEqual({ ok: false, reason: 'unknownEquipment' });
    expect(planReplay(eqCmp({ b: state({ targetId: 'saturn', equipment: { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'gone' } }) }), known)).toEqual({ ok: false, reason: 'unknownEquipment' });
  });

  it('자료 version 이 다르면 stale: 비교는 b 만 달라도', () => {
    expect(planReplay(obs({ state: state({ data: { ...DATA_VERSION, stars: 0 } }) }), known)).toMatchObject({ ok: true, stale: true });
    expect(planReplay(found({ state: state({ targetId: null, data: { ...DATA_VERSION, app: 2 } }) }), known)).toMatchObject({ ok: true, stale: true });
    const r = skyCmp();
    expect(planReplay({ ...r, b: { ...r.b, data: { ...DATA_VERSION, constellations: 9 } } }, known)).toMatchObject({ ok: true, stale: true, open: 'skyCompare' });
    expect(planReplay({ ...eqCmp(), b: { ...eqCmp().b, data: { ...DATA_VERSION, targets: 0 } } }, known)).toMatchObject({ ok: true, stale: true, open: 'eyepieceCompare' });
    expect(planReplay(skyCmp(), known)).toMatchObject({ stale: false });
  });

  it('돌려준 상태를 바꿔도 기록은 그대로다', () => {
    const r = obs();
    const plan = planReplay(r, known);
    if (!plan.ok || plan.open !== 'observe') throw new Error('plan');
    plan.apply.place.latDeg = 0;
    expect(r.state.place.latDeg).toBe(SEOUL.latDeg);
  });
});

describe('placeOf', () => {
  it('도시 목록의 곳과 같으면 목록의 Place(기후대 포함)를 그대로', () => {
    expect(placeOf(seoulSaved)).toBe(SEOUL);
  });
  it('목록의 id 라도 좌표가 다르면 기록의 여섯 필드 그대로', () => {
    const moved = { ...seoulSaved, latDeg: 10.5 };
    const p = placeOf(moved);
    expect(p).toEqual(moved);
    expect(p.climate).toBeUndefined(); // 기후대는 위도로 정해진다(climateOf)
  });
  it('목록의 id 와 좌표라도 이름이나 고도가 다르면 기록의 여섯 필드 그대로(여섯 필드가 모두 같을 때만 목록의 곳)', () => {
    for (const changed of [{ nameKo: '다른 서울' }, { elevationM: SEOUL.elevationM + 1 }]) {
      const rec = { ...seoulSaved, ...changed };
      const p = placeOf(rec);
      expect(p).not.toBe(SEOUL);
      expect(p).toEqual(rec);
    }
  });
  it('돌려준 Place 의 여섯 필드는 늘 기록의 것과 같다', () => {
    for (const rec of [seoulSaved, { ...seoulSaved, latDeg: 1 }, { ...seoulSaved, nameKo: 'x' }]) {
      const p = placeOf(rec);
      expect({ id: p.id, nameKo: p.nameKo, latDeg: p.latDeg, lonDeg: p.lonDeg, elevationM: p.elevationM, timeZone: p.timeZone }).toEqual(rec);
    }
  });
  it('내 위치는 기록의 좌표 그대로', () => {
    const mine = { id: 'my-location', nameKo: '내 위치', latDeg: 35.1, lonDeg: 129, elevationM: 0, timeZone: 'Asia/Seoul' };
    expect(placeOf(mine)).toEqual(mine);
  });
});

describe('differingConditions', () => {
  it('같으면 빈 배열', () => {
    expect(differingConditions(state(), state({ view: { azDeg: 1, altDeg: 2, fovDeg: 30, mode: 'walk' }, zoom: 16 }))).toEqual([]);
  });
  it('장소(값으로), 순간(밀리초), 장비(값으로), 이 순서', () => {
    const b = state({ place: { ...seoulSaved, lonDeg: 1 }, instantIso: '2026-11-21T12:00:00.001Z', equipment: S70 });
    expect(differingConditions(state({ equipment: S203X }), b)).toEqual(['place', 'instant', 'equipment']);
    expect(differingConditions(state(), state({ equipment: { ...S70 } }))).toEqual(['equipment']);
    expect(differingConditions(state({ equipment: { ...S70 } }), state({ equipment: { ...S70 } }))).toEqual([]);
    // 장소는 저장한 여섯 필드 모두의 값으로 본다(이름, id, 고도도)
    expect(differingConditions(state(), state({ place: { ...seoulSaved, nameKo: '다른 이름' } }))).toEqual(['place']);
    expect(differingConditions(state(), state({ place: { ...seoulSaved, id: 'my-location' } }))).toEqual(['place']);
    expect(differingConditions(state(), state({ place: { ...seoulSaved, elevationM: 0 } }))).toEqual(['place']);
    expect(differingConditions(state(), state({ place: { ...seoulSaved } }))).toEqual([]);
  });
});

describe('recordsNote와 문장', () => {
  it('하나만 다르면 "두 기록은 X만 달라.", 여럿이면 목록, 없으면 같다', () => {
    expect(recordsNote(['equipment'])).toBe('두 기록은 장비만 달라.');
    expect(recordsNote(['place'])).toBe('두 기록은 장소만 달라.');
    expect(recordsNote(['instant'])).toBe('두 기록은 시간만 달라.');
    expect(recordsNote(['place', 'instant'])).toBe('두 기록은 여러 가지가 달라: 장소, 시간.');
    expect(recordsNote(['place', 'instant', 'equipment'])).toBe('두 기록은 여러 가지가 달라: 장소, 시간, 장비.');
    expect(recordsNote([])).toBe('두 기록은 조건이 같아.');
  });
  it('실패와 옛 자료의 문장', () => {
    expect(REPLAY_FAIL_TEXT).toEqual({
      unknownTarget: '이 기록의 대상은 지금 자료에 없어서 다시 볼 수 없어.',
      unknownConstellation: '이 기록의 별자리는 지금 자료에 없어서 다시 볼 수 없어.',
      unknownEquipment: '이 기록의 장비는 지금 자료에 없어서 다시 볼 수 없어.',
    });
    expect(STALE_TEXT).toBe('이 기록은 예전 자료로 남긴 거야. 지금 모습과 조금 다를 수 있어.');
  });
});

describe('시간대 이름이 달라도 같은 도시', () => {
  const DELHI = placeById('newdelhi')!;
  const delhiSaved = { id: DELHI.id, nameKo: DELHI.nameKo, latDeg: DELHI.latDeg, lonDeg: DELHI.lonDeg, elevationM: DELHI.elevationM, timeZone: DELHI.timeZone };
  it('뉴델리의 두 관측 기록(하나는 저장소를 거친 것)은 장소가 다르지 않다', () => {
    const fresh = obs({ state: state({ place: { ...delhiSaved }, zoom: 4 }) });
    const back = parseRecord(JSON.parse(JSON.stringify(fresh)));
    if (back?.kind !== 'observation') throw new Error('not an observation');
    expect(differingConditions(fresh.state, back.state)).not.toContain('place');
    expect(placeOf(back.state.place)).toBe(DELHI);
  });
  it('다른 철자의 시간대로 저장된 뉴델리도 목록의 객체로 돌아온다', () => {
    const alias = DELHI.timeZone === 'Asia/Kolkata' ? 'Asia/Calcutta' : 'Asia/Kolkata';
    expect(placeOf({ ...delhiSaved, timeZone: alias })).toBe(DELHI);
    expect(differingConditions(state({ place: { ...delhiSaved } }), state({ place: { ...delhiSaved, timeZone: alias } }))).toEqual([]);
  });
});
