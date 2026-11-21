import { Body, Equator, Horizon, Illumination, KM_PER_AU, Libration, Observer } from 'astronomy-engine';
import { offsetFromCentre } from '../observe/eyepiece-geometry';
import type { BodyId, BodyState, Place } from './types';

const BODY_MAP: Record<BodyId, Body> = {
  sun: Body.Sun,
  moon: Body.Moon,
  mercury: Body.Mercury,
  venus: Body.Venus,
  mars: Body.Mars,
  jupiter: Body.Jupiter,
  saturn: Body.Saturn,
  uranus: Body.Uranus,
  neptune: Body.Neptune,
};

// 적도 반지름(km). 출처: NASA Planetary Fact Sheet. 해는 IAU 공칭 반지름.
// 수성~토성은 JPL Horizons 기준값과 0.01% 이내로 확인했고, 천왕성·해왕성은 기준값이 없어 검증하지 못했다.
export const EQUATORIAL_RADIUS_KM: Record<Exclude<BodyId, 'moon'>, number> = {
  sun: 695700,
  mercury: 2440.5,
  venus: 6051.8,
  mars: 3396.2,
  jupiter: 71492,
  saturn: 60268,
  uranus: 25559,
  neptune: 24764,
};

const RAD_TO_ARCSEC = (180 / Math.PI) * 3600;

/** 관측자 기준 하늘 위치. 대기 굴절은 넣지 않는다. */
export function bodyState(body: BodyId, place: Place, when: Date): BodyState {
  const observer = new Observer(place.latDeg, place.lonDeg, place.elevationM);
  const b = BODY_MAP[body];
  const eq = Equator(b, when, observer, true, true);
  // 다섯째 인수(굴절)를 생략해야 굴절이 꺼진다. 'none' 은 2.1.19 에서 오류가 난다.
  const hor = Horizon(when, observer, eq.ra, eq.dec);
  const ill = Illumination(b, when);

  let angularDiameterArcsec: number;
  if (body === 'moon') {
    angularDiameterArcsec = Libration(when).diam_deg * 3600;
  } else {
    const distKm = eq.dist * KM_PER_AU;
    angularDiameterArcsec = 2 * Math.atan(EQUATORIAL_RADIUS_KM[body] / distKm) * RAD_TO_ARCSEC;
  }

  return {
    horizontal: { azDeg: hor.azimuth, altDeg: hor.altitude },
    magnitude: ill.mag,
    illuminatedFraction: ill.phase_fraction,
    angularDiameterArcsec,
  };
}

/**
 * 천체의 J2000 적도 좌표(적경은 시, 적위는 도). 관측자 기준(시차)이고 광행차를 넣었다.
 * `bodyState` 의 위치는 그 날짜의 적도에서 구한 것이라(ofdate = true) 방위·고도는 세차가 이미 들어 있다.
 * 방향각 자료(Horizons, 고리 극 등)는 J2000 이라서, 장을 맞출 때는 이 좌표에서 J2000 의 북쪽을 쓴다.
 */
export function bodyJ2000(body: BodyId, place: Place, when: Date): { raHours: number; decDeg: number } {
  const observer = new Observer(place.latDeg, place.lonDeg, place.elevationM);
  const eq = Equator(BODY_MAP[body], when, observer, false, true);
  return { raHours: eq.ra, decDeg: eq.dec };
}

/**
 * 밝은 쪽(해 쪽)의 방향각: 천체의 중심(J2000)에서 해(J2000)로 가는 방향, 북에서 동으로 [0, 360).
 * 달과 행성이 같은 식을 쓴다.
 */
export function brightLimbPaDeg(body: Exclude<BodyId, 'sun'>, place: Place, when: Date): number {
  return offsetFromCentre(bodyJ2000(body, place, when), bodyJ2000('sun', place, when)).paDeg;
}
