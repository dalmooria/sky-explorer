import { describe, expect, test } from 'vitest';
import { groundLight, PALETTES } from './palette';

describe('palette', () => {
  test('네 기후대의 top 색이 모두 다르다', () => {
    const tops = new Set(Object.values(PALETTES).map((p) => p.top));
    expect(tops.size).toBe(4);
  });

  test('기후대마다 모든 색이 24비트 정수다', () => {
    for (const p of Object.values(PALETTES)) {
      for (const v of Object.values(p)) {
        expect(Number.isInteger(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(0xffffff);
      }
    }
  });

  test('groundLight: 해 고도에 따른 밝기', () => {
    expect(groundLight(-6)).toBe(0.08);
    expect(groundLight(6)).toBe(1);
    expect(groundLight(0)).toBeCloseTo(0.54, 9);
    expect(groundLight(-30)).toBe(0.08);
    expect(groundLight(60)).toBe(1);
  });
});
