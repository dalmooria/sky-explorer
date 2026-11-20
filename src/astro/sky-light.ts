import { bodyState } from './bodies';
import type { Place } from './types';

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

const DARK_SEARCH_MS = 24 * 3_600_000;
const DARK_COARSE_STEP_MS = 10 * 60_000;
const DARK_FINE_MS = 1000;

/**
 * `from` 이후 24시간 안에 해의 고도가 처음으로 별이 완전히 보이는 값(−14°) 아래로 내려가는 순간.
 * 이미 그렇다면 `from` 자신, 그런 순간이 없으면(백야) null. 버튼을 누를 때만 부르므로 10분 간격으로 훑고 이분법으로 좁힌다.
 */
export function nextDarkInstant(place: Place, from: Date): Date | null {
  const isDark = (ms: number): boolean => bodyState('sun', place, new Date(ms)).horizontal.altDeg < STAR_FULL_SUN_ALT_DEG;
  const t0 = from.getTime();
  if (isDark(t0)) return new Date(t0);
  let lo = t0;
  for (let t = t0 + DARK_COARSE_STEP_MS; t <= t0 + DARK_SEARCH_MS + DARK_COARSE_STEP_MS; t += DARK_COARSE_STEP_MS) {
    const hi = Math.min(t, t0 + DARK_SEARCH_MS);
    if (isDark(hi)) {
      let a = lo;
      let b = hi;
      while (b - a > DARK_FINE_MS) {
        const mid = Math.floor((a + b) / 2);
        if (isDark(mid)) b = mid;
        else a = mid;
      }
      return new Date(b);
    }
    lo = hi;
    if (hi >= t0 + DARK_SEARCH_MS) break;
  }
  return null;
}
