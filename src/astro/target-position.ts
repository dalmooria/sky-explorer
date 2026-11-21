import type { Target } from '../targets/targets';
import { bodyJ2000, bodyState } from './bodies';
import { starAtEpoch, starHorizontal, type StarPosition } from './stars';
import type { Horizontal, Place } from './types';

const DEG = Math.PI / 180;

/** 달과 행성은 bodyState, 이중성은 주별을 고유운동과 함께, 성단·성운·은하는 J2000 좌표를 하늘의 별과 같은 경로로. */
export function targetHorizontal(t: Target, place: Place, when: Date): Horizontal {
  if (t.body === 'sun') throw new Error(`Target ${t.id}: the sun can never be an observation target`);
  if (t.body) return bodyState(t.body, place, when).horizontal;
  if (t.star) return starHorizontal(t.star, place, when);
  if (t.position) {
    const star: StarPosition = { raHours: t.position.raHours, decDeg: t.position.decDeg, pmRaMasYr: 0, pmDecMasYr: 0 };
    return starHorizontal(star, place, when);
  }
  throw new Error(`Target ${t.id} has no body, star or position`);
}

/** 두 지평 좌표 사이의 각거리(도). 아주 작은 간격에서도 정확하도록 atan2 형(Vincenty)을 쓴다. */
export function separationDeg(a: Horizontal, b: Horizontal): number {
  const p1 = a.altDeg * DEG;
  const p2 = b.altDeg * DEG;
  const dAz = (b.azDeg - a.azDeg) * DEG;
  const y = Math.hypot(Math.cos(p2) * Math.sin(dAz), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dAz));
  const x = Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dAz);
  return Math.atan2(y, x) / DEG;
}

/** 대상 중심의 J2000 적경(시)·적위(도). 고정 대상은 고유운동을 넣은 값, 달과 행성은 `bodyJ2000`. */
export function targetJ2000(t: Target, place: Place, when: Date): { raHours: number; decDeg: number } {
  if (t.body === 'sun') throw new Error(`Target ${t.id}: the sun can never be an observation target`);
  if (t.body) return bodyJ2000(t.body, place, when);
  if (t.star) return starAtEpoch(t.star, when);
  if (t.position) return { ...t.position };
  throw new Error(`Target ${t.id} has no body, star or position`);
}

/** J2000 적경·적위를 그 순간의 방위·고도로(세차 포함). `zenithAngleJ2000Deg` 의 `toHorizontal` 에 쓴다. */
export function j2000ToHorizontal(place: Place, when: Date): (raHours: number, decDeg: number) => Horizontal {
  return (raHours, decDeg) => starHorizontal({ raHours, decDeg, pmRaMasYr: 0, pmDecMasYr: 0 }, place, when);
}
