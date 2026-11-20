import { MakeTime } from 'astronomy-engine';
import { expect, test } from 'vitest';

test('astronomy-engine loads', () => {
  expect(MakeTime(new Date('2026-11-20T12:00:00Z')).ut).toBeCloseTo(9820.0, 1);
});
