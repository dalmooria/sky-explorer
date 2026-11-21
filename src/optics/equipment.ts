// 장비 데이터. 값은 제조사 제품 페이지에서 2026-11-21에 다시 확인했다 (ATTRIBUTION.md 참고).
// 동봉 접안렌즈의 겉보기 시야는 제조사가 공개하지 않아 50°로 가정한다 (R2).

export type ImageOrientation = 'upright' | 'mirrored' | 'rotated180';
export interface Sourced { sourceUrl: string; checked: string }

export interface Eyepiece extends Sourced {
  id: string; nameKo: string; focalMm: number;
  apparentFovDeg: number; apparentFovAssumed: boolean;
  fieldStopMm?: number;
}

export interface Scope extends Sourced {
  id: 'astromaster-70az' | 'starsense-130' | 'starsense-8' | 'nexstar-5se';
  nameKo: string; shortKo: string;
  kind: 'refractor' | 'newtonian' | 'sct';
  apertureMm: number; focalMm: number; orientation: ImageOrientation;
  bundledEyepieceIds: string[];
  /** 제조사 스펙표의 값(있을 때만). 계산과 대조하는 데만 쓴다. */
  makerSpec?: { lightGrasp?: number; resolutionArcsec?: number; highestUsefulMagnification?: number };
}

export interface Binocular extends Sourced {
  id: 'cometron-7x50'; nameKo: string; shortKo: string;
  apertureMm: number; magnification: number; trueFovDeg: number;
}

const CHECKED = '2026-11-21';
const BASE = 'https://www.celestron.com/products/';
const URL_70AZ = `${BASE}astromaster-70az-telescope`;
const URL_130 = `${BASE}starsense-explorer-130mm-smartphone-app-enabled-tabletop-dobsonian-telescope`;
const URL_8 = `${BASE}starsense-explorer-8-smartphone-app-enabled-dobsonian-telescope`;
const URL_5SE = `${BASE}nexstar-5se-computerized-telescope`;
const URL_XCEL = `${BASE}x-cel-lx-9mm-eyepiece-125in`;

const bundled = (id: string, focalMm: number, sourceUrl: string): Eyepiece => ({
  id, nameKo: `${focalMm}mm`, focalMm, apparentFovDeg: 50, apparentFovAssumed: true, sourceUrl, checked: CHECKED,
});

export const XCEL_ID = 'xcel-lx-9mm';

export const EYEPIECES: readonly Eyepiece[] = [
  bundled('astromaster-20mm', 20, URL_70AZ),
  bundled('astromaster-10mm', 10, URL_70AZ),
  bundled('starsense-130-25mm', 25, URL_130),
  bundled('starsense-130-10mm', 10, URL_130),
  bundled('starsense-8-25mm', 25, URL_8),
  bundled('nexstar-5se-25mm', 25, URL_5SE),
  {
    id: XCEL_ID, nameKo: 'X-Cel LX 9mm', focalMm: 9,
    apparentFovDeg: 60, apparentFovAssumed: false, fieldStopMm: 9.5,
    sourceUrl: URL_XCEL, checked: CHECKED,
  },
];

export const SCOPES: readonly Scope[] = [
  {
    id: 'astromaster-70az', nameKo: '70mm 굴절 망원경', shortKo: '70mm', kind: 'refractor',
    apertureMm: 70, focalMm: 900, orientation: 'upright', // 바로 선 상을 주는 대각 프리즘 동봉
    bundledEyepieceIds: ['astromaster-20mm', 'astromaster-10mm'],
    makerSpec: { lightGrasp: 100, resolutionArcsec: 1.99, highestUsefulMagnification: 165 },
    sourceUrl: URL_70AZ, checked: CHECKED,
  },
  {
    id: 'starsense-130', nameKo: '130mm 반사 망원경', shortKo: '130mm', kind: 'newtonian',
    apertureMm: 130, focalMm: 650, orientation: 'rotated180',
    bundledEyepieceIds: ['starsense-130-25mm', 'starsense-130-10mm'],
    makerSpec: { lightGrasp: 345, resolutionArcsec: 1.06, highestUsefulMagnification: 307 },
    sourceUrl: URL_130, checked: CHECKED,
  },
  {
    id: 'starsense-8', nameKo: '203mm 반사 망원경', shortKo: '203mm', kind: 'newtonian',
    apertureMm: 203, focalMm: 1200, orientation: 'rotated180',
    bundledEyepieceIds: ['starsense-8-25mm'],
    makerSpec: { lightGrasp: 841, resolutionArcsec: 0.68, highestUsefulMagnification: 480 },
    sourceUrl: URL_8, checked: CHECKED,
  },
  {
    id: 'nexstar-5se', nameKo: '125mm 복합 망원경', shortKo: '125mm', kind: 'sct',
    apertureMm: 125, focalMm: 1250, orientation: 'mirrored',
    bundledEyepieceIds: ['nexstar-5se-25mm'],
    // 스펙표의 집광력 329는 구경 127 mm 기준이다 (조사 문서 4절). 이 앱은 구경 125 mm로 계산한다.
    makerSpec: { lightGrasp: 329, resolutionArcsec: 1.11, highestUsefulMagnification: 295 },
    sourceUrl: URL_5SE, checked: CHECKED,
  },
];

export const BINOCULARS: readonly Binocular[] = [
  {
    id: 'cometron-7x50', nameKo: '쌍안경 7x50', shortKo: '쌍안경',
    apertureMm: 50, magnification: 7, trueFovDeg: 6.6,
    sourceUrl: `${BASE}cometron-7x50-binoculars`, checked: CHECKED,
  },
];

export type Equipment =
  | { kind: 'eye' }
  | { kind: 'binocular'; binocularId: string }
  | { kind: 'scope'; scopeId: string; eyepieceId: string };

export const NAKED_EYE: Equipment = { kind: 'eye' };

export function scopeById(id: string): Scope | undefined {
  return SCOPES.find((s) => s.id === id);
}
export function eyepieceById(id: string): Eyepiece | undefined {
  return EYEPIECES.find((e) => e.id === id);
}
export function binocularById(id: string): Binocular | undefined {
  return BINOCULARS.find((b) => b.id === id);
}

/** 동봉(낮은 배율 먼저) 다음에 공용 X-Cel LX 9mm. */
export function eyepiecesFor(scopeId: string): Eyepiece[] {
  const s = scopeById(scopeId);
  if (!s) return [];
  const own = s.bundledEyepieceIds.map(eyepieceById).filter((e): e is Eyepiece => e !== undefined);
  own.sort((a, b) => b.focalMm - a.focalMm);
  const shared = eyepieceById(XCEL_ID);
  return shared ? [...own, shared] : own;
}

export function defaultEquipmentFor(scopeId: string): Equipment {
  const first = eyepiecesFor(scopeId)[0];
  if (!first) throw new Error(`알 수 없는 망원경: ${scopeId}`);
  return { kind: 'scope', scopeId, eyepieceId: first.id };
}

export function allEquipment(): Equipment[] {
  const list: Equipment[] = [NAKED_EYE];
  for (const b of BINOCULARS) list.push({ kind: 'binocular', binocularId: b.id });
  for (const s of SCOPES) {
    for (const e of eyepiecesFor(s.id)) list.push({ kind: 'scope', scopeId: s.id, eyepieceId: e.id });
  }
  return list;
}

export function equipmentLabel(e: Equipment): string {
  if (e.kind === 'eye' || !isValidEquipment(e)) return '맨눈';
  if (e.kind === 'binocular') return binocularById(e.binocularId)?.nameKo ?? '쌍안경';
  const s = scopeById(e.scopeId);
  const ep = eyepieceById(e.eyepieceId);
  return `${s?.nameKo ?? '망원경'} · ${ep?.nameKo ?? ''}`;
}

export function equipmentShortLabel(e: Equipment): string {
  if (e.kind === 'eye' || !isValidEquipment(e)) return '맨눈';
  if (e.kind === 'binocular') return binocularById(e.binocularId)?.shortKo ?? '쌍안경';
  return scopeById(e.scopeId)?.shortKo ?? '망원경';
}

export function isValidEquipment(e: unknown): e is Equipment {
  if (typeof e !== 'object' || e === null) return false;
  const o = e as Record<string, unknown>;
  if (o.kind === 'eye') return true;
  if (o.kind === 'binocular') return typeof o.binocularId === 'string' && binocularById(o.binocularId) !== undefined;
  if (o.kind === 'scope') {
    if (typeof o.scopeId !== 'string' || typeof o.eyepieceId !== 'string') return false;
    const id = o.eyepieceId;
    return eyepiecesFor(o.scopeId).some((ep) => ep.id === id);
  }
  return false;
}

export function sameEquipment(a: Equipment, b: Equipment): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'binocular' && b.kind === 'binocular') return a.binocularId === b.binocularId;
  if (a.kind === 'scope' && b.kind === 'scope') return a.scopeId === b.scopeId && a.eyepieceId === b.eyepieceId;
  return true;
}
