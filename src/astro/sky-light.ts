import { bodyState } from './bodies';
import type { Place } from './types';

/** 해 고도가 이 값 이상이면 별이 보이지 않는다(작성자 판단, 작업 10에서 화면을 보고 조정). */
export const STAR_FADE_START_SUN_ALT_DEG = -2;
/** 해 고도가 이 값 이하이면 별이 완전히 보인다. 작업 9에서 재사용. */
export const STAR_FULL_SUN_ALT_DEG = -14;
/** 달 고도가 이 값 이상이면 달빛 번짐이 최대(조명 비율 1 기준). */
export const MOON_WASH_FULL_ALT_DEG = 30;

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/**
 * 별과 별자리를 누를 수 있는 가장 낮은 별의 보임 정도(starVisibility 0~1). 이보다 하늘이 밝으면 별이 거의 보이지 않으니 눌러도 안 닿는다.
 * 별자리 미션이 "잘 보인다"고 보는 기준도 같은 값이다. 앱이 정한 값이다: 출처 없음, 사용자 확인 필요. 대상과 해의 누르기에는 적용하지 않는다.
 */
export const SKY_TAP_MIN_VISIBILITY = 0.3;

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

const sunAltAt = (place: Place, ms: number): number => bodyState('sun', place, new Date(ms)).horizontal.altDeg;

/**
 * `from` 이후 24시간 안에서 해가 가장 낮은 순간과 그 고도.
 * 10분 간격으로 훑어 가장 낮은 표본을 찾고, 그 앞뒤 한 칸 안에서 삼분 탐색으로 1초까지 좁힌다.
 */
export function darkestInstant(place: Place, from: Date): { instant: Date; sunAltDeg: number } {
  const t0 = from.getTime();
  const end = t0 + DARK_SEARCH_MS;
  let best = t0;
  let bestAlt = sunAltAt(place, t0);
  for (let t = t0 + DARK_COARSE_STEP_MS; t < end + DARK_COARSE_STEP_MS; t += DARK_COARSE_STEP_MS) {
    const s = Math.min(t, end);
    const alt = sunAltAt(place, s);
    if (alt < bestAlt) {
      best = s;
      bestAlt = alt;
    }
  }
  let a = Math.max(t0, best - DARK_COARSE_STEP_MS);
  let b = Math.min(end, best + DARK_COARSE_STEP_MS);
  while (b - a > DARK_FINE_MS) {
    const m1 = a + (b - a) / 3;
    const m2 = b - (b - a) / 3;
    if (sunAltAt(place, m1) < sunAltAt(place, m2)) b = m2;
    else a = m1;
  }
  const mid = Math.round((a + b) / 2);
  const midAlt = sunAltAt(place, mid);
  return midAlt < bestAlt ? { instant: new Date(mid), sunAltDeg: midAlt } : { instant: new Date(best), sunAltDeg: bestAlt };
}

/** [a, b] 에서 a 는 밝고 b 는 어두울 때, 처음 어두워지는 순간을 1초 안으로 좁힌다. */
function firstDark(place: Place, a: number, b: number): Date {
  while (b - a > DARK_FINE_MS) {
    const mid = Math.floor((a + b) / 2);
    if (sunAltAt(place, mid) < STAR_FULL_SUN_ALT_DEG) b = mid;
    else a = mid;
  }
  return new Date(b);
}

/**
 * `from` 이후 24시간 안에 해의 고도가 처음으로 별이 완전히 보이는 값(−14°) 아래로 내려가는 순간.
 * 이미 그렇다면 `from` 자신, 그런 순간이 없으면(백야, 또는 덜 어두운 밤) null.
 * 10분 간격으로 훑고 이분법으로 좁힌다. 어두운 때가 10분보다 짧아 표본 사이에 숨으면
 * 해가 가장 낮은 순간을 찾아 그 앞에서 경계를 좁힌다.
 */
export function nextDarkInstant(place: Place, from: Date): Date | null {
  const isDark = (ms: number): boolean => sunAltAt(place, ms) < STAR_FULL_SUN_ALT_DEG;
  const t0 = from.getTime();
  const end = t0 + DARK_SEARCH_MS;
  if (isDark(t0)) return new Date(t0);
  let lo = t0;
  for (let t = t0 + DARK_COARSE_STEP_MS; t < end + DARK_COARSE_STEP_MS; t += DARK_COARSE_STEP_MS) {
    const hi = Math.min(t, end);
    if (isDark(hi)) return firstDark(place, lo, hi);
    lo = hi;
  }
  const darkest = darkestInstant(place, from);
  if (darkest.sunAltDeg >= STAR_FULL_SUN_ALT_DEG) return null;
  // 표본은 모두 밝았으므로 가장 낮은 순간 바로 앞 한 칸 안에 경계가 있다.
  return firstDark(place, Math.max(t0, darkest.instant.getTime() - DARK_COARSE_STEP_MS), darkest.instant.getTime());
}
