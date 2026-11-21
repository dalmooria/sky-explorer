import type { Target } from '../targets/targets';
import { bodyState } from './bodies';
import { starHorizontal, type StarPosition } from './stars';
import type { Horizontal, Place } from './types';

const DEG = Math.PI / 180;

/** 달과 행성은 bodyState, 이중성은 주별을 고유운동과 함께, 성단·성운·은하는 J2000 좌표를 하늘의 별과 같은 경로로. */
export function targetHorizontal(t: Target, place: Place, when: Date): Horizontal {
  if (t.body) return bodyState(t.body, place, when).horizontal;
  if (t.star) return starHorizontal(t.star, place, when);
  if (t.position) {
    const star: StarPosition = { raHours: t.position.raHours, decDeg: t.position.decDeg, pmRaMasYr: 0, pmDecMasYr: 0 };
    return starHorizontal(star, place, when);
  }
  throw new Error(`Target ${t.id} has no body, star or position`);
}

/** 두 지평 좌표 사이의 각거리(도). */
export function separationDeg(a: Horizontal, b: Horizontal): number {
  const ax = a.altDeg * DEG;
  const bx = b.altDeg * DEG;
  const dAz = (a.azDeg - b.azDeg) * DEG;
  const cos = Math.sin(ax) * Math.sin(bx) + Math.cos(ax) * Math.cos(bx) * Math.cos(dAz);
  return Math.acos(Math.max(-1, Math.min(1, cos))) / DEG;
}
