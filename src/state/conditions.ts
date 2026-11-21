import type { Place } from '../astro/types';
import { PLACES } from '../data/places';
import { NAKED_EYE, isValidEquipment, sameEquipment, type Equipment } from '../optics/equipment';
import { targetById } from '../targets/targets';
import { normalizeEquipment } from './equipment-store';
import { clampInstant, instantToLocal, localToInstant } from '../time/zoned';

/** 설계 6절의 네 조건: 장소, 순간, 장비, 대상. */
export interface Conditions {
  place: Place;
  instant: Date;
  equipment: Equipment;
  targetId: string | null;
}

/** 어느 조건이 바뀌었는가. */
export type Changed = { place: boolean; instant: boolean; equipment: boolean; target: boolean };

export interface ConditionStore {
  get(): Conditions;
  /** 순간은 유지한다. 새 장소의 현지 달력 범위를 벗어나면 clampInstant. */
  setPlace(place: Place): void;
  /** 현재 장소의 시간대로 clampInstant 를 거친다. */
  setInstant(instant: Date): void;
  /** 유효하지 않으면 무시한다. */
  setEquipment(equipment: Equipment): void;
  /** 모르는 id 와 'sun' 은 무시한다(해는 관측 대상이 될 수 없다). */
  setTarget(targetId: string | null): void;
  /** 검사와 자르기를 모두 한 뒤 구독자를 한 번만 부른다. 순간은 새 장소의 시간대로 자른다. 모르는 대상 id 나 잘못된 장비는 그 필드만 그대로 둔다. */
  setAll(next: Partial<Pick<Conditions, 'place' | 'instant' | 'equipment' | 'targetId'>>): void;
  subscribe(listener: (c: Conditions, changed: Changed) => void): () => void;
}

/** 서울(또는 주어진 곳), 오늘 현지 21:00. */
export function initialConditions(now: Date, place: Place = PLACES[0]): { place: Place; instant: Date } {
  const today = instantToLocal(place.timeZone, now);
  return { place, instant: localToInstant(place.timeZone, { ...today, hour: 21, minute: 0 }) };
}

/** 해는 목록에도 없지만, 해를 대상으로 삼는 길이 없다는 것을 코드에서 분명히 한다. */
const validTarget = (id: string | null): id is string | null => id === null || (id !== 'sun' && targetById(id) !== undefined);

/** equipment 와 targetId 는 생략할 수 있다(맨눈, 대상 없음). */
export function createConditionStore(initial: {
  place: Place;
  instant: Date;
  equipment?: Equipment;
  targetId?: string | null;
}): ConditionStore {
  let current: Conditions = {
    place: initial.place,
    instant: clampInstant(initial.place.timeZone, initial.instant),
    equipment: isValidEquipment(initial.equipment) ? normalizeEquipment(initial.equipment) : NAKED_EYE,
    targetId: validTarget(initial.targetId ?? null) ? (initial.targetId ?? null) : null,
  };
  const listeners = new Set<(c: Conditions, changed: Changed) => void>();
  const set = (next: Conditions) => {
    const changed: Changed = {
      place: next.place !== current.place,
      instant: next.instant.getTime() !== current.instant.getTime(),
      equipment: !sameEquipment(next.equipment, current.equipment),
      target: next.targetId !== current.targetId,
    };
    if (!changed.place && !changed.instant && !changed.equipment && !changed.target) return;
    current = next;
    for (const l of [...listeners]) if (listeners.has(l)) l(current, changed); // 이번 알림 중 먼저 빠진 듣는 함수는 부르지 않는다
  };
  return {
    get: () => current,
    setPlace: (place) => set({ ...current, place, instant: clampInstant(place.timeZone, current.instant) }),
    setInstant: (instant) => set({ ...current, instant: clampInstant(current.place.timeZone, instant) }),
    setEquipment(equipment) {
      if (isValidEquipment(equipment)) set({ ...current, equipment: normalizeEquipment(equipment) });
    },
    setTarget(targetId) {
      if (validTarget(targetId)) set({ ...current, targetId });
    },
    setAll(next) {
      const place = next.place ?? current.place;
      const instant = clampInstant(place.timeZone, next.instant ?? current.instant);
      const equipment = next.equipment !== undefined && isValidEquipment(next.equipment) ? normalizeEquipment(next.equipment) : current.equipment;
      const targetId = next.targetId !== undefined && validTarget(next.targetId) ? next.targetId : current.targetId;
      set({ place, instant, equipment, targetId });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
