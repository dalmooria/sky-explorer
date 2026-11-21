// 지금의 조건과 시선을 기록에 넣을 모양(SavedState)으로 만든다. 화면이 없는 순수 모듈이다.
// 기록의 id 와 savedAt 은 이 파일의 공장(createRecordFactory)에서만 만든다.
import { makeComparison, type PairKind } from '../compare/compare';
import type { Zoom } from '../observe/frame';
import type { Conditions } from '../state/conditions';
import type { View } from '../sky/orientation';
import type { SkyOptions } from '../sky/sky-options';
import type { ObserveSnapshot } from '../ui/observe-screen';
import type { ViewMode } from '../world/camera-rig';
import { MY_LOCATION_ID, roundCoord } from '../location/my-location';
import { canonicalTimeZone } from '../location/same-place';
import {
  DATA_VERSION, newRecordId,
  type Aim, type ComparisonRecord, type FoundRecord, type ObservationRecord, type SavedPlace, type SavedState, type Subject,
} from './record';

const wrap360 = (deg: number): number => (((deg % 360) + 360) % 360) + 0;
const clamp = (x: number, lo: number, hi: number): number => (Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : lo);
/** 범위 안의 값은 그대로(접으면 부동소수 꼬리가 남는다). 밖이면 0~360 으로 접는다. */
const az = (deg: number): number => {
  if (!Number.isFinite(deg)) return 0;
  if (deg >= 0 && deg < 360) return deg + 0;
  const w = wrap360(deg);
  return w >= 360 ? 0 : w;
};

/** 순간은 그대로(밀리초까지). 장소는 저장하는 여섯 필드만(기후대 같은 것은 버린다). 시간대는 parseRecord 와 같은 표준 이름으로. */
export function captureState(input: { conditions: Conditions; view: View; mode: ViewMode; zoom: Zoom; options: SkyOptions }): SavedState {
  const { conditions: c, view, mode, zoom, options } = input;
  const mine = c.place.id === MY_LOCATION_ID;
  const place: SavedPlace = {
    id: c.place.id, nameKo: c.place.nameKo,
    // 내 위치는 0.1° 로 반올림하고 고도는 저장하지 않는다(가져오기 검사와 같은 규칙).
    latDeg: mine ? roundCoord(c.place.latDeg) : c.place.latDeg, lonDeg: mine ? roundCoord(c.place.lonDeg) : c.place.lonDeg,
    elevationM: mine ? 0 : c.place.elevationM, timeZone: canonicalTimeZone(c.place.timeZone) ?? c.place.timeZone,
  };
  return {
    place,
    instantIso: c.instant.toISOString(),
    equipment: structuredClone(c.equipment),
    targetId: c.targetId,
    view: { azDeg: az(view.azDeg), altDeg: clamp(view.altDeg, -90, 90), fovDeg: clamp(view.fovDeg, 10, 120), mode },
    zoom,
    options: { lines: options.lines, names: options.names },
    data: { ...DATA_VERSION },
  };
}

const REDRAWS = 20;
/** 붙이는 수의 끝(여기까지 모두 있으면 마지막 것을 쓰고, 도감이 'duplicate' 로 알린다). */
const SUFFIX_MAX = 10_000;

export interface RecordFactory {
  observation(s: ObserveSnapshot): ObservationRecord;
  found(iau: string): FoundRecord;
  comparison(kind: PairKind, subject: Subject, aim: Aim | null, a: SavedState, b: SavedState): ComparisonRecord | null;
}

/** 앱이 하나 만들어 쓴다. id 와 savedAt 은 여기서만 만든다. */
export function createRecordFactory(deps: {
  now(): Date;
  random(): number;
  /** 이미 있는 id 인가(있으면 새 id 를 다시 뽑는다: 같은 id 의 기록은 도감이 받지 않는다, 'duplicate'). */
  taken?(id: string): boolean;
  current(): { conditions: Conditions; view: View; mode: ViewMode; options: SkyOptions };
}): RecordFactory {
  /** 한 기록의 id 와 savedAt 은 같은 한 번의 now() 에서 나온다.
   *  있는 id 이면 REDRAWS 번까지 다시 뽑고, 그래도 있으면 '-2', '-3' … 을 붙인다(parseRecord 의 id 형식 [0-9A-Za-z_-]{1,64} 안). */
  const stamp = (): { id: string; savedAt: string } => {
    const now = deps.now();
    const taken = deps.taken ?? (() => false);
    let id = newRecordId(now, deps.random);
    for (let i = 0; i < REDRAWS && taken(id); i++) id = newRecordId(now, deps.random);
    if (taken(id)) {
      const base = id;
      for (let n = 2; n < SUFFIX_MAX && taken(id); n++) id = `${base}-${n}`;
    }
    return { id, savedAt: now.toISOString() };
  };
  return {
    observation(s) {
      const cur = deps.current();
      const targetId = s.conditions.targetId;
      if (targetId === null) throw new Error('observation record needs a target');
      const state = captureState({ conditions: s.conditions, view: cur.view, mode: cur.mode, zoom: s.zoom, options: cur.options });
      return { kind: 'observation', ...stamp(), targetId, state };
    },
    found(iau) {
      const cur = deps.current();
      const state = captureState({ conditions: cur.conditions, view: cur.view, mode: cur.mode, zoom: 1, options: cur.options });
      return { kind: 'found', ...stamp(), iau, state };
    },
    comparison(kind, subject, aim, a, b) {
      const { id, savedAt } = stamp();
      return makeComparison(id, savedAt, kind, subject, aim, a, b);
    },
  };
}
