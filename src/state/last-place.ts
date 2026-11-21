import { PLACES, placeById } from '../data/places';
import type { Place } from '../astro/types';
import { MY_LOCATION_ID, isValidTimeZone, myPlace, roundCoord } from '../location/my-location';

/**
 * 마지막 장소. 버전 있는 JSON 한 줄이다(P9).
 *   {"v":2,"kind":"city","id":"sydney"}
 *   {"v":2,"kind":"mine","latDeg":37.6,"lonDeg":127,"timeZone":"Asia/Seoul"}
 * 내 위치는 0.1° 로 반올림한 좌표와 시간대만 기기에 남긴다. 1단계의 도시 id 글도 읽는다.
 */
export const LAST_PLACE_KEY = 'sky-explorer:last-place';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): Store | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 0.1 의 배수(부동소수 오차까지만 허용)이고 범위 안인가. */
function isTenth(x: unknown, limit: number): x is number {
  return typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= limit && Math.abs(x * 10 - Math.round(x * 10)) < 1e-6;
}

function parse(raw: string): Place | undefined {
  if (!raw.startsWith('{')) return placeById(raw); // 1단계 형식
  const o: unknown = JSON.parse(raw);
  if (typeof o !== 'object' || o === null) return undefined;
  const r = o as Record<string, unknown>;
  if (r.v !== 2) return undefined;
  if (r.kind === 'city') return typeof r.id === 'string' ? placeById(r.id) : undefined;
  if (r.kind === 'mine') {
    if (!isTenth(r.latDeg, 90) || !isTenth(r.lonDeg, 180)) return undefined;
    if (typeof r.timeZone !== 'string' || !isValidTimeZone(r.timeZone)) return undefined;
    return myPlace(r.latDeg, r.lonDeg, r.timeZone);
  }
  return undefined;
}

/** 저장된 장소. 없거나 깨졌거나 저장소를 못 쓰면 서울. */
export function loadLastPlace(storage: Store | null = defaultStorage()): Place {
  try {
    const raw = storage?.getItem(LAST_PLACE_KEY);
    return (raw ? parse(raw) : undefined) ?? PLACES[0];
  } catch {
    return PLACES[0];
  }
}

export function saveLastPlace(place: Place, storage: Store | null = defaultStorage()): void {
  try {
    const value =
      place.id === MY_LOCATION_ID
        ? { v: 2, kind: 'mine', latDeg: roundCoord(place.latDeg), lonDeg: roundCoord(place.lonDeg), timeZone: place.timeZone }
        : { v: 2, kind: 'city', id: place.id };
    storage?.setItem(LAST_PLACE_KEY, JSON.stringify(value));
  } catch {
    // 저장에 실패해도 앱은 그대로 동작한다.
  }
}
