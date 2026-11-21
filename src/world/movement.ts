import { HALF_M, isBlockedCell, levelAt, TELESCOPE_POS } from './terrain';

/** 걷는 속도(P3). */
export const WALK_SPEED_MPS = 3;
/** 한 번에 오를 수 있는 단 수. 내려가는 것은 제한이 없다. */
export const MAX_STEP_LEVELS = 1;
/** 이 거리 안이면 망원경을 볼 수 있다. */
export const TELESCOPE_REACH_M = 2.5;
/** 망원경 둘레에서 들어갈 수 없는 반지름. */
export const TELESCOPE_BLOCK_M = 1.0;
/** 몸의 반지름. 중심 둘레 네 점(x ± r, z ± r)이 모두 들어갈 수 있어야 한다. */
export const WALKER_RADIUS_M = 0.3;

const EDGE_MARGIN_M = 0.3;
/** 한 번에 걷는 최대 시간. 0.3 m 라서 한 칸(1 m)을 건너뛰지 못한다. */
const SUBSTEP_MS = 100;

export interface Walker {
  x: number;
  z: number;
}

/** forward, strafe 는 −1~1. 앞은 azDeg 방향, strafe 양수는 오른쪽. */
export interface MoveInput {
  forward: number;
  strafe: number;
}

const clampInput = (v: number) => (Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0);
const telescopeDist = (x: number, z: number) => Math.hypot(x - TELESCOPE_POS.x, z - TELESCOPE_POS.z);

/** (fx, fz)에서 (tx, tz)로 한 걸음 들어갈 수 있는가(지형만. 망원경 원은 stepWalker 가 다룬다). 몸 둘레 네 점도 본다. */
function canEnter(fx: number, fz: number, tx: number, tz: number): boolean {
  const limit = HALF_M - EDGE_MARGIN_M;
  if (Math.abs(tx) > limit || Math.abs(tz) > limit) return false;
  // 올라가는 높이는 지금 서 있는 발 밑(몸 둘레 네 점과 중심 중 가장 높은 단)에서 잰다. 절벽을 내려갈 때 아직 위에 걸친 뒤쪽 모서리가 발목을 잡지 않게 한다.
  let from = levelAt(fx, fz);
  for (const ox of [-WALKER_RADIUS_M, WALKER_RADIUS_M]) {
    for (const oz of [-WALKER_RADIUS_M, WALKER_RADIUS_M]) from = Math.max(from, levelAt(fx + ox, fz + oz));
  }
  for (const ox of [-WALKER_RADIUS_M, WALKER_RADIUS_M]) {
    for (const oz of [-WALKER_RADIUS_M, WALKER_RADIUS_M]) {
      const px = tx + ox;
      const pz = tz + oz;
      const to = levelAt(px, pz);
      if (to < 0 || isBlockedCell(px, pz)) return false;
      if (from >= 0 && to - from > MAX_STEP_LEVELS) return false;
    }
  }
  return true;
}

/**
 * 지형 위를 걷는다. 100ms 이하로 나눠 걸으므로 긴 프레임도 벽을 건너뛰지 못한다.
 * 한 축이 막히면 그 축만 멈추고 다른 축은 계속 간다.
 */
export function stepWalker(walker: Walker, input: MoveInput, azDeg: number, dtMs: number): Walker {
  let f = clampInput(input.forward);
  let s = clampInput(input.strafe);
  const len = Math.hypot(f, s);
  if (len > 1) {
    f /= len;
    s /= len;
  }
  if (!Number.isFinite(dtMs) || dtMs <= 0 || (f === 0 && s === 0)) return { x: walker.x, z: walker.z };

  const az = (azDeg * Math.PI) / 180;
  const sin = Math.sin(az);
  const cos = Math.cos(az);
  // 앞 = (sin, −cos), 오른쪽 = (cos, sin)
  const vx = (f * sin + s * cos) * WALK_SPEED_MPS;
  const vz = (-f * cos + s * sin) * WALK_SPEED_MPS;

  let x = walker.x;
  let z = walker.z;
  let left = dtMs;
  while (left > 1e-9) {
    const ms = Math.min(SUBSTEP_MS, left);
    left -= ms;
    const sx = x;
    const sz = z;
    const dx = (vx * ms) / 1000;
    const dz = (vz * ms) / 1000;
    if (canEnter(x, z, x + dx, z)) x += dx;
    if (canEnter(x, z, x, z + dz)) z += dz;
    // 망원경 원 안으로 들어가려 하면 반지름 방향으로 가장자리까지 밀어내 옆으로 미끄러지게 한다.
    const d = telescopeDist(x, z);
    if (d < TELESCOPE_BLOCK_M && d < telescopeDist(sx, sz)) {
      const k = d > 1e-9 ? TELESCOPE_BLOCK_M / d : 0;
      const px = TELESCOPE_POS.x + (x - TELESCOPE_POS.x) * k;
      const pz = TELESCOPE_POS.z + (z - TELESCOPE_POS.z) * k;
      if (k > 0 && canEnter(sx, sz, px, pz)) {
        x = px;
        z = pz;
      } else {
        // 밀어낸 자리로 못 가면 벽처럼 한 축씩 미끄러진다(원 밖에 머무는 축만).
        const startD = telescopeDist(sx, sz);
        const outside = (cx: number, cz: number) => {
          const cd = telescopeDist(cx, cz);
          return cd >= TELESCOPE_BLOCK_M || cd >= startD;
        };
        x = sx;
        z = sz;
        if (canEnter(x, z, sx + dx, z) && outside(sx + dx, z)) x = sx + dx;
        if (canEnter(x, z, x, sz + dz) && outside(x, sz + dz)) z = sz + dz;
      }
    }
  }
  return { x, z };
}

export function nearTelescope(walker: Walker): boolean {
  return telescopeDist(walker.x, walker.z) <= TELESCOPE_REACH_M;
}
