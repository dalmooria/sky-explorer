import type { View } from '../sky/orientation';
import type { SkyScene } from '../sky/sky-scene';
import { cameraPose, characterHidden, type ViewMode } from '../world/camera-rig';
import { nearTelescope, stepWalker, type MoveInput, type Walker } from '../world/movement';
import { SITE } from '../world/terrain';
import { clampAlt, returnAlt, viewModeReducer, type ViewModeState } from '../world/view-mode';

/** 키로 돌 때의 속도. */
export const TURN_DEG_PER_SEC = 90;
/** 걸을 때 몸이 오르내리는 높이. */
export const BOB_M = 0.05;
/** 이 blend 이상이면 눈높이라 캐릭터를 그리지 않는다. */
const HIDE_BLEND = 0.8;
/** 걸음 흔들림의 빠르기(라디안/초). */
const BOB_RAD_PER_SEC = 9;

export interface ExplorerState {
  walker: Walker;
  view: View;
  mode: ViewMode;
  blend: number;
  nearTelescope: boolean;
}

export interface Explorer {
  state(): ExplorerState;
  look(dxPx: number, dyPx: number): void;
  toggleMode(): void;
  setAutoSkyView(on: boolean): void;
  resetWalker(): void;
  /** 모드와 시선을 전환 애니메이션 없이 바로 정한다. 고도는 그 모드의 범위로 자른다. 어둠 적응은 건드리지 않는다. 잠금과 상관없이 동작한다. */
  setView(view: View, mode: ViewMode): void;
  /** 켜면 look() 과 방향키 돌기가 시선을 바꾸지 않는다. setView 는 그대로 동작한다. */
  lockLook(on: boolean): void;
  /** 켜면 toggleMode, 걷기 키에 의한 전환, 자동 전환이 일어나지 않고 걷기 입력은 무시된다. setView 는 그대로 동작한다. */
  setModeLocked(on: boolean): void;
  /** 캐릭터의 자리가 바뀐 프레임마다 부른다. */
  onMove(listener: (walker: { x: number; z: number }) => void): () => void;
  subscribe(listener: (state: ExplorerState) => void): () => void;
  onView(listener: (view: View) => void): () => void;
  destroy(): void;
}

interface Deps {
  scene: Pick<SkyScene, 'setCameraPose' | 'setCharacter' | 'onBeforeRender' | 'setAdaptation'>;
  inputs: { move(): MoveInput; turn?(): number }[];
  onEnterSky?: () => void;
  viewportHeight: () => number;
  reducedMotion: () => boolean;
  initial?: { view: View; mode: ViewMode; autoSkyView: boolean };
}

const wrap360 = (deg: number) => ((deg % 360) + 360) % 360;
const siteCentre = (): Walker => ({ x: SITE.x, z: SITE.z });

export function createExplorer(deps: Deps): Explorer {
  const { scene } = deps;
  const initial = deps.initial ?? { view: { azDeg: 180, altDeg: 0, fovDeg: 70 }, mode: 'walk' as ViewMode, autoSkyView: true };
  let walker = siteCentre();
  let view: View = { ...initial.view };
  let vm: ViewModeState = { mode: initial.mode, blend: initial.mode === 'sky' ? 1 : 0 };
  let autoSkyView = initial.autoSkyView;
  let near = nearTelescope(walker);
  let bobPhase = 0;
  let bobM = 0;
  /** 이동 키를 누른 채 하늘 보기로 바꿨을 때: 모두 뗀 프레임이 올 때까지 이동 입력으로 걷기에 돌아가지 않는다. */
  let holdUntilRelease = false;
  const stateListeners = new Set<(s: ExplorerState) => void>();
  const viewListeners = new Set<(v: View) => void>();
  const moveListeners = new Set<(w: { x: number; z: number }) => void>();
  let lookLocked = false;
  let modeLocked = false;

  const snapshot = (): ExplorerState => ({
    walker: { ...walker },
    view: { ...view },
    mode: vm.mode,
    blend: vm.blend,
    nearTelescope: near,
  });
  const emitState = () => {
    const s = snapshot();
    for (const l of stateListeners) l(s);
  };
  const emitView = () => {
    const v = { ...view };
    for (const l of viewListeners) l(v);
  };
  /** 듣는 함수 하나가 던져도 프레임과 다음 듣는 함수는 계속된다. 부르는 중 해제해도 된다. */
  const emitMove = () => {
    const w = { x: walker.x, z: walker.z };
    for (const l of [...moveListeners]) {
      if (!moveListeners.has(l)) continue;
      try {
        l({ ...w });
      } catch (e) {
        console.error('Explorer.onMove listener failed', e);
      }
    }
  };
  const totalMove = (): MoveInput => {
    let forward = 0;
    let strafe = 0;
    for (const i of deps.inputs) {
      const m = i.move();
      forward += m.forward;
      strafe += m.strafe;
    }
    return { forward: Math.max(-1, Math.min(1, forward)), strafe: Math.max(-1, Math.min(1, strafe)) };
  };
  const totalTurn = () => {
    let t = 0;
    for (const i of deps.inputs) t += i.turn?.() ?? 0;
    return Math.max(-1, Math.min(1, t));
  };

  const apply = () => {
    const pose = cameraPose(walker, view, vm.blend);
    scene.setCharacter({
      x: walker.x,
      z: walker.z,
      headingDeg: view.azDeg,
      bobM,
      visible: !characterHidden(pose, vm.blend, HIDE_BLEND),
    });
    scene.setCameraPose(pose);
  };

  /** 시점 상태를 바꾸고 따라오는 일(고도 제한, 적응 끄기, 알림)을 한곳에서 처리한다. true 면 시선이 바뀌었다. */
  const enter = (next: ViewModeState): boolean => {
    const prev = vm.mode;
    vm = next;
    if (next.mode === prev) return false;
    let viewChanged = false;
    if (next.mode === 'sky') {
      scene.setAdaptation(0);
      deps.onEnterSky?.();
      const alt = clampAlt('sky', view.altDeg);
      if (alt !== view.altDeg) {
        view = { ...view, altDeg: alt };
        viewChanged = true;
      }
    } else {
      const alt = clampAlt('walk', returnAlt(view.altDeg));
      if (alt !== view.altDeg) {
        view = { ...view, altDeg: alt };
        viewChanged = true;
      }
    }
    return viewChanged;
  };

  const frame = (dtMs: number) => {
    const dt = Number.isFinite(dtMs) ? Math.max(0, dtMs) : 0;
    const prevMode = vm.mode;
    const prevNear = near;
    let viewChanged = false;

    const turn = lookLocked ? 0 : totalTurn();
    if (turn !== 0) {
      view = { ...view, azDeg: wrap360(view.azDeg + (turn * TURN_DEG_PER_SEC * dt) / 1000) };
      viewChanged = true;
    }
    const prevWalker = walker;
    const move = modeLocked ? { forward: 0, strafe: 0 } : totalMove();
    const pressed = move.forward !== 0 || move.strafe !== 0;
    if (!pressed) holdUntilRelease = false;
    const moving = pressed && !(holdUntilRelease && vm.mode === 'sky');
    if (moving) {
      if (enter(viewModeReducer(vm, { type: 'move' }))) viewChanged = true;
      walker = stepWalker(walker, move, view.azDeg, dt);
      near = nearTelescope(walker);
    }
    vm = viewModeReducer(vm, { type: 'tick', dtMs: dt, reducedMotion: deps.reducedMotion() });

    if (moving && !deps.reducedMotion()) {
      bobPhase += (BOB_RAD_PER_SEC * dt) / 1000;
      bobM = BOB_M * Math.abs(Math.sin(bobPhase));
    } else {
      bobM = 0;
    }

    apply();
    if (viewChanged) emitView();
    if (vm.mode !== prevMode || near !== prevNear) emitState();
    if (walker.x !== prevWalker.x || walker.z !== prevWalker.z) emitMove();
  };

  const unsubscribeFrame = scene.onBeforeRender(frame);
  apply();

  return {
    state: snapshot,
    look(dxPx, dyPx) {
      if (lookLocked) return;
      const degPerPx = view.fovDeg / Math.max(1, deps.viewportHeight());
      const from = view.altDeg;
      const to = clampAlt(vm.mode, from + dyPx * degPerPx);
      const az = wrap360(view.azDeg - dxPx * degPerPx);
      const prevMode = vm.mode;
      const m = totalMove();
      const changedView = az !== view.azDeg || to !== view.altDeg;
      view = { ...view, azDeg: az, altDeg: to };
      const clamped = enter(
        viewModeReducer(vm, {
          type: 'look',
          fromAltDeg: from,
          toAltDeg: to,
          autoSwitch: autoSkyView && !modeLocked,
          moving: m.forward !== 0 || m.strafe !== 0,
        }),
      );
      apply();
      if (changedView || clamped) emitView();
      if (vm.mode !== prevMode) emitState();
    },
    toggleMode() {
      if (modeLocked) return;
      const prevMode = vm.mode;
      const changed = enter(viewModeReducer(vm, { type: 'toggle' }));
      if (vm.mode === 'sky') {
        const m = totalMove();
        holdUntilRelease = m.forward !== 0 || m.strafe !== 0;
      } else {
        holdUntilRelease = false;
      }
      apply();
      if (changed) emitView();
      if (vm.mode !== prevMode) emitState();
    },
    setAutoSkyView(on) {
      autoSkyView = on;
    },
    resetWalker() {
      const prevNear = near;
      const prevWalker = walker;
      walker = siteCentre();
      near = nearTelescope(walker);
      apply();
      if (near !== prevNear) emitState();
      if (walker.x !== prevWalker.x || walker.z !== prevWalker.z) emitMove();
    },
    setView(next, mode) {
      if (!Number.isFinite(next.azDeg) || !Number.isFinite(next.altDeg) || !Number.isFinite(next.fovDeg)) return;
      const prevMode = vm.mode;
      vm = { mode, blend: mode === 'sky' ? 1 : 0 };
      view = { ...next, azDeg: wrap360(next.azDeg), altDeg: clampAlt(mode, next.altDeg) };
      holdUntilRelease = false;
      apply();
      emitView();
      if (mode !== prevMode) emitState();
    },
    lockLook(on) {
      lookLocked = on;
    },
    setModeLocked(on) {
      modeLocked = on;
    },
    onMove(l) {
      moveListeners.add(l);
      return () => void moveListeners.delete(l);
    },
    subscribe(l) {
      stateListeners.add(l);
      return () => void stateListeners.delete(l);
    },
    onView(l) {
      viewListeners.add(l);
      return () => void viewListeners.delete(l);
    },
    destroy() {
      unsubscribeFrame();
      stateListeners.clear();
      viewListeners.clear();
      moveListeners.clear();
    },
  };
}
