import { SKY_ALT_RANGE, WALK_ALT_RANGE, type ViewMode } from './camera-rig';

/** 걷기에서 이 고도에 닿으면 하늘 보기로 바뀐다. */
export const AUTO_SKY_ALT_DEG = 30;
/** 하늘 보기에서 걷기로 돌아올 때의 고도 상한. */
export const RETURN_ALT_DEG = 20;
export const VIEW_BLEND_MS = 600;

export interface ViewModeState {
  mode: ViewMode;
  blend: number;
}

export type ViewModeEvent =
  | { type: 'toggle' }
  | { type: 'look'; fromAltDeg: number; toAltDeg: number; autoSwitch: boolean; moving: boolean }
  | { type: 'move' }
  | { type: 'tick'; dtMs: number; reducedMotion: boolean };

export function viewModeReducer(state: ViewModeState, event: ViewModeEvent): ViewModeState {
  switch (event.type) {
    case 'toggle':
      return { ...state, mode: state.mode === 'walk' ? 'sky' : 'walk' };
    case 'look':
      if (
        state.mode === 'walk' &&
        event.autoSwitch &&
        !event.moving &&
        event.fromAltDeg < AUTO_SKY_ALT_DEG &&
        event.toAltDeg >= AUTO_SKY_ALT_DEG
      ) {
        return { ...state, mode: 'sky' };
      }
      return state;
    case 'move':
      return state.mode === 'sky' ? { ...state, mode: 'walk' } : state;
    case 'tick': {
      const target = state.mode === 'sky' ? 1 : 0;
      if (event.reducedMotion) return state.blend === target ? state : { ...state, blend: target };
      const dt = Number.isFinite(event.dtMs) ? Math.max(0, event.dtMs) : 0; // NaN 이 blend 로 번지지 않게
      const step = dt / VIEW_BLEND_MS;
      const blend =
        target > state.blend ? Math.min(target, state.blend + step) : Math.max(target, state.blend - step);
      return blend === state.blend ? state : { ...state, blend };
    }
  }
}

export function clampAlt(mode: ViewMode, altDeg: number): number {
  const r = mode === 'walk' ? WALK_ALT_RANGE : SKY_ALT_RANGE;
  return Math.max(r.min, Math.min(r.max, altDeg));
}

/** 하늘 보기에서 걷기로 돌아올 때의 고도. */
export function returnAlt(altDeg: number): number {
  return Math.min(altDeg, RETURN_ALT_DEG);
}
