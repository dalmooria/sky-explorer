import type { Box } from './box-mesh';
import type { Palette } from './palette';
import { decorCells, heightAt } from './terrain';

/** 칸의 좌표로 모양 하나를 고른다(기후대와 무관). */
export const DECOR_SHAPES = 4;
export function decorShapeOf(x: number, z: number): number {
  const ix = Math.floor(x + 24);
  const iz = Math.floor(z + 24);
  const n = ix * 7 + iz * 13 + ix * iz;
  return ((n % DECOR_SHAPES) + DECOR_SHAPES) % DECOR_SHAPES;
}

/**
 * decorCells() 의 칸마다 높이 1.2 m 이하의 상자 묶음을 놓는다.
 * 모양과 자리는 칸 좌표로만 정해지고, 색만 팔레트(decorA, decorB)를 따른다.
 */
export function decorBoxes(palette: Palette): Box[] {
  const a = palette.decorA;
  const b = palette.decorB;
  const boxes: Box[] = [];
  for (const cell of decorCells()) {
    const y = heightAt(cell.x, cell.z);
    const add = (x0: number, z0: number, x1: number, z1: number, h0: number, h1: number, color: number) =>
      boxes.push({
        min: [cell.x + x0, y + h0, cell.z + z0],
        max: [cell.x + x1, y + h1, cell.z + z1],
        color,
      });
    switch (decorShapeOf(cell.x, cell.z)) {
      case 0: // 낮은 덤불 둘
        add(-0.42, -0.32, -0.06, 0.12, 0, 0.55, a);
        add(0.05, -0.1, 0.4, 0.36, 0, 0.4, a);
        break;
      case 1: // 바위 하나와 작은 돌
        add(-0.36, -0.3, 0.3, 0.32, 0, 0.5, b);
        add(-0.14, -0.12, 0.14, 0.14, 0.5, 0.75, b);
        break;
      case 2: // 덤불과 바위
        add(-0.4, -0.36, 0.05, 0.1, 0, 0.6, a);
        add(0.08, 0, 0.42, 0.38, 0, 0.35, b);
        break;
      default: // 키 큰 덤불(줄기와 잎)
        add(-0.1, -0.1, 0.1, 0.1, 0, 0.5, b);
        add(-0.4, -0.4, 0.4, 0.4, 0.5, 1.15, a);
        break;
    }
  }
  return boxes;
}
