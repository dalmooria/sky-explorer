/** R8: 누른 자리에서 이 안(CSS 픽셀)에 있는 대상이 후보다. */
export const TAP_RADIUS_PX = 22;
/** 가장 가까운 후보보다 이만큼까지 더 먼 것도 함께 돌려준다(겹쳐 있어 골라 주어야 할 때). */
export const TAP_TIE_PX = 8;

export interface Pickable {
  /** 대상의 id 또는 'sun'. */
  id: string;
  x: number;
  y: number;
}

/** 누른 자리(x, y)에서 가까운 순으로 후보의 id 를 돌려준다. 후보가 없으면 빈 배열. */
export function pickTargets(points: readonly Pickable[], x: number, y: number): string[] {
  const near = points
    .map((p) => ({ id: p.id, d: Math.hypot(p.x - x, p.y - y) }))
    .filter((p) => p.d <= TAP_RADIUS_PX)
    .sort((a, b) => a.d - b.d);
  if (near.length === 0) return [];
  const limit = near[0].d + TAP_TIE_PX;
  return near.filter((p) => p.d <= limit).map((p) => p.id);
}
