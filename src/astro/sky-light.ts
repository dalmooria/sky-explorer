/** 해 고도가 이 값 이상이면 별이 보이지 않는다(작성자 판단, 작업 10에서 화면을 보고 조정). */
export const STAR_FADE_START_SUN_ALT_DEG = -2;
/** 해 고도가 이 값 이하이면 별이 완전히 보인다. 작업 9에서 재사용. */
export const STAR_FULL_SUN_ALT_DEG = -14;
/** 달 고도가 이 값 이상이면 달빛 번짐이 최대(조명 비율 1 기준). */
export const MOON_WASH_FULL_ALT_DEG = 30;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** 해의 고도에 따른 별의 보임 정도 0~1. 직선 보간. */
export function starVisibility(sunAltDeg: number): number {
  return clamp01(
    (STAR_FADE_START_SUN_ALT_DEG - sunAltDeg) / (STAR_FADE_START_SUN_ALT_DEG - STAR_FULL_SUN_ALT_DEG),
  );
}

/** 달빛이 하늘을 밝히는 정도 0~1 = 고도 비율 × 조명 비율. */
export function moonWash(moonAltDeg: number, illuminatedFraction: number): number {
  return clamp01(moonAltDeg / MOON_WASH_FULL_ALT_DEG) * clamp01(illuminatedFraction);
}
