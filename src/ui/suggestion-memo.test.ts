import { describe, expect, test } from 'vitest';
import type { Suggestion } from '../astro/suggest';
import {
  createSuggestionCache,
  liveClearOfSun,
  liveSuggestion,
  NEVER_RISES_VALID_MS,
  NO_DESTINATION_VALID_MS,
  RECOMPUTE_MIN_MS,
  suggestionStillValid,
  type SuggestionMemo,
} from './suggestion-memo';

const H = 3_600_000;
const T0 = Date.UTC(2026, 10, 21, 3);
const at = (h: number) => new Date(T0 + h * H);
const goTo = (h: number, withinDay = true): Suggestion => ({ kind: 'goTo', instant: at(h), quality: 'good', withinDay });
const memo = (over: Partial<SuggestionMemo>): SuggestionMemo => ({ base: 'saturn|seoul', state: 'below', computedAtMs: T0, suggestion: null, clearOfSun: null, ...over });
const now = (h: number, over: Partial<{ base: string; state: string }> = {}) => ({ base: 'saturn|seoul', state: 'below', instant: at(h), ...over });

describe('suggestionStillValid', () => {
  test('goTo: 계산한 순간부터 갈 곳 바로 앞까지만', () => {
    const m = memo({ suggestion: goTo(6) });
    expect(suggestionStillValid(m, now(0))).toBe(true);
    expect(suggestionStillValid(m, now(5.99))).toBe(true);
    expect(suggestionStillValid(m, now(6))).toBe(false);
    expect(suggestionStillValid(m, now(-0.01))).toBe(false); // 뒤로 가면 다시 구한다
  });
  test('대상·장소·상태가 다르면 맞지 않는다', () => {
    const m = memo({ suggestion: goTo(6) });
    expect(suggestionStillValid(m, now(1, { base: 'jupiter|seoul' }))).toBe(false);
    expect(suggestionStillValid(m, now(1, { state: 'tooBright' }))).toBe(false);
    expect(suggestionStillValid(null, now(1))).toBe(false);
  });
  test('해에서 멀어진 때도 갈 곳이다', () => {
    const m = memo({ state: 'sun', clearOfSun: at(3) });
    expect(suggestionStillValid(m, now(2, { state: 'sun' }))).toBe(true);
    expect(suggestionStillValid(m, now(3, { state: 'sun' }))).toBe(false);
  });
  test.each([
    ['none', { kind: 'none' } as Suggestion],
    ['noNight', { kind: 'noNight' } as Suggestion],
    ['찾지 못함(null)', null],
  ])('갈 곳이 없는 답(%s)은 앞으로 6시간까지, 뒤로는 바로 끝', (_n, s) => {
    const m = memo({ suggestion: s });
    expect(suggestionStillValid(m, now(NO_DESTINATION_VALID_MS / H))).toBe(true);
    expect(suggestionStillValid(m, now(NO_DESTINATION_VALID_MS / H + 0.01))).toBe(false);
    expect(suggestionStillValid(m, now(-0.01))).toBe(false);
  });
  test('해에서 멀어진 때를 찾지 못했어도(null) 6시간까지', () => {
    const m = memo({ state: 'sun', clearOfSun: null });
    expect(suggestionStillValid(m, now(5, { state: 'sun' }))).toBe(true);
    expect(suggestionStillValid(m, now(7, { state: 'sun' }))).toBe(false);
  });
  test('여기서 못 뜨는 대상은 앞뒤로 1년까지', () => {
    const m = memo({ suggestion: { kind: 'neverRises' } });
    expect(suggestionStillValid(m, now(-NEVER_RISES_VALID_MS / H))).toBe(true);
    expect(suggestionStillValid(m, now(NEVER_RISES_VALID_MS / H + 1))).toBe(false);
  });
});

describe('liveSuggestion / liveClearOfSun', () => {
  test('withinDay 는 지금 순간에서 다시 잰다(24시간 이하)', () => {
    const s = goTo(30, false);
    expect(liveSuggestion(s, at(0))).toMatchObject({ withinDay: false });
    expect(liveSuggestion(s, at(6))).toMatchObject({ withinDay: true });
    expect(liveSuggestion(goTo(2, true), at(-30))).toMatchObject({ withinDay: false });
  });
  test('갈 곳이 지금이거나 지났으면 없다(단추가 순간을 뒤로 옮기지 않는다)', () => {
    expect(liveSuggestion(goTo(2), at(2))).toBeNull();
    expect(liveSuggestion(goTo(2), at(3))).toBeNull();
    expect(liveSuggestion({ kind: 'none' }, at(3))).toEqual({ kind: 'none' });
    expect(liveClearOfSun(at(2), at(2))).toBeNull();
    expect(liveClearOfSun(at(2), at(1))).toEqual(at(2));
    expect(liveClearOfSun(null, at(1))).toBeNull();
  });
});

describe('createSuggestionCache', () => {
  function setup() {
    let clock = 0;
    const timers: Array<{ fn: () => void; ms: number; cancelled: boolean }> = [];
    let retries = 0;
    let computes = 0;
    let answer: Suggestion | null = goTo(6);
    const cache = createSuggestionCache({
      now: () => clock,
      schedule: (fn, ms) => {
        const t = { fn, ms, cancelled: false };
        timers.push(t);
        return () => void (t.cancelled = true);
      },
      onRetry: () => void retries++,
    });
    const get = (h: number, base = 'saturn|seoul', state = 'below') =>
      cache.get(base, state, at(h), () => {
        computes++;
        return { suggestion: answer, clearOfSun: null };
      });
    return {
      cache, get, timers,
      tick: (ms: number) => void (clock += ms),
      computes: () => computes,
      retries: () => retries,
      setAnswer: (s: Suggestion | null) => void (answer = s),
    };
  }

  test('처음과 대상·장소가 바뀔 때는 바로 구한다', () => {
    const c = setup();
    c.get(0);
    expect(c.computes()).toBe(1);
    c.get(0.1, 'jupiter|seoul');
    expect(c.computes()).toBe(2);
    c.get(0.2, 'jupiter|tromso');
    expect(c.computes()).toBe(3);
  });
  test('맞는 동안에는 다시 구하지 않는다', () => {
    const c = setup();
    for (let i = 0; i < 100; i++) {
      c.get(i * 0.05);
      c.tick(16);
    }
    expect(c.computes()).toBe(1);
  });
  test('맞지 않게 되면 1초에 한 번까지 구하고, 기다리는 동안 한 번 예약했다가 다시 그리게 한다', () => {
    const c = setup();
    c.setAnswer({ kind: 'none' });
    c.get(0);
    // 재생: 프레임마다 하늘의 9.6시간(1초에 4일)씩 간다 → 6시간을 넘겨 늘 맞지 않다
    for (let i = 1; i <= 100; i++) {
      c.tick(16);
      c.get(i * 9.6);
    }
    expect(c.computes()).toBe(2); // 0 ms 와 1008 ms
    const live = c.timers.filter((t) => !t.cancelled);
    expect(live).toHaveLength(1);
    expect(live[0].ms).toBeGreaterThan(0);
    expect(live[0].ms).toBeLessThanOrEqual(RECOMPUTE_MIN_MS);
    live[0].fn();
    expect(c.retries()).toBe(1);
  });
  test('기다리는 동안: 앞으로 갔으면 지난 답, 뒤로 갔으면 아무것도 없다', () => {
    const c = setup();
    c.get(0);
    c.tick(10);
    expect(c.get(0, 'saturn|seoul', 'tooBright')).not.toBeNull(); // 상태만 바뀜, 앞으로(같은 순간)
    expect(c.get(-1)).toBeNull(); // 뒤로
    expect(c.computes()).toBe(1);
    c.tick(RECOMPUTE_MIN_MS);
    expect(c.get(-1)).not.toBeNull();
    expect(c.computes()).toBe(2);
  });
  test('clear 하면 다음은 바로 구한다', () => {
    const c = setup();
    c.get(0);
    c.cache.clear();
    c.get(0);
    expect(c.computes()).toBe(2);
  });
});
