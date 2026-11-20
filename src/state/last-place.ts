import { PLACES } from '../data/places';
import type { Place } from '../astro/types';

/** 저장하는 것은 마지막으로 본 도시의 id 하나뿐이다. */
export const LAST_PLACE_KEY = 'sky-explorer:last-place';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): Store | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 저장된 도시. 없거나 모르는 id 거나 저장소를 못 쓰면 서울. */
export function loadLastPlace(storage: Store | null = defaultStorage()): Place {
  try {
    const id = storage?.getItem(LAST_PLACE_KEY);
    return PLACES.find((p) => p.id === id) ?? PLACES[0];
  } catch {
    return PLACES[0];
  }
}

export function saveLastPlace(place: Place, storage: Store | null = defaultStorage()): void {
  try {
    storage?.setItem(LAST_PLACE_KEY, place.id);
  } catch {
    // 저장에 실패해도 앱은 그대로 동작한다.
  }
}
