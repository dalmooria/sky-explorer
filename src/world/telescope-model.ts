import type { Box } from './box-mesh';

const LEG = 0x3b3b46;
const BRASS = 0xb8862e;
const TUBE = 0x2f4f7f;
const BAND = 0xd9443a;

/**
 * 삼각대와 경통. 바닥이 y = 0, 높이 1.55 m. 경통은 계단처럼 올라가며 앞(−Z)의 하늘을 비스듬히 본다.
 * 접안부는 뒤(+Z)쪽 낮은 끝에 있다.
 */
export function telescopeBoxes(): Box[] {
  const w = 0.04;
  const boxes: Box[] = [];
  // 삼각대 다리: 밑동은 넓게, 위는 모은다(계단 모양으로 벌어진 다리 흉내).
  for (const [x, z] of [
    [-0.34, -0.2],
    [0.34, -0.2],
    [0, 0.38],
  ]) {
    boxes.push({ min: [x - w, 0, z - w], max: [x + w, 0.45, z + w], color: LEG });
    boxes.push({ min: [x * 0.6 - w, 0.45, z * 0.6 - w], max: [x * 0.6 + w, 0.95, z * 0.6 + w], color: LEG });
  }
  // 받침 머리
  boxes.push({ min: [-0.12, 0.95, -0.12], max: [0.12, 1.08, 0.12], color: BRASS });
  // 경통: 뒤쪽 아래에서 앞쪽 위로 올라가는 네 칸
  for (let i = 0; i < 4; i++) {
    boxes.push({
      min: [-0.07, 1.05 + 0.1 * i, 0.4 - 0.3 * i - 0.3],
      max: [0.07, 1.25 + 0.1 * i, 0.4 - 0.3 * i],
      color: i === 3 ? BAND : TUBE,
    });
  }
  // 접안부
  boxes.push({ min: [-0.04, 0.98, 0.4], max: [0.04, 1.1, 0.5], color: BRASS });
  return boxes;
}
