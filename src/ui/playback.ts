import type { Conditions } from '../state/conditions';
import { instantToLocal, shiftDate, type WallTime } from '../time/zoned';

export type PlaybackMode = 'off' | 'night' | 'year';

export interface Playback {
  /** 경과 시간(ms)을 쌓고, 그만큼 흐른 새 순간을 돌려준다. */
  advance(c: Pick<Conditions, 'place' | 'instant'>, elapsedMs: number): Date;
  reset(): void;
}

/** 하룻밤 흘려보내기: 실제 1초에 하늘의 10분. */
export const NIGHT_SKY_MS_PER_REAL_SECOND = 600_000;
/** 한 해 넘겨 보기: 실제 1초에 4일. */
export const YEAR_DAYS_PER_REAL_SECOND = 4;

const REAL_MS_PER_DAY = 1000 / YEAR_DAYS_PER_REAL_SECOND;
// 1000/60 ms 를 60번 쌓아도 하루 경계에서 부동소수점 오차로 한 칸 모자라지 않게 한다.
const EPSILON = 1e-6;

/** initialWall: year 모드에서 지킬 현지 시·분. 없으면 처음 advance 때의 현지 시·분. */
export function createPlayback(mode: PlaybackMode, initialWall?: WallTime): Playback {
  let carry = 0;
  /** night: 아직 순간에 더하지 못한 하늘 시간의 소수 부분(ms). 프레임마다 반올림하면 오차가 쌓인다. */
  let skyFraction = 0;
  /** year: 처음 advance 때의 현지 시·분. 서머타임으로 한 날 밀려도 다음 날에는 이 시각으로 돌아온다. */
  let wall: WallTime | null = initialWall ?? null;
  return {
    advance(c, elapsedMs) {
      if (mode === 'off' || !(elapsedMs > 0)) return c.instant;
      if (mode === 'night') {
        const exact = (elapsedMs * NIGHT_SKY_MS_PER_REAL_SECOND) / 1000 + skyFraction;
        const whole = Math.round(exact);
        skyFraction = exact - whole;
        return new Date(c.instant.getTime() + whole);
      }
      // year: 날짜는 하루 단위로만 넘어가므로 경과 시간을 쌓아 하루가 찰 때마다 넘긴다.
      if (!wall) {
        const l = instantToLocal(c.place.timeZone, c.instant);
        wall = { hour: l.hour, minute: l.minute };
      }
      carry += elapsedMs;
      const days = Math.floor(carry / REAL_MS_PER_DAY + EPSILON);
      if (days <= 0) return c.instant;
      carry = Math.max(0, carry - days * REAL_MS_PER_DAY);
      return shiftDate(c.place.timeZone, c.instant, { days }, wall);
    },
    reset() {
      carry = 0;
      skyFraction = 0;
      wall = initialWall ?? null;
    },
  };
}
