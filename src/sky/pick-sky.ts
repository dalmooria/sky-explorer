// 하늘에서 누른 자리에서 이름 있는 별과 별자리의 선을 찾는다. 화면이 없는 순수 모듈이다.
import type { Horizontal } from '../astro/types';
import type { ConstellationSky } from './constellation-geometry';
import { TAP_RADIUS_PX, TAP_TIE_PX } from './pick-target';

export type SkyHit = { type: 'star'; id: number } | { type: 'constellation'; iau: string };

type Pt = { x: number; y: number };

/** 한 번에 돌려주는 후보의 최대 개수. */
export const MAX_SKY_HITS = 4;

function distanceToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** 고도 0° 에서 자른 선분의 끝. 방위는 짧은 쪽으로 돌려 (방위, 고도) 에서 직선으로 보간한다. */
function crossingAtHorizon(above: Horizontal, below: Horizontal): Horizontal {
  const t = above.altDeg / (above.altDeg - below.altDeg);
  const delta = ((((below.azDeg - above.azDeg) % 360) + 540) % 360) - 180;
  return { azDeg: (((above.azDeg + t * delta) % 360) + 360) % 360, altDeg: 0 };
}

/** 지평선 위의 부분만 남긴 두 끝. 모두 아래면 null. */
function clipSegment(a: Horizontal, b: Horizontal): [Horizontal, Horizontal] | null {
  if (a.altDeg < 0 && b.altDeg < 0) return null;
  if (a.altDeg < 0) return [crossingAtHorizon(b, a), b];
  if (b.altDeg < 0) return [a, crossingAtHorizon(a, b)];
  return [a, b];
}

/**
 * 누른 자리 가까이의 후보. 이름 있는 별(지평선 위, 22px 안)이 먼저, 별자리 선(선분까지의 거리 22px 안)이 다음이다.
 * 가장 가까운 후보보다 8px 안쪽으로만 더 먼 것도 함께 돌려준다. 최대 4개.
 * 가장 가까운 별에서 8px 안을 눌렀고 그 별이 선에 든 별자리(lineOf)가 있으면, 그 별자리는 후보로 올리지 않는다:
 * 별을 눌렀으면 별이다(별의 시트가 그 별자리를 알려 준다). 8~22px 떨어진 자리에서는 별자리도 후보다.
 * project 는 화면 밖의 점도 돌려주는 투영(카메라 뒤면 null)이다.
 */
export function pickSky(
  tap: Pt,
  project: (h: Horizontal) => Pt | null,
  sky: { namedStars: { id: number; h: Horizontal; lineOf?: string }[]; constellations: readonly ConstellationSky[] },
): SkyHit[] {
  const stars: { hit: SkyHit; d: number; lineOf?: string }[] = [];
  for (const s of sky.namedStars) {
    if (s.h.altDeg < 0) continue;
    const p = project(s.h);
    if (!p) continue;
    const d = Math.hypot(p.x - tap.x, p.y - tap.y);
    if (d <= TAP_RADIUS_PX) stars.push({ hit: { type: 'star', id: s.id }, d, lineOf: s.lineOf });
  }
  const lines: { hit: SkyHit; d: number }[] = [];
  for (const c of sky.constellations) {
    let best = Infinity;
    for (const [a, b] of c.segments) {
      const clipped = clipSegment(a, b);
      if (!clipped) continue;
      const pa = project(clipped[0]);
      const pb = project(clipped[1]);
      if (!pa || !pb) continue;
      best = Math.min(best, distanceToSegment(tap, pa, pb));
    }
    if (best <= TAP_RADIUS_PX) lines.push({ hit: { type: 'constellation', iau: c.iau }, d: best });
  }
  stars.sort((x, y) => x.d - y.d);
  lines.sort((x, y) => x.d - y.d);
  const best = stars.length > 0 ? stars[0].d : lines.length > 0 ? lines[0].d : null;
  if (best === null) return [];
  const limit = best + TAP_TIE_PX;
  const out: SkyHit[] = [];
  if (stars.length > 0) out.push(stars[0].hit);
  const own = stars.length > 0 && stars[0].d <= TAP_TIE_PX ? stars[0].lineOf : undefined;
  for (const c of [...stars.slice(stars.length > 0 ? 1 : 0), ...lines]) {
    if (c.d > limit) continue;
    if (c.hit.type === 'constellation' && c.hit.iau === own) continue;
    out.push(c.hit);
  }
  return out.slice(0, MAX_SKY_HITS);
}
