import { describe, expect, test } from 'vitest';
import { PLACES } from '../data/places';
import { instantToLocal, localToInstant } from '../time/zoned';
import type { Conditions as AllConditions } from '../state/conditions';
import { createPlayback, NIGHT_SKY_MS_PER_REAL_SECOND, YEAR_DAYS_PER_REAL_SECOND } from './playback';

type Conditions = Pick<AllConditions, 'place' | 'instant'>; // 재생은 장소와 순간만 쓴다

const seoul = PLACES[0];
const start: Conditions = { place: seoul, instant: new Date('2026-11-20T12:00:00Z') };

/** advance 를 여러 번 부르되, 매번 돌려받은 순간을 다음 호출에 넘긴다. */
function run(mode: 'night' | 'year' | 'off', steps: number[]): Date {
  const pb = createPlayback(mode);
  let c = start;
  for (const ms of steps) c = { ...c, instant: pb.advance(c, ms) };
  return c.instant;
}

describe('createPlayback', () => {
  test('night: 10 minutes of sky pass per real second', () => {
    expect(NIGHT_SKY_MS_PER_REAL_SECOND).toBe(600_000);
    expect(run('night', [1000]).getTime() - start.instant.getTime()).toBeCloseTo(600_000, -1);
  });
  test('year: 4 days per real second, local time of day unchanged', () => {
    expect(YEAR_DAYS_PER_REAL_SECOND).toBe(4);
    const end = run('year', [1000]);
    const a = instantToLocal(seoul.timeZone, start.instant);
    const b = instantToLocal(seoul.timeZone, end);
    expect(b).toMatchObject({ year: 2026, month: 11, day: 24, hour: a.hour, minute: a.minute });
  });
  test('off never changes the instant', () => {
    expect(run('off', [1000, 5000]).getTime()).toBe(start.instant.getTime());
  });
  test('one 1000 ms step equals sixty 1000/60 ms steps (night within 1 ms)', () => {
    const many = Array.from({ length: 60 }, () => 1000 / 60);
    expect(Math.abs(run('night', many).getTime() - run('night', [1000]).getTime())).toBeLessThanOrEqual(1);
  });
  test('one 1000 ms step equals sixty 1000/60 ms steps (year: same date)', () => {
    const many = Array.from({ length: 60 }, () => 1000 / 60);
    expect(run('year', many).getTime()).toBe(run('year', [1000]).getTime());
  });
  test('year keeps making progress with tiny frames', () => {
    const many = Array.from({ length: 600 }, () => 16);
    expect(run('year', many).getTime()).toBeGreaterThan(start.instant.getTime());
  });
  test('reset drops the accumulated time', () => {
    const pb = createPlayback('year');
    expect(pb.advance(start, 200).getTime()).toBe(start.instant.getTime());
    pb.reset();
    expect(pb.advance(start, 200).getTime()).toBe(start.instant.getTime());
  });
});

describe('createPlayback: accumulated time', () => {
  const ny = PLACES.find((p) => p.id === 'newyork') ?? PLACES.find((p) => p.timeZone === 'America/New_York')!;
  function runFrom(c0: Conditions, mode: 'night' | 'year', steps: number[]): Date {
    const pb = createPlayback(mode);
    let c = c0;
    for (const ms of steps) c = { ...c, instant: pb.advance(c, ms) };
    return c.instant;
  }
  test.each([144, 60])('night: one second in %i equal frames advances 600,000 ms within 1 ms', (n) => {
    const end = runFrom(start, 'night', Array.from({ length: n }, () => 1000 / n));
    expect(Math.abs(end.getTime() - start.instant.getTime() - 600_000)).toBeLessThanOrEqual(1);
  });
  test('year: the local time survives a DST gap and does not depend on frame size', () => {
    const c0: Conditions = { place: ny, instant: localToInstant(ny.timeZone, { year: 2026, month: 3, day: 7, hour: 2, minute: 30 }) };
    const one = runFrom(c0, 'year', [1000]);
    const many = runFrom(c0, 'year', Array.from({ length: 60 }, () => 1000 / 60));
    expect(instantToLocal(ny.timeZone, one)).toEqual({ year: 2026, month: 3, day: 11, hour: 2, minute: 30 });
    expect(many.getTime()).toBe(one.getTime());
  });
});
