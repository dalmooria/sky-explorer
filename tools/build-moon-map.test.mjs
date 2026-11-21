import { describe, expect, it } from 'vitest';
import { gridToHex, hexToGrid, luminance, reduceToGrid } from './build-moon-map.mjs';

const rgba = (width, height, pixels) => ({
  width,
  height,
  data: Uint8Array.from(pixels.flatMap(([r, g, b]) => [r, g, b, 255])),
});

describe('moon map reduction', () => {
  it('weights R, G and B as 0.2126, 0.7152 and 0.0722', () => {
    expect(luminance(255, 0, 0)).toBeCloseTo(0.2126 * 255, 6);
    expect(luminance(0, 255, 0)).toBeCloseTo(0.7152 * 255, 6);
    expect(luminance(0, 0, 255)).toBeCloseTo(0.0722 * 255, 6);
    expect(luminance(100, 100, 100)).toBeCloseTo(100, 6);
  });

  it('reduces a 2x2 picture to one cell holding the mean', () => {
    const img = rgba(2, 2, [[0, 0, 0], [100, 100, 100], [200, 200, 200], [100, 100, 100]]);
    expect(Array.from(reduceToGrid(img, 1, 1))).toEqual([100]);
  });

  it('keeps cell positions: column 0 is the left edge, row 0 the top', () => {
    const img = rgba(2, 2, [[10, 10, 10], [20, 20, 20], [30, 30, 30], [40, 40, 40]]);
    expect(Array.from(reduceToGrid(img, 2, 2))).toEqual([10, 20, 30, 40]);
  });

  it('averages by area when pixels do not divide evenly into cells', () => {
    // 3 pixels into 2 cells: cell 0 = (a + b/2) / 1.5, cell 1 = (b/2 + c) / 1.5
    const img = rgba(3, 1, [[0, 0, 0], [90, 90, 90], [180, 180, 180]]);
    expect(Array.from(reduceToGrid(img, 2, 1))).toEqual([30, 150]);
  });

  it('round-trips rows of hex text', () => {
    const grid = Uint8Array.from([0, 15, 16, 255, 7, 128]);
    const rows = gridToHex(grid, 3, 2);
    expect(rows).toEqual(['000f10', 'ff0780']);
    expect(Array.from(hexToGrid(rows, 3, 2))).toEqual(Array.from(grid));
  });

  it('rejects a hex row of the wrong length or with non-hex characters', () => {
    expect(() => hexToGrid(['000f1'], 3, 1)).toThrow();
    expect(() => hexToGrid(['zz0f10'], 3, 1)).toThrow();
    expect(() => hexToGrid(['000f10'], 3, 2)).toThrow();
  });
});
