import { describe, expect, it } from 'vitest';
import { bvToRgb } from '../sky/star-color';
import { starColor, starRadiusPx } from './star-dot';

describe('starRadiusPx', () => {
  it('등급에 대해 단조(밝을수록 크거나 같다)이고 범위가 0.8 × r/100 ~ 1.6 × r/100', () => {
    for (const r of [100, 148, 300]) {
      let prev = Infinity;
      for (let mag = -2; mag <= 12; mag += 0.25) {
        const px = starRadiusPx(mag, 11, r);
        expect(px).toBeLessThanOrEqual(prev);
        expect(px).toBeGreaterThanOrEqual((0.8 * r) / 100 - 1e-12);
        expect(px).toBeLessThanOrEqual((1.6 * r) / 100 + 1e-12);
        prev = px;
      }
    }
  });
  it('한계 등급의 별은 0.8, 한계보다 6등급 밝으면 1.6 (반지름 100)', () => {
    expect(starRadiusPx(6.5, 6.5, 100)).toBeCloseTo(0.8, 12);
    expect(starRadiusPx(0.5, 6.5, 100)).toBeCloseTo(1.6, 12);
    expect(starRadiusPx(-3, 6.5, 100)).toBeCloseTo(1.6, 12);
    expect(starRadiusPx(3.5, 6.5, 100)).toBeCloseTo(1.2, 12);
  });
  it('값이 끝없으면 가장 작은 점', () => {
    expect(starRadiusPx(Number.NaN, 6.5, 100)).toBeCloseTo(0.8, 12);
  });
});

describe('starColor', () => {
  it('1단계의 색 규칙(bvToRgb)을 rgb() 로. 없으면 흰색', () => {
    expect(starColor(null)).toBe('rgb(255, 255, 255)');
    const [r, g, b] = bvToRgb(1.088).map((v) => Math.round(v * 255));
    expect(starColor(1.088)).toBe(`rgb(${r}, ${g}, ${b})`);
    expect(starColor(-0.1)).not.toBe(starColor(1.1));
  });
});
