import { describe, expect, it } from 'vitest';
import { DATA_VERSION, parseRecord, type SavedState } from '../journal/record';
import { diffStates, isValidComparison, makeComparison, normalizePair, variesOf } from './compare';

const seoul = { id: 'seoul', nameKo: '서울', latDeg: 37.5, lonDeg: 127, elevationM: 40, timeZone: 'Asia/Seoul' };
const busan = { id: 'busan', nameKo: '부산', latDeg: 35.1, lonDeg: 129, elevationM: 10, timeZone: 'Asia/Seoul' };

function state(over: Partial<SavedState> = {}): SavedState {
  return {
    place: { ...seoul }, instantIso: '2026-11-21T12:00:00.000Z', equipment: { kind: 'eye' }, targetId: 'moon',
    view: { azDeg: 120, altDeg: 30, fovDeg: 60, mode: 'sky' }, zoom: 1, options: { lines: true, names: false },
    data: { ...DATA_VERSION }, ...over,
  };
}
const scope = { kind: 'scope', scopeId: 's1', eyepieceId: 'e1' } as const;

describe('diffStates', () => {
  it('같은 상태는 모두 거짓', () => {
    expect(diffStates(state(), state())).toEqual({ place: false, instant: false, equipment: false, target: false });
  });
  it('1밀리초 다른 순간은 instant', () => {
    const d = diffStates(state(), state({ instantIso: '2026-11-21T12:00:00.001Z' }));
    expect(d).toEqual({ place: false, instant: true, equipment: false, target: false });
  });
  it('이름이나 id 만 다른 장소는 같다', () => {
    expect(diffStates(state(), state({ place: { ...seoul, id: 'x', nameKo: '다른 이름', elevationM: 99 } })).place).toBe(false);
  });
  it('위도·경도·시간대가 다르면 place', () => {
    expect(diffStates(state(), state({ place: { ...seoul, latDeg: 37.6 } })).place).toBe(true);
    expect(diffStates(state(), state({ place: { ...seoul, lonDeg: 127.1 } })).place).toBe(true);
    expect(diffStates(state(), state({ place: { ...seoul, timeZone: 'Asia/Tokyo' } })).place).toBe(true);
  });
  it('장비와 대상', () => {
    const d = diffStates(state(), state({ equipment: scope, targetId: 'jupiter' }));
    expect(d.equipment).toBe(true);
    expect(d.target).toBe(true);
  });
});

describe('normalizePair', () => {
  const a = state({ equipment: scope, targetId: 'jupiter', zoom: 4, options: { lines: false, names: true },
    view: { azDeg: 10, altDeg: 20, fovDeg: 30, mode: 'walk' }, data: { stars: 1, constellations: 1, targets: 1, app: 1 } });
  const b = state({ place: { ...busan }, instantIso: '2026-12-01T00:00:00.000Z', data: { stars: 0, constellations: 0, targets: 0, app: 0 } });

  it('sameDirection: b 의 장비·대상·시선·시야각·확대·표시 설정이 a 와 같아지고 장소·순간은 그대로', () => {
    const n = normalizePair('sky', 'sameDirection', a, b);
    expect(n.a).toEqual(a);
    expect(n.b.equipment).toEqual(scope);
    expect(n.b.targetId).toBe('jupiter');
    expect(n.b.view).toEqual(a.view);
    expect(n.b.zoom).toBe(4);
    expect(n.b.options).toEqual({ lines: false, names: true });
    expect(n.b.place).toEqual(busan);
    expect(n.b.instantIso).toBe(b.instantIso);
    expect(n.b.data).toEqual(b.data);
  });
  it('sameSubject: b 의 방위·고도·시점은 b 그대로, 시야각은 a 것', () => {
    const n = normalizePair('sky', 'sameSubject', a, b);
    expect(n.b.view).toEqual({ azDeg: 120, altDeg: 30, fovDeg: 30, mode: 'sky' });
    expect(n.b.zoom).toBe(4);
  });
  it('eyepiece: b 가 장소·순간·대상·시선·확대·표시를 a 에서 받고 장비만 b 것', () => {
    const e = state({ equipment: { kind: 'binocular', binocularId: 'b1' }, zoom: 16 });
    const n = normalizePair('eyepiece', null, a, e);
    expect(n.b.place).toEqual(a.place);
    expect(n.b.instantIso).toBe(a.instantIso);
    expect(n.b.targetId).toBe('jupiter');
    expect(n.b.view).toEqual(a.view);
    expect(n.b.zoom).toBe(4);
    expect(n.b.options).toEqual(a.options);
    expect(n.b.equipment).toEqual({ kind: 'binocular', binocularId: 'b1' });
  });
  it('입력을 바꾸지 않고 새 객체를 돌려준다', () => {
    const bCopy = structuredClone(b);
    const n = normalizePair('sky', 'sameDirection', a, b);
    expect(b).toEqual(bCopy);
    expect(n.b).not.toBe(b);
    expect(n.b.view).not.toBe(a.view);
    expect(n.b.options).not.toBe(a.options);
    expect(n.b.place).not.toBe(b.place);
  });
});

describe('variesOf', () => {
  it('sky: 장소만 → place', () => {
    expect(variesOf('sky', state(), state({ place: { ...busan } }))).toBe('place');
  });
  it('sky: 순간만 → instant', () => {
    expect(variesOf('sky', state(), state({ instantIso: '2026-11-22T12:00:00.000Z' }))).toBe('instant');
  });
  it('sky: 둘 다 → null, 같음 → null', () => {
    expect(variesOf('sky', state(), state({ place: { ...busan }, instantIso: '2026-11-22T12:00:00.000Z' }))).toBeNull();
    expect(variesOf('sky', state(), state())).toBeNull();
  });
  it('sky: 장비와 대상만 다르면 null (맞추면 같아진다)', () => {
    expect(variesOf('sky', state(), state({ equipment: scope, targetId: 'jupiter' }))).toBeNull();
  });
  it('eyepiece: 장비만 → equipment, 같은 장비 → null', () => {
    expect(variesOf('eyepiece', state(), state({ equipment: scope }))).toBe('equipment');
    expect(variesOf('eyepiece', state(), state())).toBeNull();
  });
  it('eyepiece: 장소가 달라도 맞추면 같아지므로 장비만 본다', () => {
    expect(variesOf('eyepiece', state(), state({ place: { ...busan } }))).toBeNull();
  });
});

describe('makeComparison', () => {
  const when = '2026-11-21T13:00:00.000Z';
  const later = state({ instantIso: '2026-11-22T12:00:00.000Z', zoom: 4 });

  it('한 조건만 다르지 않으면 null', () => {
    expect(makeComparison('r1', when, 'sky', { type: 'sky' }, 'sameDirection', state(), state())).toBeNull();
    expect(makeComparison('r1', when, 'sky', { type: 'sky' }, 'sameDirection', state(),
      state({ place: { ...busan }, instantIso: '2026-11-22T12:00:00.000Z' }))).toBeNull();
    expect(makeComparison('r1', when, 'eyepiece', { type: 'target', id: 'moon' }, null, state(), state())).toBeNull();
  });
  it('돌려준 기록의 a 와 b 는 맞춘 값이다', () => {
    const r = makeComparison('r1', when, 'sky', { type: 'sky' }, 'sameDirection', state(), later);
    expect(r).not.toBeNull();
    expect(r!.varies).toBe('instant');
    expect(r!.b.zoom).toBe(1);
    expect(r!.b.instantIso).toBe(later.instantIso);
    expect(r!.kind).toBe('comparison');
    expect(r!.id).toBe('r1');
    expect(r!.savedAt).toBe(when);
  });
  it('장비 비교의 aim 은 null 이고 varies 는 equipment', () => {
    const r = makeComparison('r2', when, 'eyepiece', { type: 'target', id: 'moon' }, null, state(), state({ equipment: scope }));
    expect(r!.aim).toBeNull();
    expect(r!.varies).toBe('equipment');
  });

  // 구조 규칙: eyepiece = target 대상(id 가 a.targetId) + aim null. sky = aim 필수,
  // sameDirection 은 {type:'sky'} 대상만, target/constellation 대상은 sameSubject 만.
  it('eyepiece 구조 규칙', () => {
    const e = state({ equipment: scope });
    expect(makeComparison('r', when, 'eyepiece', { type: 'sky' }, null, state(), e)).toBeNull();
    expect(makeComparison('r', when, 'eyepiece', { type: 'constellation', iau: 'Ori' }, null, state(), e)).toBeNull();
    expect(makeComparison('r', when, 'eyepiece', { type: 'target', id: 'jupiter' }, null, state(), e)).toBeNull();
    expect(makeComparison('r', when, 'eyepiece', { type: 'target', id: 'moon' }, 'sameSubject', state(), e)).toBeNull();
    expect(makeComparison('r', when, 'eyepiece', { type: 'target', id: 'moon' }, null, state({ targetId: null }), e)).toBeNull();
  });
  it('sky 구조 규칙: aim 필수, 방향/대상 조합', () => {
    expect(makeComparison('r', when, 'sky', { type: 'sky' }, null, state(), later)).toBeNull();
    expect(makeComparison('r', when, 'sky', { type: 'sky' }, 'sameSubject', state(), later)).toBeNull();
    expect(makeComparison('r', when, 'sky', { type: 'target', id: 'moon' }, 'sameDirection', state(), later)).toBeNull();
    expect(makeComparison('r', when, 'sky', { type: 'constellation', iau: 'Ori' }, 'sameDirection', state(), later)).toBeNull();
    expect(makeComparison('r', when, 'sky', { type: 'sky' }, 'sameDirection', state(), later)).not.toBeNull();
    expect(makeComparison('r', when, 'sky', { type: 'target', id: 'moon' }, 'sameSubject', state(), later)).not.toBeNull();
    expect(makeComparison('r', when, 'sky', { type: 'constellation', iau: 'Ori' }, 'sameSubject', state(), later)).not.toBeNull();
  });
  it('만든 기록은 parseRecord 가 받아들인다', () => {
    const made = [
      makeComparison('r1', when, 'sky', { type: 'sky' }, 'sameDirection', state(), later),
      makeComparison('r2', when, 'sky', { type: 'target', id: 'moon' }, 'sameSubject', state(), state({ place: { ...busan } })),
      makeComparison('r3', when, 'eyepiece', { type: 'target', id: 'moon' }, null, state(), state({ equipment: scope })),
    ];
    for (const r of made) {
      expect(r).not.toBeNull();
      expect(parseRecord(JSON.parse(JSON.stringify(r)))).toEqual(r);
      expect(isValidComparison(r!)).toBe(true);
    }
  });
});

describe('isValidComparison', () => {
  const when = '2026-11-21T13:00:00.000Z';
  const good = () => makeComparison('r1', when, 'sky', { type: 'sky' }, 'sameDirection', state(), state({ instantIso: '2026-11-22T12:00:00.000Z' }))!;

  it('맞춘 기록은 참', () => {
    expect(isValidComparison(good())).toBe(true);
  });
  it("varies 가 'place' 인데 순간도 다른 기록은 거짓", () => {
    const r = { ...good(), varies: 'place' as const, b: { ...good().b, place: { ...busan } } };
    expect(isValidComparison(r)).toBe(false);
  });
  it('varies 가 실제와 다르면 거짓', () => {
    expect(isValidComparison({ ...good(), varies: 'place' })).toBe(false);
  });
  it('b 의 확대가 a 와 다르면 거짓', () => {
    const g = good();
    expect(isValidComparison({ ...g, b: { ...g.b, zoom: 4 } })).toBe(false);
  });
  it('sameDirection 인데 b 의 시선이 다르면 거짓, sameSubject 면 참', () => {
    const g = good();
    const moved = { ...g.b, view: { ...g.b.view, azDeg: 200 } };
    expect(isValidComparison({ ...g, b: moved })).toBe(false);
    expect(isValidComparison({ ...g, subject: { type: 'target', id: 'moon' }, aim: 'sameSubject', b: moved })).toBe(true);
  });
  it('장비 기록: 맞춘 쌍이면 참, 장소가 다르면 거짓', () => {
    const r = makeComparison('r3', when, 'eyepiece', { type: 'target', id: 'moon' }, null, state(), state({ equipment: scope }))!;
    expect(isValidComparison(r)).toBe(true);
    expect(isValidComparison({ ...r, b: { ...r.b, place: { ...busan } } })).toBe(false);
  });
});
