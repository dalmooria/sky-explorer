import type { Suggestion } from '../astro/suggest';

/**
 * 제안(suggest, suggestClearOfSun)을 기억해 두는 규칙. 대상 시트, 관측 화면, 대상 목록이 함께 쓴다.
 * 제안은 0.1초쯤 걸릴 수 있어서 순간이 바뀔 때마다 다시 구하지 않는다. 대신 기억한 것이 지금 순간에도 맞는 동안만 쓴다.
 *
 * 기억한 제안이 맞는 때(`suggestionStillValid`):
 * - 열쇠(대상·장소, 해 가까이면 시야도)와 상태가 같다.
 * - 순간이 계산한 순간보다 앞으로 가지 않았다(뒤로 가면 그 사이에 더 이른 때가 있을 수 있다).
 * - 갈 곳(goTo, 해에서 멀어진 때)이 있으면 지금 순간이 아직 그보다 앞이다. 계산한 때부터 갈 곳까지는 더 이른 답이 없으므로
 *   그 사이 어디서나 같은 답이다. "오늘 안"인지(withinDay)는 보여 줄 때 지금 순간에서 다시 잰다(`liveSuggestion`).
 * - 갈 곳이 없는 답(none, noNight, 찾지 못함)은 계산한 뒤 6시간까지. 여기서 못 뜨는 대상(neverRises)은 1년까지(앞뒤 모두).
 *
 * 다시 구하는 것은 1초에 한 번까지다(재생이나 시각 막대를 끄는 동안). 열쇠(base)가 바뀌면 바로 구하므로, 열쇠에는 사용자가 고르는 것
 * (대상, 장소, 장비)만 넣는다. 순간이 바꾸는 것(상태, 해 가까이인지, 목록의 첫 줄)은 state 에 넣어 1초 제한을 따른다.
 * 기다리는 동안에는: 순간이 앞으로 갔으면 지난 답을 보이되 갈 곳이 지났으면 단추를 숨기고, 뒤로 갔으면 아무것도 보이지 않는다.
 * 기다림이 끝나면 한 번 더 그리게 한다(`onRetry`).
 */

export const RECOMPUTE_MIN_MS = 1000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** 갈 곳이 없는 답을 믿는 시간(하늘의 시간). */
export const NO_DESTINATION_VALID_MS = 6 * HOUR;
/** 여기서 못 뜨는 대상은 장소와 대상으로 정해진다(세차로 아주 천천히만 바뀐다). */
export const NEVER_RISES_VALID_MS = 365 * DAY;

export interface SuggestionResult {
  suggestion: Suggestion | null;
  clearOfSun: Date | null;
}

export interface SuggestionMemo extends SuggestionResult {
  /** 대상·장소(해 가까이면 시야까지). 바뀌면 바로 다시 구한다. */
  base: string;
  /** 계산할 때의 상태(목록은 첫 줄의 대상과 상태). 바뀌면 다시 구한다(1초에 한 번까지). */
  state: string;
  computedAtMs: number;
}

function destinationOf(m: SuggestionResult): Date | null {
  if (m.suggestion?.kind === 'goTo') return m.suggestion.instant;
  return m.clearOfSun;
}

export function suggestionStillValid(memo: SuggestionMemo | null, now: { base: string; state: string; instant: Date }): boolean {
  if (!memo || memo.base !== now.base || memo.state !== now.state) return false;
  const t = now.instant.getTime();
  if (memo.suggestion?.kind === 'neverRises') return Math.abs(t - memo.computedAtMs) <= NEVER_RISES_VALID_MS;
  if (t < memo.computedAtMs) return false;
  const dest = destinationOf(memo);
  if (dest) return t < dest.getTime();
  return t - memo.computedAtMs <= NO_DESTINATION_VALID_MS;
}

/** 보여 줄 제안: goTo 의 "오늘 안"은 지금 순간에서 다시 잰다(`suggest` 와 같은 식: 24시간 이하). 갈 곳이 지금이거나 지났으면 null. */
export function liveSuggestion(s: Suggestion | null, instant: Date): Suggestion | null {
  if (s?.kind !== 'goTo') return s;
  const ahead = s.instant.getTime() - instant.getTime();
  if (ahead <= 0) return null;
  return { ...s, withinDay: ahead <= DAY };
}

/** 해에서 멀어진 때: 지금보다 뒤일 때만. */
export function liveClearOfSun(d: Date | null, instant: Date): Date | null {
  return d && d.getTime() > instant.getTime() ? d : null;
}

export interface SuggestionCache {
  /** 지금 보여 줄 기억. null 이면 제안을 보이지 않는다(다시 구하기를 기다린다). */
  get(base: string, state: string, instant: Date, compute: () => SuggestionResult): SuggestionMemo | null;
  /** 잊는다(화면을 다시 열 때, 닫을 때). 다음 get 은 바로 구한다. */
  clear(): void;
}

export interface SuggestionCacheDeps {
  /** 실제 시간(ms). 다시 구하는 간격을 잰다. */
  now: () => number;
  /** 기다렸다가 부른다(돌려주는 함수가 취소). */
  schedule: (fn: () => void, ms: number) => () => void;
  /** 기다림이 끝났다: 다시 그려서 다시 구하게 한다. */
  onRetry: () => void;
}

export function createSuggestionCache(deps: SuggestionCacheDeps): SuggestionCache {
  let memo: SuggestionMemo | null = null;
  let lastMs = -Infinity;
  let cancelRetry: (() => void) | null = null;
  const stopRetry = () => {
    cancelRetry?.();
    cancelRetry = null;
  };
  return {
    get(base, state, instant, compute) {
      if (suggestionStillValid(memo, { base, state, instant })) return memo;
      const t = deps.now();
      if (!memo || memo.base !== base || t - lastMs >= RECOMPUTE_MIN_MS) {
        stopRetry();
        memo = { base, state, computedAtMs: instant.getTime(), ...compute() };
        lastMs = t;
        return memo;
      }
      if (!cancelRetry) {
        cancelRetry = deps.schedule(() => {
          cancelRetry = null;
          deps.onRetry();
        }, Math.max(0, RECOMPUTE_MIN_MS - (t - lastMs)));
      }
      // 앞으로 간 동안에는 지난 답을 보인다(보여 줄 때 갈 곳이 지났으면 단추가 숨는다). 뒤로 갔으면 보이지 않는다.
      return instant.getTime() >= memo.computedAtMs ? memo : null;
    },
    clear() {
      memo = null;
      lastMs = -Infinity;
      stopRetry();
    },
  };
}

/** 기본 시계와 예약. */
export const defaultNow = (): number => performance.now();
export const defaultSchedule = (fn: () => void, ms: number): (() => void) => {
  const id = setTimeout(fn, ms);
  return () => clearTimeout(id);
};
