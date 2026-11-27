import { describe, expect, test, vi } from 'vitest';
import { createExplorer, type Explorer } from './explorer';
import { createFaceNorth, FACE_NORTH_MS, northDelta } from './face-north';

/** 실제 explorer 와 가짜 장면. 프레임은 시험이 돌린다(장면의 onBeforeRender 순서 그대로: explorer 가 먼저). */
function rig(initialAz: number, opts: { reduced?: boolean; turn?: () => number } = {}) {
  const listeners: Array<(dtMs: number) => void> = [];
  const onFrame = (l: (dtMs: number) => void) => {
    listeners.push(l);
    return () => void listeners.splice(listeners.indexOf(l), 1);
  };
  const exp: Explorer = createExplorer({
    scene: { setCameraPose: vi.fn(), setCharacter: vi.fn(), setAdaptation: vi.fn(), onBeforeRender: onFrame },
    inputs: [{ move: () => ({ forward: 0, strafe: 0 }), turn: opts.turn }],
    viewportHeight: () => 400,
    reducedMotion: () => opts.reduced ?? false,
    initial: { view: { azDeg: initialAz, altDeg: 20, fovDeg: 70 }, mode: 'sky', autoSkyView: true },
  });
  const fn = createFaceNorth({ explorer: exp, onFrame, reducedMotion: () => opts.reduced ?? false });
  const frame = (dtMs: number, n = 1) => {
    for (let i = 0; i < n; i++) for (const l of [...listeners]) l(dtMs);
  };
  return { exp, fn, frame, az: () => exp.state().view.azDeg };
}

describe('northDelta', () => {
  test('turns the short way round', () => {
    expect(northDelta(270)).toBeCloseTo(90);
    expect(northDelta(90)).toBeCloseTo(-90);
    expect(northDelta(10)).toBeCloseTo(-10);
    expect(northDelta(350)).toBeCloseTo(10);
    expect(Math.abs(northDelta(180))).toBeCloseTo(180);
    expect(northDelta(0)).toBe(0);
  });
});

describe('createFaceNorth', () => {
  test('eases to north over 0.6 s, keeping altitude, fov and mode', () => {
    const r = rig(270);
    r.fn.start();
    expect(r.fn.running()).toBe(true);
    r.frame(FACE_NORTH_MS / 2);
    const mid = r.az();
    // ease-out: 반을 지나면 90° 가운데 절반보다 더 왔다(270 → 360).
    expect(mid).toBeGreaterThan(315);
    expect(mid).toBeLessThan(360);
    r.frame(FACE_NORTH_MS / 2);
    expect(r.az()).toBe(0);
    expect(r.exp.state().view.altDeg).toBe(20);
    expect(r.exp.state().view.fovDeg).toBe(70);
    expect(r.exp.state().mode).toBe('sky');
    expect(r.fn.running()).toBe(false);
  });

  test('from the east it turns left (azimuth goes down)', () => {
    const r = rig(90);
    r.fn.start();
    r.frame(100);
    expect(r.az()).toBeLessThan(90);
    expect(r.az()).toBeGreaterThan(0);
    r.frame(600);
    expect(r.az()).toBe(0);
  });

  test('exactly south: picks one side and arrives', () => {
    const r = rig(180);
    r.fn.start();
    r.frame(300);
    expect(r.az()).not.toBe(180);
    r.frame(300);
    expect(r.az()).toBe(0);
  });

  test('reduced motion: north at once', () => {
    const r = rig(200, { reduced: true });
    r.fn.start();
    expect(r.az()).toBe(0);
    expect(r.fn.running()).toBe(false);
  });

  test('already north (rounds to 0°): does nothing', () => {
    const r = rig(359.6);
    const setView = vi.spyOn(r.exp, 'setView');
    r.fn.start();
    expect(r.fn.running()).toBe(false);
    r.frame(600);
    expect(setView).not.toHaveBeenCalled();
    expect(r.az()).toBe(359.6);
  });

  test('a drag during the turn stops it where the user left it', () => {
    const r = rig(270);
    r.fn.start();
    r.frame(100);
    r.exp.look(40, 0);
    const after = r.az();
    r.frame(100, 10);
    expect(r.az()).toBe(after);
    expect(r.fn.running()).toBe(false);
  });

  test('key turning during the turn stops it', () => {
    let turning = 0;
    const r = rig(270, { turn: () => turning });
    r.fn.start();
    r.frame(100);
    turning = 1;
    r.frame(100);
    expect(r.fn.running()).toBe(false);
    turning = 0;
    const after = r.az();
    r.frame(100, 10);
    expect(r.az()).toBe(after);
  });

  test('a mode change during the turn stops it', () => {
    const r = rig(270);
    r.fn.start();
    r.frame(100);
    r.exp.toggleMode();
    r.frame(100);
    expect(r.fn.running()).toBe(false);
  });

  test('blocked: does nothing', () => {
    const listeners: Array<(dtMs: number) => void> = [];
    const exp = {
      state: vi.fn(() => ({ walker: { x: 0, z: 0 }, view: { azDeg: 90, altDeg: 0, fovDeg: 70 }, mode: 'walk' as const, blend: 0, nearTelescope: false })),
      setView: vi.fn(),
    };
    const fn = createFaceNorth({ explorer: exp, onFrame: (l) => (listeners.push(l), () => {}), reducedMotion: () => true, blocked: () => true });
    fn.start();
    expect(exp.setView).not.toHaveBeenCalled();
  });

  test('destroy stops listening to frames', () => {
    const r = rig(270);
    r.fn.start();
    r.fn.destroy();
    r.frame(600);
    expect(r.az()).toBe(270);
  });
});
