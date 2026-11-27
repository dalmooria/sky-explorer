import type { Explorer } from './explorer';

/** 나침반을 누르면 북쪽으로 도는 시간. */
export const FACE_NORTH_MS = 600;

const wrap360 = (deg: number) => ((deg % 360) + 360) % 360;

/** 방위 azDeg 에서 북(0°)까지 가까운 쪽으로 도는 각(도, −180 ~ 180). 정확히 남(180°)이면 −180(동쪽을 지나)으로 정한다. */
export function northDelta(azDeg: number): number {
  const a = wrap360(azDeg);
  if (a === 0) return 0;
  return a > 180 ? 360 - a : -a;
}

/** 빨리 시작해 천천히 멈춘다(ease-out, 세제곱). */
const easeOut = (p: number) => 1 - (1 - p) ** 3;

export interface FaceNorthDeps {
  explorer: Pick<Explorer, 'state' | 'setView'>;
  /** 그리기 루프의 프레임마다 dtMs 와 함께 부른다(장면의 onBeforeRender). 푸는 함수를 돌려준다. */
  onFrame(listener: (dtMs: number) => void): () => void;
  reducedMotion(): boolean;
  /** true 면 돌지 않는다(시선이 잠긴 같은 대상 하늘 비교). */
  blocked?(): boolean;
}

export interface FaceNorth {
  /** 북쪽으로 돌기 시작한다. 이미 북(반올림해 0°)이면 아무것도 하지 않는다. 고도, 시야각, 보기 방식은 그대로. */
  start(): void;
  running(): boolean;
  destroy(): void;
}

/**
 * 나침반의 "북쪽 보기": explorer.setView 로 방위만 북쪽으로 돌린다. 시간은 프레임의 dtMs 로 잰다.
 * 도는 중에 시선이 이 모듈이 넣은 값과 달라지면(끌기, 방향키, 보기 방식 바꾸기, 다른 곳의 setView) 그 자리에서 그만둔다.
 */
export function createFaceNorth(deps: FaceNorthDeps): FaceNorth {
  const { explorer } = deps;
  let anim: { from: number; delta: number; elapsed: number } | null = null;
  /** 마지막으로 넣은 시선(explorer 가 감싸고 자른 값). 다음 프레임에 이것과 다르면 사용자가 움직인 것이다. */
  let placed: { azDeg: number; altDeg: number; fovDeg: number; mode: string } | null = null;

  const put = (azDeg: number) => {
    const s = explorer.state();
    explorer.setView({ azDeg, altDeg: s.view.altDeg, fovDeg: s.view.fovDeg }, s.mode);
    const after = explorer.state();
    placed = { ...after.view, mode: after.mode };
  };
  const stop = () => {
    anim = null;
    placed = null;
  };
  const moved = () => {
    const s = explorer.state();
    return !placed || s.mode !== placed.mode || s.view.azDeg !== placed.azDeg || s.view.altDeg !== placed.altDeg || s.view.fovDeg !== placed.fovDeg;
  };

  const unsubscribe = deps.onFrame((dtMs) => {
    if (!anim) return;
    if (moved()) {
      stop();
      return;
    }
    anim.elapsed += Number.isFinite(dtMs) ? Math.max(0, dtMs) : 0;
    const p = Math.min(1, anim.elapsed / FACE_NORTH_MS);
    if (p >= 1) {
      put(0);
      stop();
      return;
    }
    put(anim.from + anim.delta * easeOut(p));
  });

  return {
    start() {
      if (deps.blocked?.()) return;
      const az = wrap360(explorer.state().view.azDeg);
      if (Math.round(az) % 360 === 0) return;
      stop();
      if (deps.reducedMotion()) {
        put(0);
        stop();
        return;
      }
      anim = { from: az, delta: northDelta(az), elapsed: 0 };
      placed = { ...explorer.state().view, mode: explorer.state().mode };
    },
    running: () => anim !== null,
    destroy() {
      stop();
      unsubscribe();
    },
  };
}
