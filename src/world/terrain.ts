import * as THREE from 'three';
import type { Palette } from './palette';
import { SURFACE_ROWS, TERRAIN_ROWS } from './terrain-map';

/**
 * 손으로 만든 블록 지형. 장면 좌표: 북 = −Z, 동 = +X, 위 = +Y.
 * 칸 (줄 r, 열 c)은 z ∈ [−24 + r, −23 + r), x ∈ [−24 + c, −23 + c) 를 덮는다.
 * 단 L 의 윗면 높이는 L × 0.5 m.
 */

export const TERRAIN_SIZE = 48;
export const BLOCK_M = 1;
export const STEP_M = 0.5;
export const HALF_M = 24;
export const BACKDROP_RADIUS_M = 600;

export type Surface = 'ground' | 'path' | 'water' | 'decor';

export const SITE = { x: 0, z: 0, level: 4 } as const;
/** P6: 망원경은 관측 터의 남동쪽에 선다. */
export const TELESCOPE_POS = { x: 1.5, z: 3 } as const;

const LEVELS: number[][] = TERRAIN_ROWS.map((row) => Array.from(row, (ch) => Number(ch)));
const SURFACE_OF: Record<string, Surface> = { '.': 'ground', p: 'path', w: 'water', d: 'decor' };

function cellOf(x: number, z: number): { r: number; c: number } | null {
  const c = Math.floor(x + HALF_M);
  const r = Math.floor(z + HALF_M);
  if (!(c >= 0 && c < TERRAIN_SIZE && r >= 0 && r < TERRAIN_SIZE)) return null;
  return { r, c };
}

/** 장면 좌표의 x, z 가 든 칸의 단 수. 지형 밖은 -1. */
export function levelAt(x: number, z: number): number {
  const cell = cellOf(x, z);
  return cell ? LEVELS[cell.r][cell.c] : -1;
}

/** 단 수 × 0.5. 지형 밖은 0. */
export function heightAt(x: number, z: number): number {
  const level = levelAt(x, z);
  return level < 0 ? 0 : level * STEP_M;
}

export function surfaceAt(x: number, z: number): Surface {
  const cell = cellOf(x, z);
  return cell ? SURFACE_OF[SURFACE_ROWS[cell.r][cell.c]] : 'ground';
}

/** 걸어 들어갈 수 없는 칸(장식). 망원경은 movement.ts 가 따로 막는다. */
export function isBlockedCell(x: number, z: number): boolean {
  return surfaceAt(x, z) === 'decor';
}

/** 장식이 놓이는 칸의 중심 좌표. 기후대와 무관하다. */
export function decorCells(): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  for (let r = 0; r < TERRAIN_SIZE; r++) {
    for (let c = 0; c < TERRAIN_SIZE; c++) {
      if (SURFACE_ROWS[r][c] === 'd') out.push({ x: -HALF_M + c + 0.5, z: -HALF_M + r + 0.5 });
    }
  }
  return out;
}

const BACKDROP_SEGMENTS = 64; // 8의 배수라서 정사각형의 모서리 방향이 꼭짓점에 든다.

/** 팔레트(sRGB)에서 지형 하나를 합친 지오메트리를 만든다. 위치는 기후대와 무관하다. */
export function buildTerrainGeometry(palette: Palette): THREE.BufferGeometry {
  const lin = (hex: number) => new THREE.Color(hex) // 생성자가 이미 sRGB 를 선형으로 바꾼다;
  const topColor = lin(palette.top);
  const pathColor = lin(palette.path);
  const waterColor = lin(palette.water);
  const sideColor = lin(palette.side);
  const backdropColor = lin(palette.backdrop);

  const positions: number[] = [];
  const colors: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[], color: THREE.Color) => {
    for (const p of [a, b, c, a, c, d]) {
      positions.push(p[0], p[1], p[2]);
      colors.push(color.r, color.g, color.b);
    }
  };

  const n = TERRAIN_SIZE;
  const topOf = (r: number, c: number) =>
    r < 0 || c < 0 || r >= n || c >= n ? -1 : LEVELS[r][c] * STEP_M;

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const y = LEVELS[r][c] * STEP_M;
      const x0 = -HALF_M + c * BLOCK_M;
      const x1 = x0 + BLOCK_M;
      const z0 = -HALF_M + r * BLOCK_M;
      const z1 = z0 + BLOCK_M;
      const s = SURFACE_ROWS[r][c];
      const color = s === 'p' ? pathColor : s === 'w' ? waterColor : topColor;
      // 반시계 방향이 바깥을 본다.
      quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], color);

      // 옆면은 이웃보다 높을 때만. 지형 밖(바닥 높이 0)과도 비교한다.
      const lowOf = (rr: number, cc: number) => Math.max(0, topOf(rr, cc));
      const sz1 = lowOf(r + 1, c);
      if (y > sz1) quad([x0, sz1, z1], [x1, sz1, z1], [x1, y, z1], [x0, y, z1], sideColor); // +Z
      const sz0 = lowOf(r - 1, c);
      if (y > sz0) quad([x1, sz0, z0], [x0, sz0, z0], [x0, y, z0], [x1, y, z0], sideColor); // −Z
      const sx1 = lowOf(r, c + 1);
      if (y > sx1) quad([x1, sx1, z1], [x1, sx1, z0], [x1, y, z0], [x1, y, z1], sideColor); // +X
      const sx0 = lowOf(r, c - 1);
      if (y > sx0) quad([x0, sx0, z0], [x0, sx0, z1], [x0, y, z1], [x0, y, z0], sideColor); // −X
    }
  }

  // 둘레의 바닥: 지형의 정사각형 가장자리부터 반지름 600 m 까지, 높이 0 인 고리.
  // 안쪽을 지형 아래로 겹치지 않게 비워 두어 단 0 의 윗면과 같은 높이에서 깜박이지 않는다.
  const ringPoint = (k: number, radius: number | null): number[] => {
    const a = (k / BACKDROP_SEGMENTS) * Math.PI * 2;
    const dx = Math.sin(a); // a = 0 이 북(−Z)
    const dz = -Math.cos(a);
    const rad = radius ?? HALF_M / Math.max(Math.abs(dx), Math.abs(dz));
    return [dx * rad, 0, dz * rad];
  };
  for (let k = 0; k < BACKDROP_SEGMENTS; k++) {
    const i0 = ringPoint(k, null);
    const i1 = ringPoint(k + 1, null);
    const o0 = ringPoint(k, BACKDROP_RADIUS_M);
    const o1 = ringPoint(k + 1, BACKDROP_RADIUS_M);
    // 위에서 볼 때 반시계가 되도록(시계 방향으로 도는 각도이므로 거꾸로 잇는다).
    quad(i0, i1, o1, o0, backdropColor);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}
