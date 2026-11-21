import { describe, expect, it } from 'vitest';
import { rasterizeLand } from './build-world-map.mjs';

const poly = (...rings) => ({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: rings } }] });
const rect = (lon0, lat0, lon1, lat1) => [[lon0, lat0], [lon1, lat0], [lon1, lat1], [lon0, lat1], [lon0, lat0]];
/** 칸 (col, row)가 1인가 */
const bit = (rowsHex, col, row) => ((BigInt('0x' + rowsHex[row]) >> BigInt(179 - col)) & 1n) === 1n;
const colOf = (lon) => Math.floor((lon + 180) / 2);
const rowOf = (lat) => Math.floor((90 - lat) / 2);

describe('rasterizeLand', () => {
  it('makes 90 rows of 45 hex digits', () => {
    const rows = rasterizeLand(poly(rect(0, 0, 10, 10)));
    expect(rows).toHaveLength(90);
    for (const r of rows) expect(r).toMatch(/^[0-9a-f]{45}$/);
  });

  it('marks cells whose centre is inside a polygon', () => {
    const rows = rasterizeLand(poly(rect(0, 0, 10, 10)));
    let count = 0;
    for (let r = 0; r < 90; r++) for (let c = 0; c < 180; c++) if (bit(rows, c, r)) count++;
    expect(count).toBe(25);
    expect(bit(rows, colOf(1), rowOf(9))).toBe(true);
    expect(bit(rows, colOf(9), rowOf(1))).toBe(true);
    expect(bit(rows, colOf(11), rowOf(5))).toBe(false);
    expect(bit(rows, colOf(5), rowOf(11))).toBe(false);
    expect(bit(rows, colOf(-1), rowOf(5))).toBe(false);
  });

  it('leaves cells inside a hole as sea', () => {
    const rows = rasterizeLand(poly(rect(0, 0, 20, 20), rect(6, 6, 14, 14)));
    expect(bit(rows, colOf(3), rowOf(3))).toBe(true);
    expect(bit(rows, colOf(10), rowOf(10))).toBe(false);
    expect(bit(rows, colOf(7), rowOf(7))).toBe(false);
    expect(bit(rows, colOf(17), rowOf(17))).toBe(true);
  });

  it('paints both end columns for a polygon across 180 degrees', () => {
    // 179~180 and -180~-179 pieces (as Natural Earth splits them) and a ring running past 180
    const split = { type: 'FeatureCollection', features: [
      { type: 'Feature', geometry: { type: 'Polygon', coordinates: [rect(170, 0, 180, 10)] } },
      { type: 'Feature', geometry: { type: 'Polygon', coordinates: [rect(-180, 0, -170, 10)] } },
    ] };
    const a = rasterizeLand(split);
    expect(bit(a, 179, rowOf(5))).toBe(true);
    expect(bit(a, 0, rowOf(5))).toBe(true);
    const over = rasterizeLand(poly(rect(170, 0, 190, 10)));
    expect(bit(over, 179, rowOf(5))).toBe(true);
    expect(bit(over, 0, rowOf(5))).toBe(true);
    expect(bit(over, 4, rowOf(5))).toBe(true); // centre -171 = 189
    expect(bit(over, 5, rowOf(5))).toBe(false); // centre -169 = 191
  });

  it('handles MultiPolygon', () => {
    const g = { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: [[rect(0, 0, 10, 10)], [rect(50, 50, 60, 60)]] } }] };
    const rows = rasterizeLand(g);
    expect(bit(rows, colOf(5), rowOf(5))).toBe(true);
    expect(bit(rows, colOf(55), rowOf(55))).toBe(true);
  });
});
