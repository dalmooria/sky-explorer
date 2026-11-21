import { describe, expect, it, vi } from 'vitest';
import { PLACES } from '../data/places';
import { targetById } from '../targets/targets';

/**
 * 하늘 표의 크기 한도(전체 검토 고침 7). 해와 달은 세는 가짜(빠른 식)로 바꾼다: 5년치 재생을 몇 초 안에 돌린다.
 * 대상의 자리(고정 대상)는 진짜 계산이다.
 */
const sky = vi.hoisted(() => ({ calls: 0, sunUp: false }));
vi.mock('./bodies', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./bodies')>();
  const DAY = 86_400_000;
  return {
    ...actual,
    bodyState: (body: string, place: unknown, when: Date) => {
      if (body !== 'sun' && body !== 'moon') return actual.bodyState(body as never, place as never, when);
      sky.calls++;
      const t = when.getTime();
      const day = Math.sin((2 * Math.PI * t) / DAY);
      const season = Math.sin((2 * Math.PI * t) / (365.25 * DAY));
      const altDeg = body === 'sun' ? (sky.sunUp ? 10 + 5 * day : 40 * day + 15 * season) : 30 * Math.sin((2 * Math.PI * t) / (1.035 * DAY));
      return {
        horizontal: { altDeg, azDeg: ((t / DAY) * 360) % 360 },
        illuminatedFraction: body === 'moon' ? 0.5 + 0.5 * Math.sin((2 * Math.PI * t) / (29.53 * DAY)) : 1,
        magnitude: 0,
        angularDiameterArcsec: 1800,
      };
    },
  };
});

const { createSkyTable, SKY_TABLE_MAX_ENTRIES, suggest } = await import('./suggest');

const seoul = PLACES.find((p) => p.id === 'seoul')!;
const DAY = 86_400_000;

/** 한 해 넘겨 보기(실제 1초에 4일)를 5년 돌린다: 1초에 한 번 제안을 다시 구하므로 4일마다 한 번. */
function playYears(targetId: string, years: number) {
  const capped = createSkyTable(seoul);
  const uncapped = createSkyTable(seoul, { maxEntries: Infinity });
  const t = targetById(targetId)!;
  const start = new Date('2026-01-01T03:00:00Z').getTime();
  let maxSun = 0;
  let maxMoon = 0;
  let mismatches = 0;
  let steps = 0;
  for (let ms = start; ms < start + years * 365.25 * DAY; ms += 4 * DAY) {
    const when = new Date(ms);
    const a = suggest(t, seoul, when, capped);
    const b = suggest(t, seoul, when, uncapped);
    if (JSON.stringify(a) !== JSON.stringify(b)) mismatches++;
    maxSun = Math.max(maxSun, capped.entries().sun);
    maxMoon = Math.max(maxMoon, capped.entries().moon);
    steps++;
  }
  return { capped, uncapped, maxSun, maxMoon, mismatches, steps };
}

describe('하늘 표의 크기 한도 (고침 7)', () => {
  it('밤이 없는 곳에서 5년을 재생해도 표는 한도 아래이고, 결과는 한도 없는 표와 같다', () => {
    sky.sunUp = true; // 해가 늘 떠 있다: 제안마다 1년을 다 훑는다(noNight)
    const r = playYears('albireo', 5);
    expect(r.steps).toBeGreaterThan(400);
    expect(r.mismatches).toBe(0);
    expect(r.maxSun).toBeLessThanOrEqual(SKY_TABLE_MAX_ENTRIES);
    // 한도가 없으면 표가 한도를 넘었다: 한도가 실제로 일했다
    expect(r.uncapped.entries().sun).toBeGreaterThan(SKY_TABLE_MAX_ENTRIES);
  }, 30_000);

  it('밤낮이 있는 곳에서 어두운 대상(달도 보는 대상)을 5년 재생해도 두 표 모두 한도 아래이고 결과가 같다', () => {
    sky.sunUp = false;
    const r = playYears('andromeda', 5);
    expect(r.mismatches).toBe(0);
    expect(r.maxSun).toBeLessThanOrEqual(SKY_TABLE_MAX_ENTRIES);
    expect(r.maxMoon).toBeLessThanOrEqual(SKY_TABLE_MAX_ENTRIES);
  }, 30_000);

  it('한도에 닿으면 비우고 다시 채운다(작은 한도로 확인): 값은 같다', () => {
    sky.sunUp = false;
    const small = createSkyTable(seoul, { maxEntries: 10 });
    const big = createSkyTable(seoul, { maxEntries: Infinity });
    for (let k = 0; k < 50; k++) {
      const when = new Date(Date.UTC(2026, 0, 1) + k * 600_000);
      expect(small.sunAlt(when)).toBe(big.sunAlt(when));
      expect(small.entries().sun).toBeLessThanOrEqual(10);
    }
    expect(big.entries().sun).toBe(50);
  });
});
