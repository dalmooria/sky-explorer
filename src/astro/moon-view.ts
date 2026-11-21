// 관측창에 그릴 달의 값. 적경·적위와 방향각은 모두 J2000 이다(관측창의 시차각도 J2000 북쪽에서 잰다).
import { Body, GeoMoon, Libration, Observer, ObserverVector, RotationAxis, type Vector } from 'astronomy-engine';
import { offsetFromCentre } from '../observe/eyepiece-geometry';
import { bodyJ2000, bodyState } from './bodies';
import type { Horizontal, Place } from './types';

export interface MoonView {
  raHours: number;
  decDeg: number;
  horizontal: Horizontal;
  angularDiameterDeg: number;
  illuminatedFraction: number;
  /** 밝은 쪽(해 쪽)의 방향각: 달 중심에서 해로 가는 방향(북에서 동으로) [0, 360). */
  brightLimbPaDeg: number;
  /** 달의 북극의 방향각(RotationAxis 의 J2000 북극) [0, 360). */
  northPolePaDeg: number;
  /**
   * 칭동(도), 관측자 기준(topocentric): 관측자에게서 본 달 원판의 가운데 점의 달 표면 경도·위도.
   * 지구 중심 값(`librationGeocentricDeg`)에 관측자의 시차만큼 옮긴 것을 더했다(`topocentricLibration`).
   */
  librationDeg: { lon: number; lat: number };
  /** 칭동(도), 지구 중심: astronomy-engine `Libration` 의 elon, elat. */
  librationGeocentricDeg: { lon: number; lat: number };
}

export function moonView(place: Place, when: Date): MoonView {
  const centre = bodyJ2000('moon', place, when);
  const state = bodyState('moon', place, when);
  const sun = bodyJ2000('sun', place, when);
  const axis = RotationAxis(Body.Moon, when);
  const lib = Libration(when);
  const observer = new Observer(place.latDeg, place.lonDeg, place.elevationM);
  const geo = GeoMoon(when);
  const obs = ObserverVector(when, observer, false);
  const topo = topocentricLibration(when, { x: geo.x - obs.x, y: geo.y - obs.y, z: geo.z - obs.z });
  return {
    raHours: centre.raHours,
    decDeg: centre.decDeg,
    horizontal: state.horizontal,
    angularDiameterDeg: state.angularDiameterArcsec / 3600,
    illuminatedFraction: state.illuminatedFraction,
    brightLimbPaDeg: offsetFromCentre(centre, sun).paDeg,
    northPolePaDeg: offsetFromCentre(centre, { raHours: axis.ra, decDeg: axis.dec }).paDeg,
    librationDeg: topo,
    librationGeocentricDeg: { lon: lib.elon, lat: lib.elat },
  };
}

const DEG = Math.PI / 180;
type V3 = [number, number, number];
const unit = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * 관측자 기준 칭동(도). `moonFromViewer` 는 보는 곳에서 달로 가는 J2000 벡터(지구 중심이면 GeoMoon).
 * 달의 몸 좌표: 북극 z 는 `RotationAxis(Body.Moon)` 의 J2000 북극, 경도 0° 축 x 는 지구 중심에서의 칭동
 * (`Libration` 의 elon)이 맞도록 정한다. 그 좌표에서 달 → 관측자 방향의 경도와,
 * 위도는 `Libration` 의 elat 에 (관측자 방향의 위도 − 지구 방향의 위도)를 더한 것이다.
 * 그래서 지구 중심을 넣으면 `Libration` 과 같고, 관측자의 시차(최대 약 1°)만큼 달라진다.
 */
export function topocentricLibration(when: Date, moonFromViewer: Vector | { x: number; y: number; z: number }): { lon: number; lat: number } {
  const lib = Libration(when);
  const n = RotationAxis(Body.Moon, when).north;
  const z: V3 = unit([n.x, n.y, n.z]);
  const g = GeoMoon(when);
  const toEarth = unit([-g.x, -g.y, -g.z]);
  const along = dot(toEarth, z);
  const flat = unit([toEarth[0] - along * z[0], toEarth[1] - along * z[1], toEarth[2] - along * z[2]]);
  const side = cross(z, flat);
  const cl = Math.cos(lib.elon * DEG);
  const sl = Math.sin(lib.elon * DEG);
  // 경도 elon 의 방향이 flat 이 되도록: x = cos L·flat − sin L·side, y = z × x
  const x: V3 = [cl * flat[0] - sl * side[0], cl * flat[1] - sl * side[1], cl * flat[2] - sl * side[2]];
  const y = cross(z, x);
  const d = unit([-moonFromViewer.x, -moonFromViewer.y, -moonFromViewer.z]);
  const lon = Math.atan2(dot(d, y), dot(d, x)) / DEG;
  const latViewer = Math.asin(Math.max(-1, Math.min(1, dot(d, z)))) / DEG;
  const latEarth = Math.asin(Math.max(-1, Math.min(1, along))) / DEG;
  return { lon, lat: lib.elat + (latViewer - latEarth) };
}
