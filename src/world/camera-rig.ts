import type { View } from '../sky/orientation';
import { EYE_HEIGHT_M } from './character-model';
import type { Walker } from './movement';
import { heightAt, levelAt } from './terrain';

export type ViewMode = 'walk' | 'sky';
export const WALK_ALT_RANGE = { min: -20, max: 40 } as const;
export const SKY_ALT_RANGE = { min: -10, max: 90 } as const;
export const BOOM_BACK_M = 6.5;
export const BOOM_UP_M = 2;
export const CAMERA_CLEARANCE_M = 0.4;
/** 붐을 줄여 가는 간격. */
const BOOM_SHRINK_M = 0.5;

export interface CameraPose {
  position: [number, number, number];
  view: View;
}

const DEG = Math.PI / 180;
const smooth = (t: number) => t * t * (3 - 2 * t);

/**
 * blend 0 = 걷기 시점(캐릭터 뒤 위), 1 = 하늘 보기(캐릭터 눈). 사이는 부드럽게 잇는다.
 * 어느 blend 에서도 카메라는 지형 안이고 지형에서 0.4 m 이상 떠 있다.
 */
export function cameraPose(walker: Walker, view: View, blend: number): CameraPose {
  const b = Number.isFinite(blend) ? Math.max(0, Math.min(1, blend)) : 0;
  const k = smooth(b);
  const feetY = heightAt(walker.x, walker.z);
  const eyeY = feetY + EYE_HEIGHT_M;
  const az = view.azDeg * DEG;
  // 방위 반대쪽 = (−sin, +cos)
  const back = BOOM_BACK_M * (1 - k);
  const up = (BOOM_UP_M - EYE_HEIGHT_M) * (1 - k); // 눈에서 위로 올라간 만큼
  const bx = -Math.sin(az);
  const bz = Math.cos(az);

  for (let len = back; ; len = Math.max(0, len - BOOM_SHRINK_M)) {
    const s = back > 0 ? len / back : 0;
    const x = walker.x + bx * len;
    const z = walker.z + bz * len;
    const y = eyeY + up * s;
    // len === 0 은 캐릭터의 눈 자리다. 눈은 자기 칸 지형에서 1.6 m 위라 늘 안전하므로 마지막 보루로 무조건 받는다.
    if ((levelAt(x, z) >= 0 && y >= heightAt(x, z) + CAMERA_CLEARANCE_M) || len === 0) {
      return { position: [x, y, z], view };
    }
  }
}

/** 카메라에서 본 점의 정규 화면 좌표(−1~1, 위가 +). 카메라 뒤면 null. fovDeg 는 세로 시야각. */
export function projectPoint(
  pose: CameraPose,
  aspect: number,
  point: [number, number, number],
): { x: number; y: number } | null {
  const az = pose.view.azDeg * DEG;
  const alt = pose.view.altDeg * DEG;
  const fwd = [Math.cos(alt) * Math.sin(az), Math.sin(alt), -Math.cos(alt) * Math.cos(az)];
  const right = [Math.cos(az), 0, Math.sin(az)];
  const upv = [-Math.sin(alt) * Math.sin(az), Math.cos(alt), Math.sin(alt) * Math.cos(az)];
  const d = [point[0] - pose.position[0], point[1] - pose.position[1], point[2] - pose.position[2]];
  const dot = (a: number[], c: number[]) => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
  const zc = dot(d, fwd);
  if (zc <= 1e-9) return null;
  const t = Math.tan((pose.view.fovDeg * DEG) / 2);
  return { x: dot(d, right) / (zc * t * aspect), y: dot(d, upv) / (zc * t) };
}
