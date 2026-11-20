import type { Conditions } from '../state/conditions';
import { shiftDate } from '../time/zoned';

export type PlaybackMode = 'off' | 'night' | 'year';

export interface Playback {
  /** 경과 시간(ms)을 쌓고, 그만큼 흐른 새 순간을 돌려준다. */
  advance(c: Conditions, elapsedMs: number): Date;
  reset(): void;
}

/** 하룻밤 흘려보내기: 실제 1초에 하늘의 10분. */
export const NIGHT_SKY_MS_PER_REAL_SECOND = 600_000;
/** 한 해 넘겨 보기: 실제 1초에 4일. */
export const YEAR_DAYS_PER_REAL_SECOND = 4;

const REAL_MS_PER_DAY = 1000 / YEAR_DAYS_PER_REAL_SECOND;
// 1000/60 ms 를 60번 쌓아도 하루 경계에서 부동소수점 오차로 한 칸 모자라지 않게 한다.
const EPSILON = 1e-6;

export function createPlayback(mode: PlaybackMode): Playback {
  let carry = 0;
  return {
    advance(c, elapsedMs) {
      if (mode === 'off' || !(elapsedMs > 0)) return c.instant;
      if (mode === 'night') {
        return new Date(c.instant.getTime() + Math.round((elapsedMs * NIGHT_SKY_MS_PER_REAL_SECOND) / 1000));
      }
      // year: 날짜는 하루 단위로만 넘어가므로 경과 시간을 쌓아 하루가 찰 때마다 넘긴다.
      carry += elapsedMs;
      const days = Math.floor(carry / REAL_MS_PER_DAY + EPSILON);
      if (days <= 0) return c.instant;
      carry = Math.max(0, carry - days * REAL_MS_PER_DAY);
      return shiftDate(c.place.timeZone, c.instant, { days });
    },
    reset() {
      carry = 0;
    },
  };
}
