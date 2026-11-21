import { Body, Equator, Observer, SiderealTime } from 'astronomy-engine';

const DEG = Math.PI / 180;

/** 해가 천정에 있는 지점. 경도는 -180~180. */
export function subsolarPoint(when: Date): { latDeg: number; lonDeg: number } {
  // 날짜 기준 적경·적위. 지표 한 점(0, 0)에서 본 좌표이며, 해의 시차(0.0024도 이하)는 무시한다.
  const eq = Equator(Body.Sun, when, new Observer(0, 0, 0), true, true);
  const gst = SiderealTime(when); // 그리니치 항성시(시간 단위)
  let lonDeg = ((((eq.ra - gst) * 15) % 360) + 360) % 360;
  if (lonDeg > 180) lonDeg -= 360;
  return { latDeg: eq.dec, lonDeg };
}

/** 굴절 없는 기하 고도(도). 지도 칸마다 부르므로 구면 코사인 법칙만 쓴다. */
export function sunAltitudeFrom(
  subsolar: { latDeg: number; lonDeg: number },
  latDeg: number,
  lonDeg: number,
): number {
  const phi = latDeg * DEG;
  const phi0 = subsolar.latDeg * DEG;
  const dLon = (lonDeg - subsolar.lonDeg) * DEG;
  const s = Math.sin(phi) * Math.sin(phi0) + Math.cos(phi) * Math.cos(phi0) * Math.cos(dLon);
  return Math.asin(Math.min(1, Math.max(-1, s))) / DEG;
}
