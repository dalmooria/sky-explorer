// 다시 보기: 기록을 지금 앱에 다시 넣을 계획을 세운다. 화면이 없는 순수 모듈이다.
// 저장 당시의 판정(해 가까이, 지평선 아래)은 믿지 않는다: 조건을 넣은 뒤 화면이 지금의 규칙으로 다시 판단한다.
import type { Place } from '../astro/types';
import { placeById } from '../data/places';
import { sameEquipment } from '../optics/equipment';
import { checkReferences, DATA_VERSION, type Aim, type JournalRecord, type RefProblem, type SavedPlace, type SavedState, type Subject } from './record';

export type ReplayPlan =
  | { ok: true; stale: boolean; open: 'observe'; apply: SavedState }
  | { ok: true; stale: boolean; open: 'sky'; apply: SavedState }
  | { ok: true; stale: boolean; open: 'eyepieceCompare'; a: SavedState; b: SavedState; targetId: string }
  | { ok: true; stale: boolean; open: 'skyCompare'; frozen: SavedState; apply: SavedState; aim: Aim; subject: Subject }
  | { ok: false; reason: RefProblem };

export type Condition = 'place' | 'instant' | 'equipment';

/** 다시 볼 수 없을 때의 문장. */
export const REPLAY_FAIL_TEXT: Record<RefProblem, string> = {
  unknownTarget: '이 기록의 대상은 지금 자료에 없어서 다시 볼 수 없어.',
  unknownConstellation: '이 기록의 별자리는 지금 자료에 없어서 다시 볼 수 없어.',
  unknownEquipment: '이 기록의 장비는 지금 자료에 없어서 다시 볼 수 없어.',
};
/** 자료 version 이 지금과 다른 기록(D24). */
export const STALE_TEXT = '이 기록은 예전 자료로 남긴 거야. 지금 모습과 조금 다를 수 있어.';

const CONDITION_LABEL: Record<Condition, string> = { place: '장소', instant: '시간', equipment: '장비' };

const samePlace = (a: SavedPlace | Place, b: SavedPlace): boolean =>
  a.id === b.id && a.nameKo === b.nameKo && a.latDeg === b.latDeg && a.lonDeg === b.lonDeg && a.elevationM === b.elevationM && a.timeZone === b.timeZone;

/**
 * 기록의 장소를 조건·계산의 장소로(SavedPlace → Place 의 단 하나의 길).
 * 도시 목록에 저장한 여섯 필드가 모두 같은 곳이 있으면 그 객체(기후대 포함), 아니면 기록의 여섯 필드 그대로(기후대는 위도로 정해진다, climateOf).
 * 그래서 돌려준 Place 의 여섯 필드는 늘 기록의 것과 같다.
 */
export function placeOf(saved: SavedPlace): Place {
  const city = placeById(saved.id);
  if (city && samePlace(city, saved)) return city;
  return { id: saved.id, nameKo: saved.nameKo, latDeg: saved.latDeg, lonDeg: saved.lonDeg, elevationM: saved.elevationM, timeZone: saved.timeZone };
}

/** 두 기록에서 다른 조건, 이 순서로: 장소(저장한 여섯 필드의 값), 순간(밀리초), 장비(값).
 *  "나란히"의 메모는 두 칸의 글(이름 포함)과 어긋나지 않아야 하므로 장소는 이름까지 본다(비교 규칙 diffStates 는 자리만 본다). */
export function differingConditions(a: SavedState, b: SavedState): Condition[] {
  const out: Condition[] = [];
  if (!samePlace(a.place, b.place)) out.push('place');
  if (new Date(a.instantIso).getTime() !== new Date(b.instantIso).getTime()) out.push('instant');
  if (!sameEquipment(a.equipment, b.equipment)) out.push('equipment');
  return out;
}

/** "이전 기록과 나란히"의 메모: 두 기록에서 무엇이 다른가(두 상태에서 계산한다). */
export function recordsNote(differ: readonly Condition[]): string {
  if (differ.length === 0) return '두 기록은 조건이 같아.';
  if (differ.length === 1) return `두 기록은 ${CONDITION_LABEL[differ[0]]}만 달라.`;
  return `두 기록은 여러 가지가 달라: ${differ.map((c) => CONDITION_LABEL[c]).join(', ')}.`;
}

/** 자료 version 이 지금과 다른 상태인가(D24). */
export const isStale = (s: SavedState): boolean =>
  s.data.stars !== DATA_VERSION.stars || s.data.constellations !== DATA_VERSION.constellations ||
  s.data.targets !== DATA_VERSION.targets || s.data.app !== DATA_VERSION.app;

/** 기록을 다시 볼 계획. 지금 자료에 없는 것이 있으면 ok: false. 입력은 바꾸지 않고 사본을 돌려준다. */
export function planReplay(record: JournalRecord, known: { constellations: ReadonlySet<string> }): ReplayPlan {
  const reason = checkReferences(record, known);
  if (reason !== null) return { ok: false, reason };
  const copy = (s: SavedState): SavedState => structuredClone(s);
  if (record.kind === 'observation') return { ok: true, stale: isStale(record.state), open: 'observe', apply: copy(record.state) };
  if (record.kind === 'found') {
    const apply = copy(record.state);
    // 별자리는 하늘 시점으로 본다. 걷기에서 −10° 아래를 보던 기록은 하늘 시점의 한계(−10°)로 잘려 열린다(받아들인 차이).
    apply.view.mode = 'sky';
    return { ok: true, stale: isStale(record.state), open: 'sky', apply };
  }
  const stale = isStale(record.a) || isStale(record.b);
  if (record.varies === 'equipment') {
    // 장비 비교의 주제는 늘 대상이다(parseRecord·makeComparison 의 규칙)
    const targetId = record.subject.type === 'target' ? record.subject.id : (record.a.targetId ?? '');
    return { ok: true, stale, open: 'eyepieceCompare', a: copy(record.a), b: copy(record.b), targetId };
  }
  return {
    ok: true, stale, open: 'skyCompare', frozen: copy(record.a), apply: copy(record.b),
    aim: record.aim as Aim, // 장소·순간 비교는 늘 aim 이 있다(parseRecord·makeComparison 의 규칙)
    subject: structuredClone(record.subject),
  };
}
