// 한 조건 비교의 규칙. 화면이 없는 순수 모듈이다. 미리보기·저장·가져오기 검사·미션이 모두 이 규칙을 쓴다.
// 비대칭(일부러): 하늘 비교(sky)는 b 의 장비·대상을 a 의 것으로 조용히 맞춘다(비교 중에 기구를 바꿔도 저장은 막지 않고,
// 하늘 비교는 기구를 쓰지 않는다). 접안 비교(eyepiece)는 a 와 b 의 장소·순간·대상이 다르면 만들기를 거절한다
// (두 기록을 나란히 놓는 호출자가 아무도 본 적 없는 b 를 저장하지 못하게). 시선·확대·표시 설정은 어느 쪽이든 맞춘다.
import { sameLocation } from '../location/same-place';
import { sameEquipment } from '../optics/equipment';
import type { Aim, ComparisonRecord, SavedState, Subject, Varies } from '../journal/record';

export interface Diff { place: boolean; instant: boolean; equipment: boolean; target: boolean }

/** 장소는 위도·경도·시간대가 같으면 같다(id 와 이름은 보지 않는다, sameLocation: 시간대는 표준 이름으로). 순간은 밀리초 값이 같으면 같다. */
export function diffStates(a: SavedState, b: SavedState): Diff {
  return {
    place: !sameLocation(a.place, b.place),
    instant: new Date(a.instantIso).getTime() !== new Date(b.instantIso).getTime(),
    equipment: !sameEquipment(a.equipment, b.equipment),
    target: a.targetId !== b.targetId,
  };
}

export type PairKind = 'sky' | 'eyepiece';

const copy = (s: SavedState): SavedState => structuredClone(s);

/** b 를 비교에 맞게 만든다. 검사기가 아니다(맞춰 주기만 하고 거절하지 않는다). 새 쌍을 돌려주고 입력은 바꾸지 않는다. 자료 version 은 각자 그대로.
 *  sky: b 의 장비·대상·시야각·시점(view.mode)·확대·표시 설정을 a 의 것으로. sameDirection 이면 b 의 방위·고도도 a 의 것으로.
 *  eyepiece: b 의 장소·순간·대상·시선·확대·표시 설정을 a 의 것으로(장비만 다를 수 있다). */
export function normalizePair(kind: PairKind, aim: Aim | null, a: SavedState, b: SavedState): { a: SavedState; b: SavedState } {
  const na = copy(a);
  const nb = copy(b);
  nb.zoom = na.zoom;
  nb.options = { ...na.options };
  nb.targetId = na.targetId;
  if (kind === 'eyepiece') {
    nb.place = { ...na.place };
    nb.instantIso = na.instantIso;
    nb.view = { ...na.view };
    return { a: na, b: nb };
  }
  nb.equipment = structuredClone(na.equipment);
  nb.view = aim === 'sameDirection'
    ? { ...na.view }
    : { azDeg: nb.view.azDeg, altDeg: nb.view.altDeg, fovDeg: na.view.fovDeg, mode: na.view.mode };
  return { a: na, b: nb };
}

/** 맞춘 쌍에서 정확히 하나만 다르면 그것. sky 는 place 나 instant, eyepiece 는 equipment. 아니면 null.
 *  안에서 먼저 맞추므로 맞추지 않은 입력도 맞춘 입력과 같은 답을 준다. */
export function variesOf(kind: PairKind, a: SavedState, b: SavedState): Varies | null {
  const n = normalizePair(kind, null, a, b);
  const d = diffStates(n.a, n.b);
  if (kind === 'eyepiece') return d.equipment ? 'equipment' : null;
  if (d.place && !d.instant) return 'place';
  if (d.instant && !d.place) return 'instant';
  return null;
}

/** 구조 규칙(맞춘 쌍에 대해 만들기와 검사가 함께 쓴다).
 *  eyepiece: 대상은 {type:'target'} 이고 id 가 a.targetId 와 b.targetId 와 같으며 aim 은 null.
 *  sky: aim 필수. sameDirection 은 대상이 {type:'sky'} 일 때만, sameSubject 는 {type:'sky'} 가 아닌 대상만.
 *  sky 에서는 고른 대상(targetId)과 비교 대상(subject)이 서로 독립이라 id 를 맞대지 않는다.
 *  sky 는 늘 하늘 시점에서 만든다(하늘 비교 화면은 시점을 'sky' 로 담는다): a 와 b 모두 view.mode 'sky'.
 *  eyepiece 는 시점을 묻지 않는다(접안경 화면은 걷기에서도 열린다. b 는 a 의 시선을 받는다). */
function structureOk(kind: PairKind, subject: Subject, aim: Aim | null, a: SavedState, b: SavedState): boolean {
  if (kind === 'eyepiece') {
    return aim === null && subject.type === 'target' && a.targetId !== null && subject.id === a.targetId && b.targetId === a.targetId;
  }
  if (a.view.mode !== 'sky' || b.view.mode !== 'sky') return false;
  if (aim === 'sameDirection') return subject.type === 'sky';
  if (aim === 'sameSubject') return subject.type !== 'sky';
  return false;
}

export function makeComparison(id: string, savedAt: string, kind: PairKind, subject: Subject, aim: Aim | null, a: SavedState, b: SavedState): ComparisonRecord | null {
  if (kind === 'eyepiece') {
    const d = diffStates(a, b);
    if (d.place || d.instant || d.target) return null;
  }
  const n = normalizePair(kind, aim, a, b);
  if (!structureOk(kind, subject, aim, n.a, n.b)) return null;
  const varies = variesOf(kind, n.a, n.b);
  if (varies === null) return null;
  if (varies === 'instant') n.b.place = { ...n.a.place };
  return { kind: 'comparison', id, savedAt, subject, varies, aim, a: n.a, b: n.b };
}

function deepEqual(x: unknown, y: unknown): boolean {
  if (x === y) return true;
  if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null) return false;
  const kx = Object.keys(x);
  const ky = Object.keys(y);
  if (kx.length !== ky.length) return false;
  return kx.every((k) => Object.prototype.hasOwnProperty.call(y, k)
    && deepEqual((x as Record<string, unknown>)[k], (y as Record<string, unknown>)[k]));
}

/** 가져온 비교 기록의 뜻 검사: 맞춘 쌍과 같고 varies 가 실제와 같다. */
export function isValidComparison(r: ComparisonRecord): boolean {
  const kind: PairKind = r.varies === 'equipment' ? 'eyepiece' : 'sky';
  const n = normalizePair(kind, r.aim, r.a, r.b);
  if (!deepEqual(n.a, r.a) || !deepEqual(n.b, r.b)) return false;
  if (variesOf(kind, n.a, n.b) !== r.varies) return false;
  if (r.varies === 'instant' && !deepEqual(r.a.place, r.b.place)) return false;
  return structureOk(kind, r.subject, r.aim, r.a, r.b);
}
