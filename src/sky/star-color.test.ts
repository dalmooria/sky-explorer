import { expect, test } from 'vitest';
import { bvToRgb } from './star-color';

test('hot stars are blue', () => {
  const [r, , b] = bvToRgb(-0.2);
  expect(b).toBeGreaterThan(r);
});

test('cool stars are red', () => {
  const [r, , b] = bvToRgb(1.5);
  expect(r).toBeGreaterThan(b);
});

test('sun-like stars are nearly white', () => {
  const [r, g, b] = bvToRgb(0.65);
  expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(0.15);
});

test('unknown colour index is white', () => {
  expect(bvToRgb(null)).toEqual([1, 1, 1]);
});

test('components stay within 0..1 across the catalogue range', () => {
  for (let ci = -0.5; ci <= 2.5; ci += 0.05) {
    for (const c of bvToRgb(ci)) {
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThanOrEqual(1);
    }
  }
});
