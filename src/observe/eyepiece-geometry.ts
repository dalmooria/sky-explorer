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

/**
 * 시차각을 J2000 의 북쪽을 기준으로 잰다. 방향각(PA)은 J2000 인데 `zenithAngleDeg` 는 그 날짜의 북쪽에서 재므로,
 * 세차 때문에 장이 통째로 돌아간다(2026년에 0.43°까지, 1900·2100년에는 1.6°까지). 이 함수는 중심과,
 * 중심에서 J2000 으로 1′ 북쪽의 점을 같은 변환(`toHorizontal`: J2000 적경·적위 → 방위·고도, 세차를 넣은 것)으로 지평 좌표에 옮겨
 * 그 방향에서 천정 쪽을 재므로 장이 하늘과 맞는다. 부호는 `zenithAngleDeg` 와 같다(변환에 세차가 없으면 같은 값).
 * J2000 의 극 가까이(적위 89° 넘음)에서는 남쪽 1′ 점을 쓰고 180° 를 더한다. 천정에서는 0.
 */
export function zenithAngleJ2000Deg(
  centre: { raHours: number; decDeg: number },
  toHorizontal: (raHours: number, decDeg: number) => Horizontal,
): number {
  const stepDeg = 1 / 60;
  const south = centre.decDeg > 89;
  const other = toHorizontal(centre.raHours, centre.decDeg + (south ? -stepDeg : stepDeg));
  const c = toHorizontal(centre.raHours, centre.decDeg);
  if (c.altDeg >= 90 - 1e-9) return 0;
  // 지평 구면(고도 = 위도, 방위 = 경도)에서 중심에서 점으로 가는 방향을 천정 쪽(위)에서 방위가 커지는 쪽으로 잰 각도.
  // 하늘을 올려다본 화면에서 방위가 커지는 쪽은 방향각이 커지는 쪽(북에서 동)과 거울이라서, 이것이 그대로 시차각이다.
  const p1 = c.altDeg * DEG;
  const p2 = other.altDeg * DEG;
  const dAz = (other.azDeg - c.azDeg) * DEG;
  const y = Math.sin(dAz) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dAz);
  if (Math.hypot(x, y) < 1e-15) return 0;
  const bearing = Math.atan2(y, x) / DEG; // J2000 북쪽(또는 남쪽)이 위에서 시계 방향으로 얼마인가
  const q = noNegZero(bearing + (south ? 180 : 0));
  const n = ((q + 180) % 360 + 360) % 360 - 180; // [-180, 180)
  return n <= -180 ? 180 : n;
}
