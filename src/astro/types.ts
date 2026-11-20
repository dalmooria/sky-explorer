export interface Place {
  id: string;
  nameKo: string;
  latDeg: number;
  lonDeg: number;
  elevationM: number;
  timeZone: string;
}

/** 방위는 북 0°, 동 90°. */
export interface Horizontal {
  azDeg: number;
  altDeg: number;
}

export type BodyId =
  | 'sun'
  | 'moon'
  | 'mercury'
  | 'venus'
  | 'mars'
  | 'jupiter'
  | 'saturn'
  | 'uranus'
  | 'neptune';

export interface BodyState {
  horizontal: Horizontal;
  magnitude: number;
  /** 0~1 */
  illuminatedFraction: number;
  angularDiameterArcsec: number;
}
