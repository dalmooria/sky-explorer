import { expect, test } from 'vitest';
import { buildGroundGeometry, GROUND_CELLS } from './ground';

test('48 x 48 blocks merged into one triangle budget-friendly mesh', () => {
  expect(GROUND_CELLS).toBe(48);
  const g = buildGroundGeometry();
  const triangles = g.getAttribute('position').count / 3;
  expect(triangles).toBe(48 * 48 * 10); // 윗면 2 + 옆면 4×2
  expect(triangles).toBeLessThan(100_000);
});

test('fixed seed gives the same terrain every time', () => {
  const a = buildGroundGeometry().getAttribute('position').array;
  const b = buildGroundGeometry().getAttribute('position').array;
  expect(Array.from(a)).toEqual(Array.from(b));
});

test('ground never rises above the eye, so it never hides stars above the horizon', () => {
  const pos = buildGroundGeometry().getAttribute('position');
  let maxY = -Infinity;
  for (let i = 0; i < pos.count; i++) maxY = Math.max(maxY, pos.getY(i));
  expect(maxY).toBeLessThan(0);
});
