// 광학 계산. 순수 함수만 둔다.
import { binocularById, eyepieceById, scopeById, type Equipment, type ImageOrientation } from './equipment';

/** 계산 / 출처 있음 / 근사 / 가정 */
export type Basis = 'calculated' | 'cited' | 'derived' | 'assumed';

// 맨눈 (R3)
export const EYE_PUPIL_MM = 7;
export const EYE_LIMIT_MAG = 6.5;
export const EYE_FIELD_DEG = 60;
export const EYE_ACUITY_ARCSEC = 120;

const DEG_PER_RAD = 180 / Math.PI;
/** 분해능 = 138 ÷ 구경(mm) 초. 제조사 스펙표의 Rayleigh 값(약 139 ÷ 구경)과 5% 이내로 맞는다. */
const RESOLUTION_CONST = 138;

/** 장비의 종류. 안내 자료의 문장이 맨눈·쌍안경·망원경 중 무엇에 해당하는지 가를 때 쓴다(배율로 짐작하지 않는다). */
export type EquipmentKind = 'eye' | 'binocular' | 'telescope';

export interface OpticsResult {
  kind: EquipmentKind;
  magnification: number;
  trueFovDeg: number; trueFovBasis: Basis;
  apertureMm: number;
  exitPupilMm: number;
  lightGrasp: number;
  resolutionArcsec: number;
  smallestDetailArcsec: number;
  limitingMag: number;
  maxUsefulMagnification: number;
  overMagnified: boolean;
  orientation: ImageOrientation;
}

/** 구경 × 2를 넘는 배율인가. */
export function overMagnifiedBy(apertureMm: number, magnification: number): boolean {
  return magnification > apertureMm * 2;
}

function fromAperture(apertureMm: number, magnification: number) {
  const resolutionArcsec = RESOLUTION_CONST / apertureMm;
  return {
    magnification,
    apertureMm,
    exitPupilMm: apertureMm / magnification,
    lightGrasp: (apertureMm / EYE_PUPIL_MM) ** 2,
    resolutionArcsec,
    // R4: 해상 한계와 눈의 시력(120″ ÷ 배율) 중 큰 쪽
    smallestDetailArcsec: Math.max(resolutionArcsec, EYE_ACUITY_ARCSEC / magnification),
    limitingMag: 7.5 + 5 * Math.log10(apertureMm / 10),
    maxUsefulMagnification: apertureMm * 2,
    overMagnified: overMagnifiedBy(apertureMm, magnification),
  };
}

export function opticsOf(e: Equipment): OpticsResult {
  if (e.kind === 'eye') {
    return {
      kind: 'eye',
      ...fromAperture(EYE_PUPIL_MM, 1),
      trueFovDeg: EYE_FIELD_DEG, trueFovBasis: 'assumed',
      // 맨눈의 값은 관례값이다: 구경 = 동공 7 mm, 사출동공 7, 집광력 1, 배율 1, 분해능 = 눈의 시력 120″.
      resolutionArcsec: EYE_ACUITY_ARCSEC,
      limitingMag: EYE_LIMIT_MAG, maxUsefulMagnification: 1, overMagnified: false,
      orientation: 'upright',
    };
  }
  if (e.kind === 'binocular') {
    const b = binocularById(e.binocularId);
    if (!b) throw new Error(`알 수 없는 쌍안경: ${e.binocularId}`);
    return {
      kind: 'binocular',
      ...fromAperture(b.apertureMm, b.magnification),
      trueFovDeg: b.trueFovDeg, trueFovBasis: 'cited',
      orientation: 'upright',
    };
  }
  const s = scopeById(e.scopeId);
  const ep = eyepieceById(e.eyepieceId);
  if (!s || !ep) throw new Error(`알 수 없는 장비: ${e.scopeId} / ${e.eyepieceId}`);
  const magnification = s.focalMm / ep.focalMm;
  let trueFovDeg: number;
  let trueFovBasis: Basis;
  if (ep.fieldStopMm !== undefined) {
    // 시야 조리개 식: 시야 조리개 ÷ 초점거리 (라디안 → 도)
    trueFovDeg = (DEG_PER_RAD * ep.fieldStopMm) / s.focalMm;
    trueFovBasis = 'calculated';
  } else {
    trueFovDeg = ep.apparentFovDeg / magnification;
    trueFovBasis = ep.apparentFovAssumed ? 'assumed' : 'calculated';
  }
  return {
    kind: 'telescope',
    ...fromAperture(s.apertureMm, magnification),
    trueFovDeg, trueFovBasis,
    orientation: s.orientation,
  };
}

/** 관측창 지름에 대한 비율. 1을 넘을 수 있다. 화면 길이 = 지름 × 이 값. */
export function sizeInField(angularSizeDeg: number, fieldDeg: number): number {
  return angularSizeDeg / fieldDeg;
}
