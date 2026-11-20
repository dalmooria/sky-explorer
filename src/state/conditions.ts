import type { Place } from '../astro/types';
import { PLACES } from '../data/places';
import { clampInstant, instantToLocal, localToInstant } from '../time/zoned';

/** 1단계는 장소와 순간만. 장비와 대상은 3단계에서 더한다. */
export interface Conditions {
  place: Place;
  instant: Date;
}

export interface ConditionStore {
  get(): Conditions;
  /** 순간은 유지한다. 새 장소의 현지 달력 범위를 벗어나면 clampInstant. */
  setPlace(place: Place): void;
  /** 현재 장소의 시간대로 clampInstant 를 거친다. */
  setInstant(instant: Date): void;
  subscribe(listener: (c: Conditions) => void): () => void;
}

/** 서울(또는 주어진 곳), 오늘 현지 21:00. */
export function initialConditions(now: Date, place: Place = PLACES[0]): Conditions {
  const today = instantToLocal(place.timeZone, now);
  return { place, instant: localToInstant(place.timeZone, { ...today, hour: 21, minute: 0 }) };
}

export function createConditionStore(initial: Conditions): ConditionStore {
  let current: Conditions = {
    place: initial.place,
    instant: clampInstant(initial.place.timeZone, initial.instant),
  };
  const listeners = new Set<(c: Conditions) => void>();
  const set = (next: Conditions) => {
    if (next.place === current.place && next.instant.getTime() === current.instant.getTime()) return;
    current = next;
    for (const l of [...listeners]) l(current);
  };
  return {
    get: () => current,
    setPlace: (place) => set({ place, instant: clampInstant(place.timeZone, current.instant) }),
    setInstant: (instant) => set({ place: current.place, instant: clampInstant(current.place.timeZone, instant) }),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
