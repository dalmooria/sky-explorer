import { describe, expect, it } from 'vitest';
import mask from './land-mask.v1.json';
import { MAP_COLS, MAP_ROWS, isLand } from './land-mask';

const at = (lat: number, lon: number) => isLand(Math.floor((lon + 180) / 2), Math.floor((90 - lat) / 2));

describe('land mask data', () => {
  it('has 90 rows of 45 hex digits and records its source', () => {
    expect(mask.cellDeg).toBe(2);
    expect(mask.cols).toBe(180);
    expect(mask.rows).toBe(90);
    expect(mask.rowsHex).toHaveLength(90);
    for (const r of mask.rowsHex) expect(r).toMatch(/^[0-9a-f]{45}$/);
    expect(mask.licence).toMatch(/public domain/i);
    expect(mask.sourceCommit).toMatch(/^[0-9a-f]{40}$/);
    expect(mask.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it('has land on 20% to 40% of cells', () => {
    let n = 0;
    for (let r = 0; r < MAP_ROWS; r++) for (let c = 0; c < MAP_COLS; c++) if (isLand(c, r)) n++;
    const ratio = n / (MAP_COLS * MAP_ROWS);
    expect(ratio).toBeGreaterThan(0.2);
    expect(ratio).toBeLessThan(0.4);
  });
});

describe('isLand', () => {
  it.each([
    ['Sahara', 23, 10, true],
    ['Amazon', -5, -60, true],
    ['Siberia', 61, 100, true],
    ['inland Australia', -25, 135, true],
    ['Antarctica', -81, 0, true],
    ['mid Pacific', 1, -150, false],
    ['mid Atlantic', 31, -40, false],
    ['Indian Ocean', -31, 80, false],
  ])('%s', (_n, lat, lon, expected) => {
    expect(at(lat, lon)).toBe(expected);
  });
  it('wraps columns and treats rows outside as sea', () => {
    expect(isLand(-1, 20)).toBe(isLand(179, 20));
    expect(isLand(180, 20)).toBe(isLand(0, 20));
    expect(isLand(5, -1)).toBe(false);
    expect(isLand(5, 90)).toBe(false);
  });
  it('has Antarctica at both longitude ends and near the pole', () => {
    // 로스 빙붕(남위 85도, 경도 -180~-162)은 원본에서 육지가 아니므로 그 아래 줄로 본다.
    expect(isLand(0, 88)).toBe(true);
    expect(isLand(179, 88)).toBe(true);
    expect(isLand(179, 87)).toBe(true);
    expect(isLand(90, 89)).toBe(true);
  });
});
