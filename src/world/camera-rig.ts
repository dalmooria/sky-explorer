import type { View } from '../sky/orientation';
import { EYE_HEIGHT_M } from './character-model';
import type { Walker } from './movement';
import { heightAt } from './terrain';

export type ViewMode = 'walk' | 'sky';
export const WALK_ALT_RANGE = { min: -20, max: 40 } as const;
export const SKY_ALT_RANGE = { min: -10, max: 90 } as const;
export const BOOM_BACK_M = 7;
export const BOOM_UP_M = 1.6;
export const CAMERA_CLEARANCE_M = 0.4;
/** 붐 길이를 찾는 간격과, 마지막 경계를 좁히는 횟수. */
const BOOM_SCAN_M = 0.05;
const BOOM_REFINE = 14;
/** 걷기 카메라가 캐릭터에 이보다 가까우면 캐릭터를 그리지 않는다. */
export const HIDE_BOOM_M = 1.5;

export interface CameraPose {
  position: [number, number, number];
  view: View;
  /** cameraPose 가 실제로 쓴 붐의 수평 길이(m). 눈 자리(하늘 보기)면 0. 손으로 만든 자세에는 없을 수 있다. */
  boomM?: number;
}

const DEG = Math.PI / 180;
const smooth = (t: number) => t * t * (3 - 2 * t);

/** 캐릭터를 그려야 하는가: 눈높이에 가깝거나(blend) 카메라가 몸에 너무 가까우면 숨긴다. */
export function characterHidden(pose: Pick<CameraPose, 'boomM'>, blend: number, hideBlend: number): boolean {
  return blend >= hideBlend || (pose.boomM ?? Infinity) < HIDE_BOOM_M;
}

/**
 * blend 0 = 걷기 시점(캐릭터 뒤 위), 1 = 하늘 보기(캐릭터 눈). 사이는 부드럽게 잇는다.
 * 카메라는 지형 밖으로 나가도 된다(밖은 높이 0 의 바닥). 지면 위 0.4 m 를 지키려는 때만 붐을 줄이고,
 * 캐릭터에서 바깥으로 0.05 m 간격으로 훑어 처음 막히는 곳에서 멈추고 그 경계는 이분법으로 좁히므로, 걸을 때 길이가 부드럽게 변한다.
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
  const at = (len: number): [number, number, number] => {
    const s = back > 0 ? len / back : 0;
    return [walker.x + bx * len, eyeY + up * s, walker.z + bz * len];
  };
  const clear = (len: number) => {
    const [x, y, z] = at(len);
    return y >= heightAt(x, z) + CAMERA_CLEARANCE_M;
  };

  // 눈 자리(len 0)에서 바깥으로 훑어 처음 막히는 곳 직전까지 쓴다. 눈은 자기 칸 지형 1.6 m 위라 늘 안전하다.
  let ok = 0;
  let blocked = -1;
  for (let len = BOOM_SCAN_M; len < back + BOOM_SCAN_M / 2; len += BOOM_SCAN_M) {
    const l = Math.min(len, back);
    if (clear(l)) {
      ok = l;
      if (l >= back) break;
    } else {
      blocked = l;
      break;
    }
  }
  if (blocked >= 0) {
    let lo = ok;
    let hi = blocked;
    for (let i = 0; i < BOOM_REFINE; i++) {
      const mid = (lo + hi) / 2;
      if (clear(mid)) lo = mid;
      else hi = mid;
    }
    ok = lo;
  }
  return { position: at(ok), view, boomM: ok };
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
