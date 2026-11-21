// 관측창에 그릴 달의 값. 적경·적위와 방향각은 모두 J2000 이다(관측창의 시차각도 J2000 북쪽에서 잰다).
import { Body, Libration, RotationAxis } from 'astronomy-engine';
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
  /** 칭동(도): 지구 중심에서 본 달 표면의 가운데 점의 경도·위도(astronomy-engine `Libration` 의 elon, elat. 관측자 위치는 넣지 않았다). */
  librationDeg: { lon: number; lat: number };
}

export function moonView(place: Place, when: Date): MoonView {
  const centre = bodyJ2000('moon', place, when);
  const state = bodyState('moon', place, when);
  const sun = bodyJ2000('sun', place, when);
  const axis = RotationAxis(Body.Moon, when);
  const lib = Libration(when);
  return {
    raHours: centre.raHours,
    decDeg: centre.decDeg,
    horizontal: state.horizontal,
    angularDiameterDeg: state.angularDiameterArcsec / 3600,
    illuminatedFraction: state.illuminatedFraction,
    brightLimbPaDeg: offsetFromCentre(centre, sun).paDeg,
    northPolePaDeg: offsetFromCentre(centre, { raHours: axis.ra, decDeg: axis.dec }).paDeg,
    librationDeg: { lon: lib.elon, lat: lib.elat },
  };
}
