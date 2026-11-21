import type { Climate, Place } from '../astro/types';
import data from './places.generated.json';

const CLIMATES: readonly string[] = ['temperate', 'tropical', 'arid', 'polar'];

function toPlace(raw: (typeof data.places)[number]): Place {
  if (!CLIMATES.includes(raw.climate)) throw new Error(`Unknown climate "${raw.climate}" for ${raw.id}`);
  return { ...raw, climate: raw.climate as Climate };
}

/** 도시 30곳 (`tools/build-places.mjs`가 만든 생성 파일). 첫 항목은 서울. */
export const PLACES: Place[] = data.places.map(toPlace);

export function placeById(id: string): Place | undefined {
  return PLACES.find((p) => p.id === id);
}
