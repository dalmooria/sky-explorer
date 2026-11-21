// 스탬프: 일지의 기록에서만 계산한다(저장하지 않는다). 화면이 없는 순수 모듈이다.
import { checkReferences, type JournalRecord } from './record';
import { targetById } from '../targets/targets';

export type StampId = 'firstObservation' | 'targets5' | 'targets15' | 'allKinds' | 'firstConstellation' | 'constellations10' | 'comparePlace' | 'compareInstant' | 'compareEquipment' | 'missions6';
export interface Stamp { id: StampId; nameKo: string; earned: boolean; have: number; need: number }

const KIND_COUNT = 7;
const MISSION_COUNT = 6;

/** 기록 → 스탬프 열 개(항상 이 순서). 지금 자료에 없는 것을 가리키는 기록은 세지 않는다. */
export function stampsOf(records: readonly JournalRecord[], missionsDoneCount: number, known: { constellations: ReadonlySet<string> }): Stamp[] {
  const observed = new Set<string>();
  const kinds = new Set<string>();
  const iaus = new Set<string>();
  let observations = 0;
  const varies = { place: 0, instant: 0, equipment: 0 };
  for (const r of records) {
    if (checkReferences(r, known) !== null) continue;
    if (r.kind === 'observation') {
      observations++;
      observed.add(r.targetId);
      const t = targetById(r.targetId);
      if (t) kinds.add(t.kind);
    } else if (r.kind === 'found') {
      iaus.add(r.iau);
    } else {
      varies[r.varies]++;
    }
  }
  const missions = Number.isFinite(missionsDoneCount) ? Math.min(MISSION_COUNT, Math.max(0, Math.floor(missionsDoneCount))) : 0;
  const make = (id: StampId, nameKo: string, have: number, need: number): Stamp => {
    const h = Math.min(need, have);
    return { id, nameKo, earned: h >= need, have: h, need };
  };
  return [
    make('firstObservation', '첫 관측', observations, 1),
    make('targets5', '관측 대상 5개', observed.size, 5),
    make('targets15', '관측 대상 15개', observed.size, 15),
    make('allKinds', '일곱 종류 모두', kinds.size, KIND_COUNT),
    make('firstConstellation', '첫 별자리', iaus.size, 1),
    make('constellations10', '별자리 10개', iaus.size, 10),
    make('comparePlace', '장소 비교', varies.place, 1),
    make('compareInstant', '시간 비교', varies.instant, 1),
    make('compareEquipment', '장비 비교', varies.equipment, 1),
    make('missions6', '미션 여섯 개', missions, MISSION_COUNT),
  ];
}
