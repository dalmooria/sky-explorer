import { describe, expect, test, vi } from 'vitest';
import type { CameraPose } from '../world/camera-rig';
import type { MoveInput } from '../world/movement';
import type { CharacterPose } from '../world/world-layer';
import { SITE } from '../world/terrain';
import { BOB_M, createExplorer, TURN_DEG_PER_SEC, type Explorer } from './explorer';

function setup(opts: { move?: MoveInput; turn?: number; reduced?: boolean; auto?: boolean; mode?: 'walk' | 'sky'; alt?: number } = {}) {
  const input = { move: { ...(opts.move ?? { forward: 0, strafe: 0 }) }, turn: opts.turn ?? 0 };
  let listener: (dt: number) => void = () => {};
  const chars: CharacterPose[] = [];
  const poses: CameraPose[] = [];
  const scene = {
    setCameraPose: vi.fn((p: CameraPose) => void poses.push(p)),
    setCharacter: vi.fn((c: CharacterPose) => void chars.push(c)),
    setAdaptation: vi.fn(),
    onBeforeRender: vi.fn((l: (dt: number) => void) => {
      listener = l;
      return () => {};
    }),
  };
  const onEnterSky = vi.fn();
  const explorer: Explorer = createExplorer({
    scene,
    inputs: [{ move: () => input.move, turn: () => input.turn }],
    onEnterSky,
    viewportHeight: () => 700,
    reducedMotion: () => opts.reduced ?? false,
    initial: { view: { azDeg: 180, altDeg: opts.alt ?? 0, fovDeg: 70 }, mode: opts.mode ?? 'walk', autoSkyView: opts.auto ?? true },
  });
  const frame = (dt = 16, n = 1) => {
    for (let i = 0; i < n; i++) listener(dt);
  };
  return { explorer, input, scene, chars, poses, frame, onEnterSky };
}

describe('explorer', () => {
  test('한 프레임: 앞으로 1초(250ms x 4)에 남쪽으로 3m, 프레임마다 두 setter 호출', () => {
    const t = setup({ move: { forward: 1, strafe: 0 } });
    expect(t.scene.setCharacter).toHaveBeenCalledTimes(1); // 시작 때 한 번
    expect(t.scene.setCameraPose).toHaveBeenCalledTimes(1);
    t.frame(250, 4);
    const w = t.explorer.state().walker;
    expect(w.x).toBeCloseTo(SITE.x, 5);
    expect(w.z).toBeCloseTo(SITE.z + 3, 5);
    expect(t.scene.setCharacter).toHaveBeenCalledTimes(5);
    expect(t.scene.setCameraPose).toHaveBeenCalledTimes(5);
    const pose = t.poses.at(-1)!;
    expect(pose.view).toEqual({ azDeg: 180, altDeg: 0, fovDeg: 70 });
    // 걷기 시점: 캐릭터 뒤(방위 반대쪽 = 북쪽, z 가 작은 쪽) 위에 있다
    expect(pose.position[2]).toBeLessThan(w.z);
    expect(t.chars.at(-1)!.z).toBeCloseTo(w.z, 5);
  });
  test('돌기: 1초에 90도, 0~360 접힘, onView 가 프레임마다', () => {
    const t = setup({ turn: 1 });
    const views: number[] = [];
    t.explorer.onView((v) => views.push(v.azDeg));
    t.frame(250, 4);
    expect(t.explorer.state().view.azDeg).toBeCloseTo(180 + TURN_DEG_PER_SEC);
    expect(views).toHaveLength(4);
    t.frame(1000, 3);
    expect(t.explorer.state().view.azDeg).toBeCloseTo(180); // 270 + 270 = 540 -> 180
    const az = t.explorer.state().view.azDeg;
    expect(az >= 0 && az < 360).toBe(true);
  });
  test('시선 끌기: 시야각/화면높이, 오른쪽으로 끌면 방위가 준다, 아래로 끌면 고도가 는다', () => {
    const t = setup();
    const seen = vi.fn();
    t.explorer.onView(seen);
    t.explorer.look(70, 35); // 70 px = 7 deg
    const v = t.explorer.state().view;
    expect(v.azDeg).toBeCloseTo(173);
    expect(v.altDeg).toBeCloseTo(3.5);
    expect(seen).toHaveBeenCalledTimes(1);
    t.explorer.look(0, -100000);
    expect(t.explorer.state().view.altDeg).toBe(-20);
  });
  test('자동 전환', () => {
    const t = setup({ alt: 25 });
    t.explorer.look(0, 70); // +7 deg -> 32
    expect(t.explorer.state().mode).toBe('sky');
    expect(t.scene.setAdaptation).toHaveBeenCalledTimes(1);
    expect(t.scene.setAdaptation).toHaveBeenCalledWith(0);
    expect(t.onEnterSky).toHaveBeenCalledTimes(1);
  });
  test('이동 입력이 있으면 자동 전환 없음', () => {
    const t = setup({ alt: 25, move: { forward: 1, strafe: 0 } });
    t.explorer.look(0, 70);
    expect(t.explorer.state().mode).toBe('walk');
  });
  test('setAutoSkyView(false) 면 자동 전환 없음', () => {
    const t = setup({ alt: 25 });
    t.explorer.setAutoSkyView(false);
    t.explorer.look(0, 70);
    expect(t.explorer.state().mode).toBe('walk');
  });
  test('하늘 보기에서 이동 입력이 오면 걷기로, 고도 20, onView', () => {
    const t = setup({ mode: 'sky', alt: 60 });
    const seen = vi.fn();
    t.explorer.onView(seen);
    t.input.move = { forward: 1, strafe: 0 };
    t.frame();
    expect(t.explorer.state().mode).toBe('walk');
    expect(t.explorer.state().view.altDeg).toBe(20);
    expect(seen).toHaveBeenCalled();
    t.input.move = { forward: 0, strafe: 0 };
    t.explorer.look(50, 0);
    expect(t.explorer.state().mode).toBe('walk');
  });
  test('toggleMode: 하늘로 갈 때 setAdaptation(0), 걷기로 돌아올 때 고도 상한 20', () => {
    const t = setup({ alt: 10 });
    t.explorer.toggleMode();
    expect(t.explorer.state().mode).toBe('sky');
    t.explorer.look(0, 700); // +70 deg
    expect(t.explorer.state().view.altDeg).toBe(80);
    t.explorer.toggleMode();
    expect(t.explorer.state().view.altDeg).toBe(20);
  });
  test('캐릭터 보임: blend 0.8 이상이면 숨김', () => {
    const t = setup({ alt: 60 });
    t.explorer.toggleMode();
    t.frame(250, 1);
    expect(t.chars.at(-1)!.visible).toBe(true); // blend 0.42
    t.frame(250, 2); // 0.83 이상
    expect(t.explorer.state().blend).toBeGreaterThanOrEqual(0.8);
    expect(t.chars.at(-1)!.visible).toBe(false);
  });
  test('헤딩은 방위', () => {
    const t = setup();
    t.frame();
    expect(t.chars.at(-1)!.headingDeg).toBeCloseTo(180);
  });
  test('흔들림: 걷는 동안에만, reducedMotion 이면 0', () => {
    const t = setup({ move: { forward: 1, strafe: 0 } });
    t.frame(250);
    expect(Math.abs(t.chars.at(-1)!.bobM)).toBeGreaterThan(0);
    expect(Math.abs(t.chars.at(-1)!.bobM)).toBeLessThanOrEqual(BOB_M);
    t.input.move = { forward: 0, strafe: 0 };
    t.frame();
    expect(t.chars.at(-1)!.bobM).toBe(0);
    const r = setup({ move: { forward: 1, strafe: 0 }, reduced: true });
    r.frame(250, 5);
    expect(r.chars.every((c) => c.bobM === 0)).toBe(true);
  });
  test('알림: 서서 가만히 있는 100프레임 동안 아무 알림도 없다', () => {
    const t = setup();
    const sub = vi.fn();
    const view = vi.fn();
    t.explorer.subscribe(sub);
    t.explorer.onView(view);
    t.frame(16, 100);
    expect(sub).not.toHaveBeenCalled();
    expect(view).not.toHaveBeenCalled();
  });
  test('subscribe: mode 와 nearTelescope 가 바뀔 때만', () => {
    const t = setup();
    const sub = vi.fn();
    t.explorer.subscribe(sub);
    t.explorer.toggleMode();
    expect(sub).toHaveBeenCalledTimes(1);
  });
  test('nearTelescope 가 바뀌면 알린다: 다가가면 true 한 번, 멀어지면 false 한 번', () => {
    // 관측 터 가운데(0,0)는 망원경(1.5, 3)에서 3.35 m 라 멀다. 남쪽으로 걸으면 다가간다.
    const t = setup({ move: { forward: 1, strafe: 0 } });
    expect(t.explorer.state().nearTelescope).toBe(false);
    const states: boolean[] = [];
    t.explorer.subscribe((s) => states.push(s.nearTelescope));
    t.frame(100, 10); // 1 s, 남쪽으로 3 m
    expect(t.explorer.state().nearTelescope).toBe(true);
    expect(states).toEqual([true]);
    t.input.move = { forward: -1, strafe: 0 };
    t.frame(100, 15); // 북쪽으로 4.5 m
    expect(t.explorer.state().nearTelescope).toBe(false);
    expect(states).toEqual([true, false]);
  });
  test('resetWalker: 관측 터 가운데로, 시선과 시점은 그대로', () => {
    const t = setup({ move: { forward: 1, strafe: 0 } });
    t.frame(250, 4);
    t.input.move = { forward: 0, strafe: 0 };
    t.explorer.look(35, 0);
    const view = t.explorer.state().view;
    t.explorer.resetWalker();
    const s = t.explorer.state();
    expect(s.walker).toEqual({ x: SITE.x, z: SITE.z });
    expect(s.view).toEqual(view);
    expect(s.mode).toBe('walk');
    expect(t.chars.at(-1)!.x).toBe(SITE.x);
  });
  test('destroy 는 프레임 듣기를 푼다', () => {
    const unsub = vi.fn();
    const explorer = createExplorer({
      scene: { setCameraPose: vi.fn(), setCharacter: vi.fn(), setAdaptation: vi.fn(), onBeforeRender: () => unsub },
      inputs: [],
      viewportHeight: () => 700,
      reducedMotion: () => false,
    });
    explorer.destroy();
    expect(unsub).toHaveBeenCalled();
  });
  test('이동 키를 누른 채 하늘 보기 버튼: 30프레임 동안 하늘 보기를 지키고 캐릭터는 안 움직인다', () => {
    const t = setup({ move: { forward: 1, strafe: 0 } });
    t.explorer.toggleMode();
    expect(t.explorer.state().mode).toBe('sky');
    const before = t.explorer.state().walker;
    t.frame(16, 30);
    expect(t.explorer.state().mode).toBe('sky');
    expect(t.explorer.state().walker).toEqual(before);
    // 모두 뗀 프레임이 한 번 지나가고, 다시 누르면 걷기로 돌아온다.
    t.input.move = { forward: 0, strafe: 0 };
    t.frame(16, 1);
    expect(t.explorer.state().mode).toBe('sky');
    t.input.move = { forward: 1, strafe: 0 };
    t.frame(16, 1);
    expect(t.explorer.state().mode).toBe('walk');
    expect(t.explorer.state().walker).not.toEqual(before);
  });
  test('키를 안 누르고 하늘 보기로 갔다면 다음 새 입력에 바로 걷기로 돌아온다', () => {
    const t = setup();
    t.explorer.toggleMode();
    t.input.move = { forward: 1, strafe: 0 };
    t.frame(16, 1);
    expect(t.explorer.state().mode).toBe('walk');
  });
  test('걷기에서 −20 까지 내려다보고 하늘 보기로: 고도 −10, onView 한 번', () => {
    const t = setup();
    t.explorer.look(0, -100000);
    expect(t.explorer.state().view.altDeg).toBe(-20);
    const seen = vi.fn();
    t.explorer.onView(seen);
    t.explorer.toggleMode();
    expect(t.explorer.state().mode).toBe('sky');
    expect(t.explorer.state().view.altDeg).toBe(-10);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(seen.mock.calls[0][0].altDeg).toBe(-10);
    expect(t.poses.at(-1)!.view.altDeg).toBe(-10);
  });
  test('고도가 범위 안이면 하늘 보기로 가도 onView 는 없다', () => {
    const t = setup({ alt: 10 });
    const seen = vi.fn();
    t.explorer.onView(seen);
    t.explorer.toggleMode();
    expect(seen).not.toHaveBeenCalled();
  });
});

describe('explorer hooks (setView, lockLook, setModeLocked, onMove)', () => {
  test('setView: 걷기 시점 고도 60 은 40, onView 한 번, 모드가 바뀌지 않으면 subscribe 0, 어둠 적응 그대로', () => {
    const t = setup();
    const seen = vi.fn();
    const sub = vi.fn();
    t.explorer.onView(seen);
    t.explorer.subscribe(sub);
    t.explorer.setView({ azDeg: 10, altDeg: 60, fovDeg: 50 }, 'walk');
    expect(t.explorer.state().view).toEqual({ azDeg: 10, altDeg: 40, fovDeg: 50 });
    expect(seen).toHaveBeenCalledTimes(1);
    expect(sub).not.toHaveBeenCalled();
    expect(t.scene.setAdaptation).not.toHaveBeenCalled();
    expect(t.onEnterSky).not.toHaveBeenCalled();
  });
  test('setView: 하늘로 바로, blend 1, subscribe 한 번, 하늘 범위로 자름, 어둠 적응 그대로', () => {
    const t = setup();
    const sub = vi.fn();
    t.explorer.subscribe(sub);
    t.explorer.setView({ azDeg: 90, altDeg: 80, fovDeg: 70 }, 'sky');
    expect(t.explorer.state()).toMatchObject({ mode: 'sky', blend: 1, view: { azDeg: 90, altDeg: 80, fovDeg: 70 } });
    expect(sub).toHaveBeenCalledTimes(1);
    expect(t.scene.setAdaptation).not.toHaveBeenCalled();
    expect(t.poses.at(-1)!.view.altDeg).toBe(80);
  });
  test('setView: 전환 애니메이션 중이어도 바로 정하고 애니메이션을 취소한다', () => {
    const t = setup({ alt: 25 });
    t.explorer.toggleMode();
    t.frame(100);
    const mid = t.explorer.state().blend;
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    t.explorer.setView({ azDeg: 0, altDeg: 10, fovDeg: 70 }, 'walk');
    expect(t.explorer.state()).toMatchObject({ mode: 'walk', blend: 0 });
    t.frame(100);
    expect(t.explorer.state().blend).toBe(0);
  });
  test('lockLook: look 과 방향키 돌기가 시선을 바꾸지 않고, setView 는 된다, 풀면 다시 된다', () => {
    const t = setup({ turn: 1 });
    const seen = vi.fn();
    t.explorer.onView(seen);
    t.explorer.lockLook(true);
    t.explorer.look(70, 35);
    t.frame(250, 4);
    expect(t.explorer.state().view).toEqual({ azDeg: 180, altDeg: 0, fovDeg: 70 });
    expect(seen).not.toHaveBeenCalled();
    t.explorer.setView({ azDeg: 45, altDeg: 5, fovDeg: 70 }, 'walk');
    expect(t.explorer.state().view.azDeg).toBe(45);
    t.explorer.lockLook(false);
    t.frame(250, 1);
    expect(t.explorer.state().view.azDeg).toBeCloseTo(45 + TURN_DEG_PER_SEC / 4);
    t.input.turn = 0;
    const az = t.explorer.state().view.azDeg;
    t.explorer.look(70, 0);
    expect(t.explorer.state().view.azDeg).toBeCloseTo(az - 7);
  });
  test('setModeLocked: toggleMode, 자동 전환이 일어나지 않는다', () => {
    const t = setup({ alt: 25 });
    t.explorer.setModeLocked(true);
    t.explorer.toggleMode();
    expect(t.explorer.state().mode).toBe('walk');
    t.explorer.look(0, 70);
    expect(t.explorer.state().mode).toBe('walk');
    t.explorer.setModeLocked(false);
    t.explorer.toggleMode();
    expect(t.explorer.state().mode).toBe('sky');
  });
  test('setModeLocked: 하늘 보기에서 걷기 키가 걷기로 바꾸지 않고 캐릭터도 움직이지 않는다, setView 는 된다, 풀면 복원', () => {
    const t = setup({ mode: 'sky', alt: 60, move: { forward: 1, strafe: 0 } });
    t.explorer.setModeLocked(true);
    t.frame(250, 4);
    expect(t.explorer.state().mode).toBe('sky');
    expect(t.explorer.state().walker).toEqual({ x: SITE.x, z: SITE.z });
    t.explorer.setView({ azDeg: 0, altDeg: 10, fovDeg: 70 }, 'walk');
    expect(t.explorer.state().mode).toBe('walk');
    t.frame(250, 4);
    expect(t.explorer.state().walker.z).toBeCloseTo(SITE.z);
    t.explorer.setModeLocked(false);
    t.frame(250, 4);
    expect(t.explorer.state().walker.z).not.toBeCloseTo(SITE.z);
  });
  test('onMove: 자리가 바뀐 프레임마다, 서 있으면 부르지 않고, 해제하면 더는 부르지 않는다', () => {
    const t = setup({ move: { forward: 1, strafe: 0 } });
    const moved = vi.fn();
    const off = t.explorer.onMove(moved);
    t.frame(250, 3);
    expect(moved).toHaveBeenCalledTimes(3);
    expect(moved.mock.calls[2][0].z).toBeCloseTo(SITE.z + 2.25, 5);
    t.input.move = { forward: 0, strafe: 0 };
    t.frame(250, 2);
    expect(moved).toHaveBeenCalledTimes(3);
    off();
    t.input.move = { forward: 1, strafe: 0 };
    t.frame(250, 2);
    expect(moved).toHaveBeenCalledTimes(3);
  });
});

describe('explorer hooks, fix round 1', () => {
  test('setView 는 방위를 0~360 으로 접는다', () => {
    const t = setup();
    t.explorer.setView({ azDeg: 370, altDeg: 0, fovDeg: 70 }, 'walk');
    expect(t.explorer.state().view.azDeg).toBeCloseTo(10);
    t.explorer.setView({ azDeg: -10, altDeg: 0, fovDeg: 70 }, 'walk');
    expect(t.explorer.state().view.azDeg).toBeCloseTo(350);
    expect(t.poses.at(-1)!.view.azDeg).toBeCloseTo(350);
  });
  test.each([NaN, Infinity, -Infinity])('setView: %s 가 방위, 고도, 시야각 어디에 있어도 호출 전체를 무시한다', (bad) => {
    for (const field of ['azDeg', 'altDeg', 'fovDeg'] as const) {
      const t = setup();
      const seen = vi.fn();
      const sub = vi.fn();
      t.explorer.onView(seen);
      t.explorer.subscribe(sub);
      const before = t.explorer.state();
      const calls = t.scene.setCameraPose.mock.calls.length;
      t.explorer.setView({ azDeg: 90, altDeg: 10, fovDeg: 60, [field]: bad }, 'sky');
      expect(t.explorer.state()).toEqual(before);
      expect(seen).not.toHaveBeenCalled();
      expect(sub).not.toHaveBeenCalled();
      expect(t.scene.setCameraPose.mock.calls.length).toBe(calls);
    }
  });
  test('전환을 시작한 뒤 setView 하면 이후 프레임에 늦은 onView 와 subscribe 가 오지 않는다', () => {
    const t = setup({ alt: 25 });
    t.explorer.toggleMode();
    t.frame(100);
    t.explorer.setView({ azDeg: 0, altDeg: 10, fovDeg: 70 }, 'walk');
    const seen = vi.fn();
    const sub = vi.fn();
    t.explorer.onView(seen);
    t.explorer.subscribe(sub);
    t.frame(100, 20);
    expect(seen).not.toHaveBeenCalled();
    expect(sub).not.toHaveBeenCalled();
  });
  test('onMove: 던지는 듣는 함수가 프레임과 다음 듣는 함수를 깨지 않고, 부르는 중 스스로 해제해도 된다', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = setup({ move: { forward: 1, strafe: 0 } });
    const later = vi.fn();
    t.explorer.onMove(() => {
      throw new Error('boom');
    });
    const off = t.explorer.onMove(() => off());
    t.explorer.onMove(later);
    expect(() => t.frame(250, 2)).not.toThrow();
    expect(later).toHaveBeenCalledTimes(2);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
  test('resetWalker 는 자리가 실제로 바뀔 때만 onMove 를 부른다', () => {
    const t = setup({ move: { forward: 1, strafe: 0 } });
    const moved = vi.fn();
    t.explorer.onMove(moved);
    t.explorer.resetWalker();
    expect(moved).not.toHaveBeenCalled();
    t.frame(250, 2);
    moved.mockClear();
    t.explorer.resetWalker();
    expect(moved).toHaveBeenCalledTimes(1);
    expect(moved).toHaveBeenCalledWith({ x: SITE.x, z: SITE.z });
  });
});
