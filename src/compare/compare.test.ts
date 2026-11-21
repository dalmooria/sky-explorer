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
  it('sameSubject: b 의 방위·고도는 b 그대로, 시야각과 시점은 a 것', () => {
    const n = normalizePair('sky', 'sameSubject', a, b);
    expect(n.b.view).toEqual({ azDeg: 120, altDeg: 30, fovDeg: 30, mode: 'walk' });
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

function deepFreeze<T>(x: T): T {
  if (typeof x === 'object' && x !== null) {
    Object.freeze(x);
    for (const v of Object.values(x)) deepFreeze(v);
  }
  return x;
}

describe('fix round 1', () => {
  const when = '2026-11-21T13:00:00.000Z';
  const later = '2026-11-22T12:00:00.000Z';
  const moon = { type: 'target', id: 'moon' } as const;

  it('normalizePair 는 멱등이다', () => {
    const a = state({ equipment: scope, zoom: 4, view: { azDeg: 1, altDeg: 2, fovDeg: 30, mode: 'walk' } });
    const b = state({ place: { ...busan } });
    for (const [kind, aim] of [['sky', 'sameDirection'], ['sky', 'sameSubject'], ['eyepiece', null]] as const) {
      const once = normalizePair(kind, aim, a, b);
      expect(normalizePair(kind, aim, once.a, once.b)).toEqual(once);
    }
  });
  it('깊게 얼린 a, b 도 바꾸지 않는다', () => {
    const a = deepFreeze(state({ equipment: scope, zoom: 4 }));
    const b = deepFreeze(state({ place: { ...busan } }));
    expect(() => normalizePair('sky', 'sameDirection', a, b)).not.toThrow();
    expect(() => normalizePair('eyepiece', null, a, b)).not.toThrow();
    expect(() => makeComparison('r', when, 'sky', { type: 'sky' }, 'sameDirection', a, b)).not.toThrow();
  });
  it('variesOf 는 맞추지 않은 입력도 같은 답을 준다', () => {
    const a = state();
    const b = state({ place: { ...busan }, equipment: scope, targetId: 'jupiter', zoom: 16, options: { lines: false, names: true } });
    const n = normalizePair('sky', 'sameSubject', a, b);
    expect(variesOf('sky', a, b)).toBe('place');
    expect(variesOf('sky', n.a, n.b)).toBe('place');
    const e = state({ place: { ...busan }, equipment: scope });
    const ne = normalizePair('eyepiece', null, a, e);
    expect(variesOf('eyepiece', a, e)).toBe(variesOf('eyepiece', ne.a, ne.b));
  });
  it('접안 비교: 달 맨눈과 한 시간 뒤 망원경 목성은 null', () => {
    const b = state({ targetId: 'jupiter', equipment: scope, instantIso: '2026-11-21T13:00:00.000Z' });
    expect(makeComparison('r', when, 'eyepiece', moon, null, state(), b)).toBeNull();
    expect(makeComparison('r', when, 'eyepiece', moon, null, state(), state({ equipment: scope, instantIso: later }))).toBeNull();
    expect(makeComparison('r', when, 'eyepiece', moon, null, state(), state({ equipment: scope, place: { ...busan } }))).toBeNull();
  });
  it('접안 비교: 시선·확대·표시 설정은 조용히 맞춘다', () => {
    const b = state({ equipment: scope, zoom: 16, options: { lines: false, names: true }, view: { azDeg: 5, altDeg: 5, fovDeg: 40, mode: 'walk' } });
    const r = makeComparison('r', when, 'eyepiece', moon, null, state(), b)!;
    expect(r.b.view).toEqual(state().view);
    expect(r.b.zoom).toBe(1);
  });
  it('하늘 비교: 장비·대상이 달라도 맞춰서 만든다', () => {
    const r = makeComparison('r', when, 'sky', { type: 'sky' }, 'sameDirection', state(),
      state({ instantIso: later, equipment: scope, targetId: 'jupiter' }));
    expect(r!.b.equipment).toEqual({ kind: 'eye' });
    expect(r!.b.targetId).toBe('moon');
  });
  it("instant 비교: b.place 가 id·이름만 달라도 만든 뒤 a.place 와 같다", () => {
    const b = state({ instantIso: later, place: { ...seoul, id: 'other', nameKo: '다른', elevationM: 5 } });
    const r = makeComparison('r', when, 'sky', { type: 'sky' }, 'sameDirection', state(), b)!;
    expect(r.varies).toBe('instant');
    expect(r.b.place).toEqual(r.a.place);
    expect(isValidComparison(r)).toBe(true);
  });
  it("place 비교: b 는 자기 장소를 지킨다", () => {
    const r = makeComparison('r', when, 'sky', { type: 'sky' }, 'sameDirection', state(), state({ place: { ...busan } }))!;
    expect(r.b.place).toEqual(busan);
  });

  describe('isValidComparison 변조', () => {
    const inst = () => makeComparison('r', when, 'sky', { type: 'sky' }, 'sameDirection', state(), state({ instantIso: later }))!;
    const eq = () => makeComparison('r', when, 'eyepiece', moon, null, state(), state({ equipment: scope }))!;

    it("'instant' 인데 순간이 같다", () => {
      const r = inst();
      expect(isValidComparison({ ...r, b: { ...r.b, instantIso: r.a.instantIso } })).toBe(false);
    });
    it('표시 설정이 다르다', () => {
      const r = inst();
      expect(isValidComparison({ ...r, b: { ...r.b, options: { lines: false, names: true } } })).toBe(false);
    });
    it("'instant' 인데 장소 id 만 다르다", () => {
      const r = inst();
      expect(isValidComparison({ ...r, b: { ...r.b, place: { ...r.b.place, id: 'x' } } })).toBe(false);
    });
    it('장비 비교인데 순간이 다르다', () => {
      const r = eq();
      expect(isValidComparison({ ...r, b: { ...r.b, instantIso: later } })).toBe(false);
    });
    it("'equipment' 인데 장비가 같다", () => {
      const r = eq();
      expect(isValidComparison({ ...r, b: { ...r.b, equipment: { kind: 'eye' } } })).toBe(false);
    });
    it('sameDirection 에 대상·별자리 대상', () => {
      const r = inst();
      expect(isValidComparison({ ...r, subject: moon })).toBe(false);
      expect(isValidComparison({ ...r, subject: { type: 'constellation', iau: 'Ori' } })).toBe(false);
    });
    it('sameSubject 에 하늘 대상', () => {
      const r = inst();
      expect(isValidComparison({ ...r, aim: 'sameSubject' })).toBe(false);
    });
    it('장비 비교의 대상 id 가 상태의 targetId 와 다르다', () => {
      const r = eq();
      expect(isValidComparison({ ...r, subject: { type: 'target', id: 'jupiter' } })).toBe(false);
    });
    it('장비 비교에 aim 이 있다', () => {
      expect(isValidComparison({ ...eq(), aim: 'sameSubject' })).toBe(false);
    });
    it('하늘 비교에서는 대상 id 와 targetId 가 독립이다', () => {
      const r = makeComparison('r', when, 'sky', { type: 'target', id: 'jupiter' }, 'sameSubject', state(), state({ instantIso: later }))!;
      expect(isValidComparison(r)).toBe(true);
      const c = makeComparison('r', when, 'sky', { type: 'constellation', iau: 'Ori' }, 'sameSubject', state({ targetId: null }), state({ targetId: null, instantIso: later }))!;
      expect(isValidComparison(c)).toBe(true);
    });
  });

  it('대소문자만 다른 시간대는 parseRecord 뒤에 같은 장소로 본다', () => {
    const r = inst0();
    const raw = JSON.parse(JSON.stringify(r));
    raw.b.place.timeZone = 'asia/seoul';
    const parsed = parseRecord(raw);
    expect(parsed).not.toBeNull();
    if (parsed?.kind !== 'comparison') throw new Error('not a comparison');
    expect(parsed.a.place.timeZone).toBe(parsed.b.place.timeZone);
    expect(diffStates(parsed.a, parsed.b).place).toBe(false);
    expect(isValidComparison(parsed)).toBe(true);
  });
});

function inst0() {
  return makeComparison('r', '2026-11-21T13:00:00.000Z', 'sky', { type: 'sky' }, 'sameDirection', state(),
    state({ instantIso: '2026-11-22T12:00:00.000Z' }))!;
}

describe('시간대 이름: 같은 도시는 저장소를 거쳐도 같은 곳', () => {
  const delhi = { id: 'newdelhi', nameKo: '뉴델리', latDeg: 28.6, lonDeg: 77.2, elevationM: 216, timeZone: 'Asia/Kolkata' };
  const alias = { ...delhi, timeZone: 'Asia/Calcutta' };
  it('철자만 다른 시간대는 장소 차이가 아니다', () => {
    expect(diffStates(state({ place: { ...delhi } }), state({ place: { ...alias } })).place).toBe(false);
  });
  it('저장소를 거친 같은 도시와의 장소 비교는 비교가 아니다', () => {
    const a = state({ place: { ...delhi } });
    const rec = { kind: 'found', id: 'r1', savedAt: '2026-11-21T00:00:00.000Z', iau: 'Ori', state: a };
    const back = parseRecord(JSON.parse(JSON.stringify(rec)));
    if (back?.kind !== 'found') throw new Error('not found');
    expect(variesOf('sky', a, back.state)).toBeNull();
    expect(makeComparison('r', '2026-11-21T13:00:00.000Z', 'sky', { type: 'sky' }, 'sameDirection', a, back.state)).toBeNull();
    expect(makeComparison('r', '2026-11-21T13:00:00.000Z', 'sky', { type: 'sky' }, 'sameDirection', a, state({ place: { ...alias } }))).toBeNull();
  });
});

describe('하늘 비교의 시점(view.mode)', () => {
  const when = '2026-11-21T13:00:00.000Z';
  const walk = (s: SavedState): SavedState => ({ ...s, view: { ...s.view, mode: 'walk' } });
  it('normalizePair(sky): sameSubject 에서도 b 의 시점은 a 의 것', () => {
    expect(normalizePair('sky', 'sameSubject', state(), walk(state({ place: { ...busan } }))).b.view.mode).toBe('sky');
    expect(normalizePair('sky', null, state(), walk(state({ place: { ...busan } }))).b.view.mode).toBe('sky');
  });
  it('a 는 하늘 시점, b 는 걷기 시점인 장소 비교는 맞지 않다(두 가지가 다르다)', () => {
    const r = makeComparison('r', when, 'sky', { type: 'target', id: 'moon' }, 'sameSubject', state(), state({ place: { ...busan } }))!;
    expect(isValidComparison(r)).toBe(true);
    expect(isValidComparison({ ...r, b: walk(r.b) })).toBe(false);
    expect(isValidComparison({ ...r, a: walk(r.a), b: walk(r.b) })).toBe(false); // 하늘 비교는 늘 하늘 시점에서 만든다
  });
  it('하늘 비교는 하늘 시점의 a 로만 만든다', () => {
    expect(makeComparison('r', when, 'sky', { type: 'target', id: 'moon' }, 'sameSubject', walk(state()), state({ place: { ...busan } }))).toBeNull();
    expect(makeComparison('r', when, 'sky', { type: 'sky' }, 'sameDirection', walk(state()), state({ instantIso: '2026-11-22T12:00:00.000Z' }))).toBeNull();
  });
  it('장비 비교는 걷기 시점이어도 만들 수 있고 맞다(접안경 화면은 걷기에서도 열린다)', () => {
    const r = makeComparison('r', when, 'eyepiece', { type: 'target', id: 'moon' }, null, walk(state()), walk(state({ equipment: scope })))!;
    expect(r).not.toBeNull();
    expect(isValidComparison(r)).toBe(true);
  });
  it('만든 비교는 모두 검사를 통과한다', () => {
    const subjects = [{ type: 'target', id: 'moon' }, { type: 'constellation', iau: 'Ori' }, { type: 'sky' }] as const;
    const bs = [state({ place: { ...busan } }), state({ instantIso: '2026-11-22T12:00:00.000Z' }), walk(state({ place: { ...busan }, view: { azDeg: 5, altDeg: 60, fovDeg: 90, mode: 'sky' } }))];
    let made = 0;
    for (const subject of subjects) {
      for (const aim of ['sameDirection', 'sameSubject'] as const) {
        for (const b of bs) {
          const r = makeComparison('r', when, 'sky', subject, aim, state(), b);
          if (!r) continue;
          made++;
          expect(isValidComparison(r)).toBe(true);
        }
      }
    }
    expect(made).toBeGreaterThan(4);
  });
});

describe('표시 설정의 그림(art)', () => {
  const t0 = '2026-11-21T12:00:00.000Z';
  const t1 = '2026-11-22T12:00:00.000Z';
  const on = { lines: true, names: true, art: true as const };
  const off = { lines: true, names: true };
  it('normalizePair 는 a 의 art 를 b 에 맞춘다(있으면 넣고 없으면 뺀다)', () => {
    const n = normalizePair('sky', 'sameDirection', state({ options: on }), state({ instantIso: t1, options: off }));
    expect(n.b.options).toStrictEqual(on);
    const m = normalizePair('eyepiece', null, state({ options: off }), state({ equipment: scope, options: on }));
    expect(m.b.options).toStrictEqual(off);
    expect('art' in m.b.options).toBe(false);
  });
  const rec = (a: SavedState['options'], b: SavedState['options']) => ({
    kind: 'comparison' as const, id: 'r', savedAt: t0, subject: { type: 'sky' as const }, varies: 'instant' as const, aim: 'sameDirection' as const,
    a: state({ options: a }), b: state({ instantIso: t1, options: b }),
  });
  it('isValidComparison: 둘 다 없거나 둘 다 art: true 이면 받는다', () => {
    expect(isValidComparison(rec(off, off))).toBe(true);
    expect(isValidComparison(rec(on, on))).toBe(true);
  });
  it('isValidComparison: 한쪽에만 art: true 가 있으면 거절한다', () => {
    expect(isValidComparison(rec(on, off))).toBe(false);
    expect(isValidComparison(rec(off, on))).toBe(false);
  });
  it('parseRecord 를 거친 비교도 같다', () => {
    const r = parseRecord(JSON.parse(JSON.stringify(rec(on, on))));
    expect(r).not.toBeNull();
    expect(isValidComparison(r as never)).toBe(true);
    const bad = parseRecord(JSON.parse(JSON.stringify(rec(on, off))));
    expect(isValidComparison(bad as never)).toBe(false);
  });
});
