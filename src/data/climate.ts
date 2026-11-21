import type { Climate, Place } from '../astro/types';

/** 기후대. 장소에 적혀 있으면 그 값, 없으면 위도로 정한다. */
export function climateOf(place: Pick<Place, 'latDeg' | 'climate'>): Climate {
  if (place.climate) return place.climate;
  const lat = Math.abs(place.latDeg);
  if (lat >= 60) return 'polar';
  if (lat < 23.5) return 'tropical';
  return 'temperate';
}
