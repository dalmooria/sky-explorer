import type { MoveInput } from '../world/movement';

export const STICK_RADIUS_PX = 56;
export const STICK_DEAD_PX = 6;
export const STICK_ZONE_FRACTION = 0.45;

/** 스틱의 바닥 중심(cx, cy)과 손잡이(kx, ky). 화면(client) 좌표. 손잡이는 반지름 안으로 잘린다. */
export interface StickState {
  cx: number;
  cy: number;
  kx: number;
  ky: number;
}

export interface PointerZones {
  move(): MoveInput;
  stick(): StickState | null;
  onStick(listener: (stick: StickState | null) => void): () => void;
  /** 스틱만 푼다. 진행 중인 시선 끌기는 이어진다. */
  releaseStick(): void;
  release(): void;
  setEnabled(on: boolean): void;
  destroy(): void;
}

interface Deps {
  canvas: HTMLElement;
  stickEnabled: () => boolean;
  onLook: (dxPx: number, dyPx: number) => void;
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  doc?: Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>;
}

/**
 * 캔버스의 포인터를 스틱과 시선 끌기로 나눈다. 손가락·펜이 걷기 시점의 왼쪽 45% 를 누르면 스틱,
 * 그 밖과 마우스는 끌어서 둘러보기. 스틱 하나와 끌기 하나, 최대 두 포인터만 따른다.
 */
export function createPointerZones(deps: Deps): PointerZones {
  const { canvas } = deps;
  const win = deps.win ?? window;
  const doc = deps.doc ?? document;
  const listeners = new Set<(s: StickState | null) => void>();
  let enabled = true;
  let stick: StickState | null = null;
  let stickId: number | null = null;
  let lookId: number | null = null;
  let lastX = 0;
  let lastY = 0;
  let value: MoveInput = { forward: 0, strafe: 0 };

  const notify = () => {
    const s = stick ? { ...stick } : null;
    for (const l of listeners) l(s);
  };
  const capture = (id: number) => {
    try {
      canvas.setPointerCapture?.(id);
    } catch {
      // 잡을 수 없는 포인터
    }
  };
  const uncapture = (id: number) => {
    try {
      canvas.releasePointerCapture?.(id);
    } catch {
      // 이미 놓였음
    }
  };
  const endStick = () => {
    if (stickId === null) return;
    uncapture(stickId);
    stickId = null;
    stick = null;
    value = { forward: 0, strafe: 0 };
    notify();
  };
  const endLook = () => {
    if (lookId === null) return;
    uncapture(lookId);
    lookId = null;
  };

  const onDown = (e: Event) => {
    const p = e as PointerEvent;
    if (!enabled || p.pointerId === stickId || p.pointerId === lookId) return;
    const left = canvas.getBoundingClientRect?.().left ?? 0;
    const inZone = p.clientX - left < canvas.clientWidth * STICK_ZONE_FRACTION;
    if (p.pointerType !== 'mouse' && stickId === null && inZone && deps.stickEnabled()) {
      stickId = p.pointerId;
      stick = { cx: p.clientX, cy: p.clientY, kx: p.clientX, ky: p.clientY };
      value = { forward: 0, strafe: 0 };
      capture(p.pointerId);
      notify();
    } else if (lookId === null) {
      lookId = p.pointerId;
      lastX = p.clientX;
      lastY = p.clientY;
      capture(p.pointerId);
    }
  };
  const onMove = (e: Event) => {
    const p = e as PointerEvent;
    if (p.pointerId === stickId && stick) {
      let dx = p.clientX - stick.cx;
      let dy = p.clientY - stick.cy;
      const len = Math.hypot(dx, dy);
      if (len > STICK_RADIUS_PX) {
        dx = (dx / len) * STICK_RADIUS_PX;
        dy = (dy / len) * STICK_RADIUS_PX;
      }
      stick = { cx: stick.cx, cy: stick.cy, kx: stick.cx + dx, ky: stick.cy + dy };
      value =
        len <= STICK_DEAD_PX
          ? { forward: 0, strafe: 0 }
          : { forward: -dy / STICK_RADIUS_PX || 0, strafe: dx / STICK_RADIUS_PX || 0 };
      notify();
    } else if (p.pointerId === lookId) {
      const dx = p.clientX - lastX;
      const dy = p.clientY - lastY;
      lastX = p.clientX;
      lastY = p.clientY;
      deps.onLook(dx, dy);
    }
  };
  const onEnd = (e: Event) => {
    const id = (e as PointerEvent).pointerId;
    if (id === stickId) endStick();
    else if (id === lookId) endLook();
  };
  const release = () => {
    endStick();
    endLook();
  };
  const onVisibility = () => {
    if (doc.visibilityState === 'hidden') release();
  };

  const types = ['pointerup', 'pointercancel', 'lostpointercapture'];
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  for (const t of types) canvas.addEventListener(t, onEnd);
  win.addEventListener('blur', release);
  doc.addEventListener('visibilitychange', onVisibility);

  return {
    move: () => ({ ...value }),
    stick: () => (stick ? { ...stick } : null),
    onStick(l) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    releaseStick: endStick,
    release,
    setEnabled(on) {
      enabled = on;
      if (!on) release();
    },
    destroy() {
      release();
      listeners.clear();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      for (const t of types) canvas.removeEventListener(t, onEnd);
      win.removeEventListener('blur', release);
      doc.removeEventListener('visibilitychange', onVisibility);
    },
  };
}
