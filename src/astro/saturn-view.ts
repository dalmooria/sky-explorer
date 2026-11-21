// 관측창에 그릴 토성의 값. 적경·적위와 방향각은 모두 J2000 이다.
import { Body, RotationAxis } from 'astronomy-engine';
import { offsetFromCentre } from '../observe/eyepiece-geometry';
import { RING } from '../observe/reference-data';
import { bodyJ2000, bodyState } from './bodies';
import type { Horizontal, Place } from './types';

const DEG = Math.PI / 180;

export interface SaturnView {
  raHours: number;
  decDeg: number;
  horizontal: Horizontal;
  /** 적도 지름(″). bodyState 와 같은 값. */
  diskArcsec: number;
  /** A 고리 바깥 가장자리의 지름(″) = 원판 지름 × aOuterKm ÷ saturnRadiusKm. RING 이 없으면 null. */
  ringMajorArcsec: number | null;
  /** 긴 지름 × |sin 기울기|. RING 이 없으면 null. */
  ringMinorArcsec: number | null;
  /**
   * 고리의 열림각 B = asin(−p̂·ŝ) (p̂: 토성의 J2000 북극, ŝ: 지구에서 토성으로). 양수면 북쪽 면이 보인다.
   * astronomy-engine 의 Illumination().ring_tilt 와는 부호가 반대다(Horizons 의 값으로 확인했다).
   */
  ringTiltDeg: number;
  /** 토성의 북극의 방향각(J2000) [0, 360). */
  northPolePaDeg: number;
}

export function saturnView(place: Place, when: Date): SaturnView {
  const centre = bodyJ2000('saturn', place, when);
  const state = bodyState('saturn', place, when);
  const axis = RotationAxis(Body.Saturn, when);
  const ra = centre.raHours * 15 * DEG;
  const dec = centre.decDeg * DEG;
  const s = [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
  const p = axis.north;
  const dot = p.x * s[0] + p.y * s[1] + p.z * s[2];
  const ringTiltDeg = Math.asin(Math.max(-1, Math.min(1, -dot))) / DEG;
  const diskArcsec = state.angularDiameterArcsec;
  const ringMajorArcsec = RING ? (diskArcsec * RING.aOuterKm) / RING.saturnRadiusKm : null;
  return {
    raHours: centre.raHours,
    decDeg: centre.decDeg,
    horizontal: state.horizontal,
    diskArcsec,
    ringMajorArcsec,
    ringMinorArcsec: ringMajorArcsec === null ? null : ringMajorArcsec * Math.abs(Math.sin(ringTiltDeg * DEG)),
    ringTiltDeg,
    northPolePaDeg: offsetFromCentre(centre, { raHours: axis.ra, decDeg: axis.dec }).paDeg,
  };
}
