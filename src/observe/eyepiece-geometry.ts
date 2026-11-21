// 관측창 안에서 점을 놓는 기하. 순수 함수만 둔다. 방향각(PA)은 북 0°에서 동 90°로 잰다.
import type { Horizontal } from '../astro/types';
import type { ImageOrientation } from '../optics/equipment';

const DEG = Math.PI / 180;
const norm360 = (a: number): number => ((a % 360) + 360) % 360;
/** −0 을 0 으로. */
const noNegZero = (v: number): number => (v === 0 ? 0 : v);

/**
 * 시차각 q: 대상 자리에서 "천정 쪽"을 가리키는 방향각(북에서 동으로).
 * 극-천정-대상 삼각형에서 (방위 A, 고도 h, 위도 φ 만으로):
 *   cos δ · sin q = −cos φ · sin A
 *   cos δ · cos q = sin φ · cos h − cos φ · sin h · cos A
 * 북반구에서 자오선의 남쪽(A = 180°)은 0, 동쪽 하늘은 음수, 서쪽 하늘은 양수다.
 * 남반구에서 천정의 북쪽 자오선(A = 0°)은 180° 다(북쪽을 보고 있어서 위아래가 거꾸로).
 * 천정(방향이 없다)과 천구의 극(cos δ = 0)에서는 0.
 * 범위는 (−180°, 180°].
 */
export function zenithAngleDeg(h: Horizontal, latDeg: number): number {
  if (h.altDeg >= 90 - 1e-9) return 0;
  const a = h.azDeg * DEG;
  const alt = h.altDeg * DEG;
  const lat = latDeg * DEG;
  const y = noNegZero(-Math.cos(lat) * Math.sin(a));
  const x = Math.sin(lat) * Math.cos(alt) - Math.cos(lat) * Math.sin(alt) * Math.cos(a);
  if (Math.hypot(x, y) < 1e-12) return 0;
  const q = Math.atan2(y, x) / DEG;
  return q <= -180 ? q + 360 : q; // −180° 는 180° 와 같은 방향
}

/**
 * 한 점(대상 중심에서 간격 sepDeg, 방향각 paDeg)이 관측창에서 놓이는 벡터. x 오른쪽 +, y 아래 +, 단위는 도.
 * upright: 하늘을 올려다본 그대로. 천정 쪽이 위, 동쪽이 왼쪽이라 θ = PA − q 일 때 x = −s·sin θ, y = −s·cos θ.
 * mirrored: 좌우만 뒤집는다(x → −x). rotated180: 180° 돌린다(x → −x, y → −y).
 */
export function fieldOffsetDeg(
  sepDeg: number,
  paDeg: number,
  zenithAngleDeg: number,
  orientation: ImageOrientation,
): { x: number; y: number } {
  const t = (paDeg - zenithAngleDeg) * DEG;
  let x = -sepDeg * Math.sin(t);
  let y = -sepDeg * Math.cos(t);
  if (orientation === 'mirrored') x = -x;
  else if (orientation === 'rotated180') {
    x = -x;
    y = -y;
  }
  return { x: noNegZero(x), y: noNegZero(y) };
}

/** 같은 벡터를 위에서 시계 방향으로 잰 화면 각도 [0, 360). */
export function screenAngleDeg(paDeg: number, zenithAngleDeg: number, orientation: ImageOrientation): number {
  const v = fieldOffsetDeg(1, paDeg, zenithAngleDeg, orientation);
  return norm360(Math.atan2(v.x, -v.y) / DEG);
}

/** 대상 중심(J2000)에서 본 별의 간격(atan2 형, 아주 작은 간격에서도 정확)과 방향각(북에서 동으로 [0, 360)). */
export function offsetFromCentre(
  centre: { raHours: number; decDeg: number },
  star: { raHours: number; decDeg: number },
): { sepDeg: number; paDeg: number } {
  const d1 = centre.decDeg * DEG;
  const d2 = star.decDeg * DEG;
  const dRa = (star.raHours - centre.raHours) * 15 * DEG;
  const east = Math.cos(d2) * Math.sin(dRa);
  const north = Math.cos(d1) * Math.sin(d2) - Math.sin(d1) * Math.cos(d2) * Math.cos(dRa);
  const along = Math.sin(d1) * Math.sin(d2) + Math.cos(d1) * Math.cos(d2) * Math.cos(dRa);
  const sepDeg = Math.atan2(Math.hypot(east, north), along) / DEG;
  if (east === 0 && north === 0) return { sepDeg: 0, paDeg: 0 };
  return { sepDeg, paDeg: norm360(Math.atan2(east, north) / DEG) };
}
