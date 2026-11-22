import { Observer, Rotation_EQJ_HOR } from 'astronomy-engine';
import type { Horizontal, Place } from './types';

/** J2000 좌표. 고유운동이 없으면 0. pmRaMasYr 에는 cos(적위)가 이미 곱해져 있다(HYG 방식). */
export interface StarPosition {
  raHours: number;
  decDeg: number;
  pmRaMasYr: number;
  pmDecMasYr: number;
}

const J2000_MS = Date.UTC(2000, 0, 1, 12, 0, 0);
const MS_PER_JULIAN_YEAR = 365.25 * 86400000;
const MAS_PER_DEG = 3.6e6;
const DEG = Math.PI / 180;

export function yearsSinceJ2000(when: Date): number {
  return (when.getTime() - J2000_MS) / MS_PER_JULIAN_YEAR;
}

/**
 * 고유운동만 적용한 J2000 좌표.
 * HYG 의 pmra 는 cos(적위)가 곱해진 값이다. HYG 필드 설명에는 적혀 있지 않지만,
 * Groombridge 1830 의 √(pmra² + pmdec²) 가 알려진 전체 고유운동 7.058″/년과 같고,
 * 이 해석으로 100년 이동이 0.1961° 가 된다(곱해지지 않은 값으로 보면 0.1839°).
 * 그래서 적경의 변화는 pmra ÷ cos(적위) 이다.
 *
 * 돌려주는 적경·적위는 범위를 맞추지 않는다: 극에서 1° 도 안 되는 별은 적경이 24시를 크게 넘거나
 * 적위가 90° 를 넘을 수 있다(cos/sin 으로만 쓰므로 방향은 맞다). 화면(GPU)은 이 함수가 아니라
 * 방향 벡터에 고유운동 벡터를 더하는 식을 쓴다.
 */
export function starAtEpoch(star: StarPosition, when: Date): { raHours: number; decDeg: number } {
  const years = yearsSinceJ2000(when);
  if (star.pmRaMasYr === 0 && star.pmDecMasYr === 0) {
    return { raHours: star.raHours, decDeg: star.decDeg };
  }
  const cosDec = Math.max(Math.cos(star.decDeg * DEG), 1e-9);
  const dRaDeg = (star.pmRaMasYr / cosDec / MAS_PER_DEG) * years;
  return {
    raHours: star.raHours + dRaDeg / 15,
    decDeg: decAtEpoch(star, years),
  };
}

/**
 * starAtEpoch 의 적위만, 같은 식으로(같은 값이 나온다). 객체를 만들지 않는다.
 * years 는 yearsSinceJ2000(when). 관측창이 시야에서 먼 별을 옮기기 전에 거르는 데 쓴다.
 */
export function decAtEpoch(star: StarPosition, years: number): number {
  if (star.pmRaMasYr === 0 && star.pmDecMasYr === 0) return star.decDeg;
  return star.decDeg + (star.pmDecMasYr / MAS_PER_DEG) * years;
}

function observerOf(place: Place): Observer {
  return new Observer(place.latDeg, place.lonDeg, place.elevationM);
}

/** J2000 적도 좌표 단위 벡터를 장면 좌표(북 −Z, 동 +X, 위 +Y)로 옮기는 3×3 행렬, 행 우선 9개. */
export function skyRotation(place: Place, when: Date): number[] {
  // Rotation_EQJ_HOR 는 세차와 장동을 포함한다. 결과 x = 북, y = 서, z = 천정.
  // astronomy-engine 의 RotateVector 는 rot[열][행] 순서로 곱하므로(전치) 같은 규칙을 따른다.
  const r = Rotation_EQJ_HOR(when, observerOf(place)).rot;
  const north = [r[0][0], r[1][0], r[2][0]];
  const west = [r[0][1], r[1][1], r[2][1]];
  const zenith = [r[0][2], r[1][2], r[2][2]];
  // 장면: X = −y(동), Y = z(위), Z = −x(북이 −Z)
  return [
    ...west.map((v) => -v),
    ...zenith,
    ...north.map((v) => -v),
  ];
}

/** 고유운동과 세차·장동을 적용한 방위·고도. 대기 굴절은 넣지 않는다. */
export function starHorizontal(star: StarPosition, place: Place, when: Date): Horizontal {
  const { raHours, decDeg } = starAtEpoch(star, when);
  const ra = raHours * 15 * DEG;
  const dec = decDeg * DEG;
  const v = [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
  const r = Rotation_EQJ_HOR(when, observerOf(place)).rot;
  // RotateVector 와 같은 순서(전치)로 곱한다.
  const x = r[0][0] * v[0] + r[1][0] * v[1] + r[2][0] * v[2]; // 북
  const y = r[0][1] * v[0] + r[1][1] * v[1] + r[2][1] * v[2]; // 서
  const z = r[0][2] * v[0] + r[1][2] * v[1] + r[2][2] * v[2]; // 천정
  const altDeg = Math.asin(Math.max(-1, Math.min(1, z))) / DEG;
  const azDeg = (Math.atan2(-y, x) / DEG + 360) % 360;
  return { azDeg, altDeg };
}
