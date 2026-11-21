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

/** 선분을 이 간격(px) 이하로 나눈 점들로 "선의 모든 점이 자기 별 가까이인가"를 잰다. */
const COMPACT_STEP_PX = 2;

/**
 * 그 별자리의 (화면 안의) 선의 모든 점이 자기 선의 이름 있는 별 가운데 하나에서 TAP_TIE_PX 안인가.
 * 그러면 "선의 별을 누르면 별만"으로는 이 별자리를 선으로 누를 길이 없다(짧은 선: 작은개자리, 돌고래자리 따위).
 * screen 이 있으면 그 안의 점만 본다. 화면 안의 점이 하나도 없거나 자기 별이 없으면 false.
 */
function lineHugsOwnStars(segments: readonly [Pt, Pt][], own: readonly Pt[], screen?: { width: number; height: number }): boolean {
  if (own.length === 0) return false;
  const inside = (p: Pt) => !screen || (p.x >= 0 && p.x <= screen.width && p.y >= 0 && p.y <= screen.height);
  let any = false;
  for (const [a, b] of segments) {
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / COMPACT_STEP_PX));
    for (let i = 0; i <= n; i++) {
      const p = { x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n };
      if (!inside(p)) continue;
      any = true;
      let near = Infinity;
      for (const s of own) near = Math.min(near, Math.hypot(s.x - p.x, s.y - p.y));
      if (near > TAP_TIE_PX) return false;
    }
  }
  return any;
}

/**
 * 누른 자리 가까이의 후보. 이름 있는 별(지평선 위, 22px 안)이 먼저, 별자리 선(선분까지의 거리 22px 안)이 다음이다.
 * 가장 가까운 후보보다 8px 안쪽으로만 더 먼 것도 함께 돌려준다. 최대 4개.
 * 가장 가까운 별에서 8px 안을 눌렀고 그 별이 선에 든 별자리(lineOf)가 있으면, 그 별자리는 후보로 올리지 않는다:
 * 별을 눌렀으면 별이다(별의 시트가 그 별자리를 알려 준다). 8~22px 떨어진 자리에서는 별자리도 후보다.
 * 다만 그 별자리의 화면 안의 선이 모두 자기 이름 있는 선의 별에서 8px 안이면(짧은 선) 이 규칙을 쓰지 않는다: 별 다음 후보로 별자리도 돌려준다.
 * project 는 화면 밖의 점도 돌려주는 투영(카메라 뒤면 null)이다. screen 은 화면의 크기(CSS px)로, 위의 "화면 안"을 정한다(없으면 모든 점).
 */
export function pickSky(
  tap: Pt,
  project: (h: Horizontal) => Pt | null,
  sky: { namedStars: { id: number; h: Horizontal; lineOf?: string }[]; constellations: readonly ConstellationSky[] },
  screen?: { width: number; height: number },
): SkyHit[] {
  const stars: { hit: SkyHit; d: number; lineOf?: string }[] = [];
  /** 지평선 위에 있고 투영된 이름 있는 별의 자리와 그 별이 든 선의 별자리. */
  const starPoints: { p: Pt; lineOf?: string }[] = [];
  for (const s of sky.namedStars) {
    if (s.h.altDeg < 0) continue;
    const p = project(s.h);
    if (!p) continue;
    starPoints.push({ p, lineOf: s.lineOf });
    const d = Math.hypot(p.x - tap.x, p.y - tap.y);
    if (d <= TAP_RADIUS_PX) stars.push({ hit: { type: 'star', id: s.id }, d, lineOf: s.lineOf });
  }
  const lines: { hit: SkyHit; d: number }[] = [];
  const projected = new Map<string, [Pt, Pt][]>();
  for (const c of sky.constellations) {
    let best = Infinity;
    const segs: [Pt, Pt][] = [];
    for (const [a, b] of c.segments) {
      const clipped = clipSegment(a, b);
      if (!clipped) continue;
      const pa = project(clipped[0]);
      const pb = project(clipped[1]);
      if (!pa || !pb) continue;
      segs.push([pa, pb]);
      best = Math.min(best, distanceToSegment(tap, pa, pb));
    }
    projected.set(c.iau, segs);
    if (best <= TAP_RADIUS_PX) lines.push({ hit: { type: 'constellation', iau: c.iau }, d: best });
  }
  stars.sort((x, y) => x.d - y.d);
  lines.sort((x, y) => x.d - y.d);
  const best = stars.length > 0 ? stars[0].d : lines.length > 0 ? lines[0].d : null;
  if (best === null) return [];
  const limit = best + TAP_TIE_PX;
  const out: SkyHit[] = [];
  if (stars.length > 0) out.push(stars[0].hit);
  let own = stars.length > 0 && stars[0].d <= TAP_TIE_PX ? stars[0].lineOf : undefined;
  if (own !== undefined) {
    const iau = own;
    const ownStars = starPoints.filter((s) => s.lineOf === iau).map((s) => s.p);
    if (lineHugsOwnStars(projected.get(iau) ?? [], ownStars, screen)) own = undefined; // 짧은 선: 별자리도 후보로
  }
  for (const c of [...stars.slice(stars.length > 0 ? 1 : 0), ...lines]) {
    if (c.d > limit) continue;
    if (c.hit.type === 'constellation' && c.hit.iau === own) continue;
    out.push(c.hit);
  }
  return out.slice(0, MAX_SKY_HITS);
}
