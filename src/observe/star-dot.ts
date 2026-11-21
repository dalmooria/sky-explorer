// 관측 화면의 별: 빛무리 없는 작은 원. 크기와 색만 정하고, 그리는 함수가 원 하나로 채운다.
import { bvToRgb } from '../sky/star-color';

const MIN_R = 0.8;
const MAX_R = 1.6;
/** 한계 등급보다 이만큼 밝으면 가장 큰 점. */
const FULL_RANGE_MAG = 6;

/** 관측창 반지름 100px 기준 0.8~1.6px 에 비례. 가장 어두운 별(한계 등급)이 0.8, 한계보다 6등급 밝으면 1.6. 크기는 가정이다. */
export function starRadiusPx(mag: number, limitingMag: number, radiusPx: number): number {
  const t = (limitingMag - mag) / FULL_RANGE_MAG;
  const f = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0;
  return ((MIN_R + (MAX_R - MIN_R) * f) * radiusPx) / 100;
}

/** 1단계의 색 규칙(색지수 → 흑체 색). 색지수가 없으면 흰색. */
export function starColor(ci: number | null): string {
  const [r, g, b] = bvToRgb(ci).map((v) => Math.round(v * 255));
  return `rgb(${r}, ${g}, ${b})`;
}

/** 별 하나를 원으로 채운다(그림자·빛무리 없음). */
export function fillDot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
}
