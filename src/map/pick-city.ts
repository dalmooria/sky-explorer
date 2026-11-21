import type { Place } from '../astro/types';
import { toMap, type MapRect } from './projection';

/** 이 거리(px) 안의 도시만 후보가 된다. */
export const PICK_RADIUS_PX = 22;
/** 가장 가까운 도시보다 이 거리(px) 이내로 더 먼 도시도 함께 돌려준다. */
export const PICK_TIE_PX = 8;

/** 누른 자리에서 가까운 도시들. 가까운 순서, 거리가 같으면 places의 순서. 없으면 빈 배열. */
export function pickCity(
  rect: MapRect,
  places: readonly Place[],
  x: number,
  y: number,
): Place[] {
  const found = places
    .map((place, index) => {
      const p = toMap(rect, place.latDeg, place.lonDeg);
      return { place, index, dist: Math.hypot(p.x - x, p.y - y) };
    })
    .filter((c) => c.dist <= PICK_RADIUS_PX)
    .sort((a, b) => a.dist - b.dist || a.index - b.index);
  if (found.length === 0) return [];
  const limit = found[0].dist + PICK_TIE_PX;
  return found.filter((c) => c.dist <= limit).map((c) => c.place);
}
