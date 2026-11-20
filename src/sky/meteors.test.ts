import { describe, expect, test } from 'vitest';
import { createMeteors, METEOR_MEAN_INTERVAL_SEC } from './meteors';

/** 결정적 난수(mulberry32). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('meteors', () => {
  test('a fixed random source makes the first meteor appear at a known time', () => {
    const meteors = createMeteors(900, () => 0.5);
    // 첫 간격 = −ln(1 − 0.5) × 40 ≈ 27.73초
    meteors.update(0, true, 1);
    expect(meteors.object.visible).toBe(false);
    meteors.update(27.5, true, 1);
    expect(meteors.object.visible).toBe(false);
    meteors.update(27.9, true, 1);
    expect(meteors.object.visible).toBe(true);
    expect(meteors.started).toBe(1);
    // 한 번은 1초 안에 끝난다.
    meteors.update(29, true, 1);
    expect(meteors.object.visible).toBe(false);
    meteors.dispose();
  });

  test('the streak stays above the horizon and has finite vertices', () => {
    const meteors = createMeteors(900, seeded(7));
    let seen = 0;
    for (let t = 0; t < 2000; t += 0.05) {
      meteors.update(t, true, 1);
      if (!meteors.object.visible) continue;
      seen++;
      const pos = meteors.object.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true);
        expect(pos.getY(i)).toBeGreaterThan(0);
      }
    }
    expect(seen).toBeGreaterThan(0);
    meteors.dispose();
  });

  test('on average one every 40 seconds', () => {
    expect(METEOR_MEAN_INTERVAL_SEC).toBe(40);
    const meteors = createMeteors(900, seeded(20261121));
    const duration = 40_000;
    for (let t = 0; t <= duration; t += 0.25) meteors.update(t, true, 1);
    // 기댓값 1000번, 표준편차 약 32번.
    expect(meteors.started).toBeGreaterThan(900);
    expect(meteors.started).toBeLessThan(1100);
    meteors.dispose();
  });

  test('switched off: none start, and one in flight disappears at once', () => {
    const meteors = createMeteors(900, () => 0.5);
    meteors.update(0, true, 1);
    meteors.update(27.9, true, 1);
    expect(meteors.object.visible).toBe(true);
    meteors.update(28.0, false, 1);
    expect(meteors.object.visible).toBe(false);
    for (let t = 28; t < 500; t += 0.25) meteors.update(t, false, 1);
    expect(meteors.object.visible).toBe(false);
    expect(meteors.started).toBe(1);
    meteors.dispose();
  });

  test('nothing is drawn when the sky is too bright for meteors', () => {
    const meteors = createMeteors(900, () => 0.5);
    meteors.update(0, true, 0);
    meteors.update(27.9, true, 0);
    expect(meteors.object.visible).toBe(false);
    meteors.dispose();
  });

  test('a meteor that would already be over after a hidden-tab catch-up is neither shown nor counted', () => {
    const meteors = createMeteors(900, () => 0.5);
    meteors.update(0, true, 1);
    // 첫 별똥별(27.73초 시작, 0.7초)은 100초에는 이미 끝났다. 다음 시작(약 55.5초, 83.2초)도 마찬가지다.
    meteors.update(100, true, 1);
    expect(meteors.object.visible).toBe(false);
    expect(meteors.started).toBe(0);
    meteors.dispose();
  });
});
