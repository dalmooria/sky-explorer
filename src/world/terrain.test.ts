import { describe, expect, test } from 'vitest';
import { PALETTES } from './palette';
import { SURFACE_ROWS, TERRAIN_ROWS } from './terrain-map';
import {
  buildTerrainGeometry,
  BACKDROP_RADIUS_M,
  decorCells,
  heightAt,
  isBlockedCell,
  levelAt,
  SITE,
  surfaceAt,
  TELESCOPE_POS,
} from './terrain';
import { Color } from 'three';

const N = 48;
const lv = (r: number, c: number) => Number(TERRAIN_ROWS[r][c]);
const sf = (r: number, c: number) => SURFACE_ROWS[r][c];
const inSite = (r: number, c: number) => r >= 20 && r < 28 && c >= 20 && c < 28;

function reach(from: [number, number], blocked = true): Set<number> {
  const seen = new Set<number>([from[0] * N + from[1]]);
  const queue: [number, number][] = [from];
  while (queue.length) {
    const [r, c] = queue.shift()!;
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const rr = r + dr;
      const cc = c + dc;
      if (rr < 0 || cc < 0 || rr >= N || cc >= N) continue;
      if (seen.has(rr * N + cc)) continue;
      if (blocked && sf(rr, cc) === 'd') continue;
      if (lv(rr, cc) - lv(r, c) > 1) continue;
      seen.add(rr * N + cc);
      queue.push([rr, cc]);
    }
  }
  return seen;
}

describe('terrain maps', () => {
  test('크기와 글자', () => {
    expect(TERRAIN_ROWS).toHaveLength(N);
    expect(SURFACE_ROWS).toHaveLength(N);
    for (const row of TERRAIN_ROWS) expect(row).toMatch(/^[0-4]{48}$/);
    for (const row of SURFACE_ROWS) expect(row).toMatch(/^[.pwd]{48}$/);
  });

  test('관측 터', () => {
    for (let r = 20; r < 28; r++) {
      for (let c = 20; c < 28; c++) {
        expect(lv(r, c)).toBe(4);
        expect('.p').toContain(sf(r, c));
      }
    }
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) expect(lv(r, c)).toBeLessThanOrEqual(4);
  });

  test('걸을 수 있음: 70% 이상 닿는다', () => {
    const seen = reach([24, 24]);
    expect(seen.size / (N * N)).toBeGreaterThanOrEqual(0.7);
  });

  test('갇히지 않음: 닿는 모든 칸에서 관측 터로 돌아온다', () => {
    const seen = reach([24, 24]);
    for (const k of seen) {
      const back = reach([Math.floor(k / N), k % N]);
      expect(back.has(24 * N + 24)).toBe(true);
    }
  });

  test('손으로 만든 모양', () => {
    const levels = new Set(TERRAIN_ROWS.join('').split(''));
    expect(levels.size).toBeGreaterThanOrEqual(4);
    const lr = (a: readonly string[]) => a.map((s) => s.split('').reverse().join(''));
    expect(lr(TERRAIN_ROWS)).not.toEqual([...TERRAIN_ROWS]);
    expect([...TERRAIN_ROWS].reverse()).not.toEqual([...TERRAIN_ROWS]);
    // 길: 관측 터에서 남쪽 끝까지 이어진다.
    const path = new Set<number>();
    const q: [number, number][] = [];
    for (let k = 20; k < 28; k++) for (let r = 20; r < 28; r++) if (sf(r, k) === 'p') { q.push([r, k]); path.add(r * N + k); }
    let southEnd = false;
    while (q.length) {
      const [r, k] = q.pop()!;
      if (r === N - 1) southEnd = true;
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const rr = r + dr, cc = k + dc;
        if (rr < 0 || cc < 0 || rr >= N || cc >= N || path.has(rr * N + cc) || sf(rr, cc) !== 'p') continue;
        path.add(rr * N + cc);
        q.push([rr, cc]);
      }
    }
    expect(southEnd).toBe(true);
    // 물은 단 0에만, 둔덕은 북동쪽 단 3 이하.
    let water = 0;
    for (let r = 0; r < N; r++) for (let k = 0; k < N; k++) if (sf(r, k) === 'w') { water++; expect(lv(r, k)).toBe(0); }
    expect(water).toBeGreaterThan(0);
    // 둔덕: 북동쪽 블록은 단 3 이하이고 단 3 칸이 있다.
    let moundMax = 0;
    for (let r = 4; r < 16; r++) for (let k = 32; k < 45; k++) moundMax = Math.max(moundMax, lv(r, k));
    expect(moundMax).toBe(3);
  });

  test('장식', () => {
    let d = 0;
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        if (sf(r, c) === 'd') {
          d++;
          expect(inSite(r, c)).toBe(false);
        }
      }
    }
    expect(d).toBeGreaterThanOrEqual(12);
    expect(d).toBeLessThanOrEqual(40);
    expect(decorCells()).toHaveLength(d);
    for (const p of decorCells()) {
      expect(surfaceAt(p.x, p.z)).toBe('decor');
      expect(isBlockedCell(p.x, p.z)).toBe(true);
    }
  });

  test('좌표', () => {
    expect(levelAt(0, 0)).toBe(4);
    expect(levelAt(-23.5, -23.5)).toBe(lv(0, 0));
    expect(levelAt(23.5, 23.5)).toBe(lv(47, 47));
    expect(levelAt(24.1, 0)).toBe(-1);
    expect(levelAt(0, -24.1)).toBe(-1);
    expect(heightAt(0, 0)).toBe(2);
    expect(heightAt(100, 0)).toBe(0);
    expect(surfaceAt(100, 0)).toBe('ground');
    expect(SITE.level).toBe(4);
  });

  test('방위: 비대칭 특징에 묶는다', () => {
    // 북동쪽 둔덕(줄 10, 열 37): x = 13.5, z = -13.5
    expect(levelAt(13.5, -13.5)).toBe(3);
    expect(levelAt(13.5, 13.5)).not.toBe(3); // 남동쪽
    expect(levelAt(-13.5, -13.5)).not.toBe(3); // 북서쪽
    // 남서쪽 못(줄 35, 열 7): x = -16.5, z = 11.5
    expect(surfaceAt(-16.5, 11.5)).toBe('water');
    expect(levelAt(-16.5, 11.5)).toBe(0);
    expect(surfaceAt(16.5, 11.5)).not.toBe('water');
    expect(surfaceAt(-16.5, -11.5)).not.toBe('water');
    // 관측 터 남쪽의 길(줄 44, 열 23): x = -0.5, z = 20.5
    expect(surfaceAt(-0.5, 20.5)).toBe('path');
    expect(surfaceAt(-0.5, -20.5)).not.toBe('path');
    expect(surfaceAt(0.5, 20.5)).toBe('path');
    // 장식 칸(줄 8, 열 24): x = 0.5, z = -15.5
    expect(surfaceAt(0.5, -15.5)).toBe('decor');
    expect(surfaceAt(0.5, 15.5)).not.toBe('decor');
  });

  test('망원경 자리', () => {
    expect(Math.abs(TELESCOPE_POS.x)).toBeLessThanOrEqual(4);
    expect(Math.abs(TELESCOPE_POS.z)).toBeLessThanOrEqual(4);
    expect(levelAt(TELESCOPE_POS.x, TELESCOPE_POS.z)).toBe(4);
    expect(surfaceAt(TELESCOPE_POS.x, TELESCOPE_POS.z)).not.toBe('decor');
  });
});

describe('terrain geometry', () => {
  const palette = PALETTES.temperate;
  const geo = buildTerrainGeometry(palette);
  const pos = geo.getAttribute('position');
  const col = geo.getAttribute('color');

  test('삼각형 수', () => {
    expect(pos.count / 3).toBeLessThanOrEqual(12000);
    expect(pos.count % 3).toBe(0);
  });

  test('꼭짓점 색 속성', () => {
    expect(col).toBeDefined();
    expect(col.count).toBe(pos.count);
  });

  test('둘레의 바닥 (P20)', () => {
    const want = new Color(palette.backdrop).convertSRGBToLinear();
    let found = 0;
    let maxR = 0;
    for (let i = 0; i < pos.count; i += 3) {
      const same =
        Math.abs(col.getX(i) - want.r) < 1e-5 && Math.abs(col.getY(i) - want.g) < 1e-5 && Math.abs(col.getZ(i) - want.b) < 1e-5;
      if (!same) continue;
      found++;
      for (let k = 0; k < 3; k++) {
        expect(pos.getY(i + k)).toBeCloseTo(0, 9);
        maxR = Math.max(maxR, Math.hypot(pos.getX(i + k), pos.getZ(i + k)));
      }
    }
    expect(found).toBeGreaterThan(0);
    expect(maxR).toBeCloseTo(BACKDROP_RADIUS_M, 3);
  });

  test('윗면의 색', () => {
    const lin = (h: number) => new Color(h).convertSRGBToLinear();
    const near = (i: number, h: number) => {
      const c = lin(h);
      return Math.abs(col.getX(i) - c.r) < 1e-5 && Math.abs(col.getY(i) - c.g) < 1e-5 && Math.abs(col.getZ(i) - c.b) < 1e-5;
    };
    const checked = new Set<string>();
    for (let i = 0; i < pos.count; i += 3) {
      const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
      const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
      const y0 = pos.getY(i);
      const flat = y0 === pos.getY(i + 1) && y0 === pos.getY(i + 2);
      if (!flat || Math.abs(cx) >= 24 || Math.abs(cz) >= 24) continue;
      if (Math.abs(y0 - heightAt(cx, cz)) > 1e-9) continue;
      const s = surfaceAt(cx, cz);
      const expected = s === 'path' ? palette.path : s === 'water' ? palette.water : palette.top;
      expect(near(i, expected)).toBe(true);
      checked.add(s);
    }
    expect(checked.has('ground')).toBe(true);
    expect(checked.has('path')).toBe(true);
    expect(checked.has('water')).toBe(true);
    expect(checked.has('decor')).toBe(true);
  });

  test('윗면과 바닥은 위를 본다', () => {
    let upFlat = 0;
    for (let i = 0; i < pos.count; i += 3) {
      const a = [pos.getX(i), pos.getY(i), pos.getZ(i)];
      const b = [pos.getX(i + 1), pos.getY(i + 1), pos.getZ(i + 1)];
      const c = [pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2)];
      const e1 = b.map((v, k) => v - a[k]);
      const e2 = c.map((v, k) => v - a[k]);
      const ny = e1[2] * e2[0] - e1[0] * e2[2];
      if (a[1] === b[1] && b[1] === c[1]) {
        expect(ny).toBeGreaterThan(0);
        upFlat++;
      }
    }
    expect(upFlat).toBeGreaterThan(0);
  });

  test('둔덕 윗면 꼭짓점이 기대한 자리에 있다', () => {
    // 줄 10, 열 37 칸의 북서쪽 모서리: x = 13, z = -14, 단 3 → y = 1.5
    let found = false;
    for (let i = 0; i < pos.count; i++) {
      if (pos.getX(i) === 13 && pos.getZ(i) === -14 && pos.getY(i) === 1.5) found = true;
    }
    expect(found).toBe(true);
  });

  test('옆면의 법선은 수평이고 높은 칸에서 낮은 이웃 쪽(바깥)을 향한다', () => {
    let sides = 0;
    for (let i = 0; i < pos.count; i += 3) {
      const a = [pos.getX(i), pos.getY(i), pos.getZ(i)];
      const b = [pos.getX(i + 1), pos.getY(i + 1), pos.getZ(i + 1)];
      const c = [pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2)];
      if (a[1] === b[1] && b[1] === c[1]) continue;
      const e1 = b.map((v, k) => v - a[k]);
      const e2 = c.map((v, k) => v - a[k]);
      const nx = e1[1] * e2[2] - e1[2] * e2[1];
      const ny = e1[2] * e2[0] - e1[0] * e2[2];
      const nz = e1[0] * e2[1] - e1[1] * e2[0];
      expect(ny).toBeCloseTo(0, 9);
      const len = Math.hypot(nx, nz);
      expect(len).toBeGreaterThan(0);
      const cx = (a[0] + b[0] + c[0]) / 3;
      const cy = (a[1] + b[1] + c[1]) / 3;
      const cz = (a[2] + b[2] + c[2]) / 3;
      const e = 0.01;
      const out = [cx + (nx / len) * e, cz + (nz / len) * e];
      const inn = [cx - (nx / len) * e, cz - (nz / len) * e];
      expect(heightAt(out[0], out[1])).toBeLessThan(cy);
      expect(heightAt(inn[0], inn[1])).toBeGreaterThan(cy);
      sides++;
    }
    expect(sides).toBeGreaterThan(0);
  });

  test('기후대는 색만 바꾼다', () => {
    const base = Array.from(pos.array);
    for (const p of Object.values(PALETTES)) {
      expect(Array.from(buildTerrainGeometry(p).getAttribute('position').array)).toEqual(base);
    }
  });

  test('방위: 북쪽 줄 z = -24, 서쪽 열 x = -24', () => {
    let minZ = Infinity;
    let minX = Infinity;
    for (let i = 0; i < pos.count; i++) {
      if (Math.hypot(pos.getX(i), pos.getZ(i)) > 40) continue;
      minZ = Math.min(minZ, pos.getZ(i));
      minX = Math.min(minX, pos.getX(i));
    }
    expect(minZ).toBe(-24);
    expect(minX).toBe(-24);
  });
});
