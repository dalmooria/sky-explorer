// @vitest-environment jsdom
import type * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { SkyData, Star } from '../data/load';
import { starHorizontal } from '../astro/stars';
import { PLACES } from '../data/places';
import { SkyScene } from './sky-scene';

const star = (hip: number, raHours: number, decDeg: number, mag: number): Star => ({
  id: hip,
  hip,
  raHours,
  decDeg,
  mag,
  ci: null,
  pmRaMasYr: 0,
  pmDecMasYr: 0,
});
const stars = [star(1, 5.9, 7.4, 0.5), star(2, 5.2, -8.2, 0.1), star(3, 5.6, -1.9, 1.7)];
const data: SkyData = {
  stars,
  byHip: new Map(stars.map((s) => [s.hip!, s])),
  names: new Map(),
  constellations: [{ iau: 'Ori', nameKo: '오리온자리', lines: [[1, 3, 2]] }],
};

function fakeRenderer() {
  const info = { render: { calls: 0, triangles: 0 } };
  return {
    info,
    render: vi.fn(() => {
      info.render.calls = 6;
      info.render.triangles = 23_044;
    }),
    setSize: vi.fn(),
    setPixelRatio: vi.fn(),
    setClearColor: vi.fn(),
    dispose: vi.fn(),
    getContext: () => ({ ALIASED_POINT_SIZE_RANGE: 0x846d, getParameter: () => new Float32Array([1, 63]) }),
  };
}

let frames: FrameRequestCallback[] = [];
const fakeImage = { width: 2, height: 1 } as unknown as TexImageSource;
const deps = () => ({
  createRenderer: () => renderer as unknown as THREE.WebGLRenderer,
  requestFrame: (cb: FrameRequestCallback) => {
    frames.push(cb);
    return frames.length;
  },
  cancelFrame: () => {
    frames = [];
  },
  loadImage: () => Promise.resolve(fakeImage),
  matchMedia: null,
});
let renderer: ReturnType<typeof fakeRenderer>;
let canvas: HTMLCanvasElement;
let scene: SkyScene;

function flushFrame(time = performance.now()) {
  const pending = frames;
  frames = [];
  for (const cb of pending) cb(time);
}

beforeEach(() => {
  frames = [];
  renderer = fakeRenderer();
  canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  scene = new SkyScene(canvas, data, deps());
  scene.update(PLACES[0], new Date('2026-11-20T12:00:00Z'));
});

afterEach(() => {
  scene.dispose();
  document.body.replaceChildren();
});

describe('rendering loop', () => {
  test('renders continuously and reports stats', () => {
    flushFrame(0);
    flushFrame(16);
    flushFrame(32);
    expect(renderer.render.mock.calls.length).toBeGreaterThanOrEqual(3);
    const s = scene.stats();
    expect(s.drawCalls).toBe(6);
    expect(s.triangles).toBe(23_044);
    expect(s.fps).toBeCloseTo(62.5, 0);
  });

  test('reads the point size upper limit from the context', () => {
    expect(scene.maxPointSize()).toBe(63);
  });
});

describe('context loss (Review Focus 1)', () => {
  test('lost: prevents default and stops rendering', () => {
    flushFrame();
    const ev = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    const before = renderer.render.mock.calls.length;
    flushFrame();
    flushFrame();
    expect(renderer.render.mock.calls.length).toBe(before);
  });

  test('restored: rebuilds scene resources and draws the next frame', () => {
    const generation = scene.generation;
    // 옛 층을 떼고 새 층을 붙였는지: 자식 수가 잃기 전과 같아야 한다(떼지 않으면 늘어난다).
    const internals = scene as unknown as { scene: THREE.Scene; skyGroup: THREE.Group };
    const sceneChildren = internals.scene.children.length;
    const skyChildren = internals.skyGroup.children.length;
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    const before = renderer.render.mock.calls.length;
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(scene.generation).toBe(generation + 1);
    expect(internals.scene.children.length).toBe(sceneChildren);
    expect(internals.skyGroup.children.length).toBe(skyChildren);
    flushFrame();
    expect(renderer.render.mock.calls.length).toBeGreaterThan(before);
  });

  test('becoming visible renders again, but not while the context is lost', () => {
    const before = renderer.render.mock.calls.length;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(renderer.render.mock.calls.length).toBeGreaterThan(before);

    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    const lost = renderer.render.mock.calls.length;
    document.dispatchEvent(new Event('visibilitychange'));
    flushFrame();
    expect(renderer.render.mock.calls.length).toBe(lost);
  });
});

describe('resize (Review Focus 2)', () => {
  test('resize(800, 400, 2) sets camera aspect 2 and renderer size', () => {
    scene.resize(800, 400, 2);
    expect(scene.camera.aspect).toBe(2);
    expect(renderer.setPixelRatio).toHaveBeenLastCalledWith(2);
    expect(renderer.setSize).toHaveBeenLastCalledWith(800, 400, false);
  });
});

describe('view and labels', () => {
  test('setView changes the camera field of view', () => {
    scene.setView({ azDeg: 90, altDeg: 10, fovDeg: 50 });
    expect(scene.camera.fov).toBe(50);
  });

  test('cardinal letters are on screen and constellation names follow the names option', () => {
    scene.resize(800, 400, 1);
    scene.setView({ azDeg: 180, altDeg: 10, fovDeg: 70 });
    flushFrame();
    const visible = () =>
      Array.from(document.querySelectorAll<HTMLElement>('.sky-labels > div'))
        .filter((el) => el.style.display !== 'none')
        .map((el) => el.textContent);
    expect(visible()).toContain('남');
    expect(visible()).not.toContain('북');
    expect(visible()).not.toContain('오리온자리');
    scene.setOptions({ lines: true, names: true });
    scene.setView({ azDeg: 100, altDeg: 10, fovDeg: 70 });
    flushFrame();
    // 서울 2026-11-20 21:00, 오리온은 막 떠올라 동쪽 하늘(방위 89~108°, 고도 8~11°)에 있다.
    expect(visible()).toContain('오리온자리');
    expect(visible()).toContain('동');
    expect(visible()).not.toContain('서');
  });
});

describe('dispose', () => {
  test('stops rendering, removes listeners and overlay', () => {
    scene.dispose();
    const before = renderer.render.mock.calls.length;
    flushFrame();
    document.dispatchEvent(new Event('visibilitychange'));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(renderer.render.mock.calls.length).toBe(before);
    expect(document.querySelector('.sky-labels')).toBeNull();
    expect(renderer.dispose).toHaveBeenCalled();
  });

  test('removes exactly the listeners it added', () => {
    scene.dispose();
    const canvasAdd = vi.spyOn(canvas, 'addEventListener');
    const canvasRemove = vi.spyOn(canvas, 'removeEventListener');
    const docAdd = vi.spyOn(document, 'addEventListener');
    const docRemove = vi.spyOn(document, 'removeEventListener');
    const mql = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    scene = new SkyScene(canvas, data, { ...deps(), matchMedia: () => mql as unknown as MediaQueryList });
    const added = (spy: typeof canvasAdd | typeof docAdd, type: string) =>
      spy.mock.calls.find((c) => c[0] === type)?.[1];
    const lost = added(canvasAdd, 'webglcontextlost');
    const restored = added(canvasAdd, 'webglcontextrestored');
    const visibility = added(docAdd, 'visibilitychange');
    const motion = mql.addEventListener.mock.calls[0]?.[1];
    expect([lost, restored, visibility, motion].every((f) => typeof f === 'function')).toBe(true);

    scene.dispose();
    expect(canvasRemove).toHaveBeenCalledWith('webglcontextlost', lost, false);
    expect(canvasRemove).toHaveBeenCalledWith('webglcontextrestored', restored, false);
    expect(docRemove).toHaveBeenCalledWith('visibilitychange', visibility, false);
    expect(mql.removeEventListener).toHaveBeenCalledWith('change', motion);
    // onContextLost 에는 dispose 확인이 없다: 듣고 있다면 preventDefault 를 부를 것이다.
    const ev = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    vi.restoreAllMocks();
  });
});

/** 0 ms 부터 step ms 마다 프레임을 돌린다. */
function runFrames(fromMs: number, toMs: number, stepMs = 100) {
  for (let t = fromMs; t <= toMs; t += stepMs) flushFrame(t);
}

// 서울 2026-11-20 12:00Z = 현지 21:00, 해는 지평선 아래 깊이 있다.
describe('dark adaptation (Task 8 Step 6)', () => {
  test('starts at 0 on first load and reaches 1 over 6 seconds of frames', () => {
    expect(scene.ambience().adaptation).toBe(0);
    expect(scene.ambience().look.milkyWayGain).toBe(0);
    runFrames(0, 3000);
    expect(scene.ambience().adaptation).toBeCloseTo(0.5, 2);
    runFrames(3100, 6000);
    expect(scene.ambience().adaptation).toBe(1);
    expect(scene.ambience().look.milkyWayGain).toBeGreaterThan(0);
  });

  test('a long gap between frames (hidden tab) does not jump the adaptation', () => {
    flushFrame(0);
    flushFrame(60_000);
    expect(scene.ambience().adaptation).toBeLessThan(0.1);
  });

  test('setAdaptation sets the value; 0 restarts the 6-second adaptation', () => {
    scene.setAdaptation(1);
    expect(scene.ambience().adaptation).toBe(1);
    scene.setAdaptation(0);
    runFrames(0, 1200);
    expect(scene.ambience().adaptation).toBeCloseTo(0.2, 2);
    scene.setAdaptation(7);
    expect(scene.ambience().adaptation).toBe(1);
  });

  test('daylight: no stars whatever the adaptation', () => {
    scene.setAdaptation(1);
    scene.update(PLACES[0], new Date('2026-11-20T03:00:00Z')); // 서울 정오
    expect(scene.ambience().look.starGain).toBe(0);
  });

  test('the adaptation survives a context restore', () => {
    scene.setAdaptation(0.7);
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(scene.ambience().adaptation).toBeCloseTo(0.7, 10);
  });
});

describe('Milky Way picture', () => {
  test('is shown once the picture has loaded and the eyes have adapted', async () => {
    await Promise.resolve();
    scene.setAdaptation(1);
    expect(scene.ambience().milkyWayVisible).toBe(true);
  });

  test('is uploaded again after a context restore', async () => {
    await Promise.resolve();
    scene.setAdaptation(1);
    const beforeLoss = scene.ambience().milkyWayTextureVersion;
    expect(beforeLoss).toBeGreaterThan(0); // 처음 불러온 그림은 이미 올라가 있다
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(scene.ambience().milkyWayVisible).toBe(true);
    expect(scene.ambience().milkyWayTextureVersion).toBeGreaterThan(beforeLoss);
  });

  test('a failed download leaves the sky drawing without it, without throwing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    scene.dispose();
    scene = new SkyScene(canvas, data, { ...deps(), loadImage: () => Promise.reject(new Error('404')) });
    scene.update(PLACES[0], new Date('2026-11-20T12:00:00Z'));
    await new Promise((r) => setTimeout(r, 0));
    scene.setAdaptation(1);
    expect(scene.ambience().milkyWayVisible).toBe(false);
    const before = renderer.render.mock.calls.length;
    flushFrame(0);
    expect(renderer.render.mock.calls.length).toBe(before + 1);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  test('a picture arriving after dispose is ignored', async () => {
    let resolve!: (img: TexImageSource) => void;
    scene.dispose();
    scene = new SkyScene(canvas, data, { ...deps(), loadImage: () => new Promise((r) => (resolve = r)) });
    scene.dispose();
    resolve(fakeImage);
    await Promise.resolve();
    expect(scene.ambience().milkyWayVisible).toBe(false);
  });
});

describe('effects', () => {
  const always = () => 0.5; // 첫 별똥별 ≈ 27.7초

  test('meteors appear with the injected random source and can be switched off', () => {
    scene.dispose();
    scene = new SkyScene(canvas, data, { ...deps(), random: always });
    scene.update(PLACES[0], new Date('2026-11-20T12:00:00Z'));
    runFrames(0, 27_900);
    expect(scene.ambience().meteorVisible).toBe(true);
    scene.setEffects({ meteors: false });
    expect(scene.ambience().meteorVisible).toBe(false);
    runFrames(28_000, 200_000, 250);
    expect(scene.ambience().meteorVisible).toBe(false);
  });

  test('prefers-reduced-motion turns off meteors and twinkle', () => {
    scene.dispose();
    const mql = { matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    scene = new SkyScene(canvas, data, {
      ...deps(),
      random: always,
      matchMedia: () => mql as unknown as MediaQueryList,
    });
    scene.update(PLACES[0], new Date('2026-11-20T12:00:00Z'));
    expect(scene.ambience().twinkle).toBe(false);
    runFrames(0, 200_000, 250);
    expect(scene.ambience().meteorVisible).toBe(false);
    scene.dispose();
    expect(mql.removeEventListener).toHaveBeenCalled();
  });

  test('twinkle is on by default', () => {
    expect(scene.ambience().twinkle).toBe(true);
  });
});

describe('quality reaches the star material', () => {
  const glowScaleOf = (sky: SkyScene) => {
    const layers = (sky as unknown as { layers: { stars: { object: THREE.Points } } }).layers;
    return (layers.stars.object.material as THREE.ShaderMaterial).uniforms.uGlowScale.value as number;
  };

  test('quality low halves the glow, high and default keep it', () => {
    expect(glowScaleOf(scene)).toBe(1);
    for (const [quality, want] of [
      ['low', 0.5],
      ['high', 1],
    ] as const) {
      scene.dispose();
      scene = new SkyScene(canvas, data, { ...deps(), quality });
      expect(glowScaleOf(scene)).toBe(want);
    }
  });

  test('quality low survives a context restore', () => {
    scene.dispose();
    scene = new SkyScene(canvas, data, { ...deps(), quality: 'low' });
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(glowScaleOf(scene)).toBe(0.5);
  });
});

describe('Milky Way retry', () => {
  /** 실패 n 번 뒤에 성공하는 그림 불러오기와, 손으로 돌리는 타이머. */
  function setupRetry(failures: number) {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const timers = new Map<number, { cb: () => void; ms: number }>();
    let nextId = 1;
    let calls = 0;
    scene.dispose();
    scene = new SkyScene(canvas, data, {
      ...deps(),
      loadImage: () => (++calls <= failures ? Promise.reject(new Error('404')) : Promise.resolve(fakeImage)),
      setTimer: (cb: () => void, ms: number) => {
        timers.set(nextId, { cb, ms });
        return nextId++;
      },
      clearTimer: (id: number) => {
        timers.delete(id);
      },
    });
    scene.update(PLACES[0], new Date('2026-11-20T12:00:00Z'));
    scene.setAdaptation(1);
    const settle = () => new Promise((r) => setTimeout(r, 0));
    const fire = () => {
      const [[id, t]] = [...timers];
      timers.delete(id);
      t.cb();
      return t.ms;
    };
    return { warn, timers, settle, fire, calls: () => calls };
  }

  test('retries with backoff and shows the Milky Way once the picture arrives', async () => {
    const r = setupRetry(2);
    await r.settle();
    expect(scene.ambience().milkyWayVisible).toBe(false);
    expect(r.timers.size).toBe(1);
    expect(r.fire()).toBe(2000);
    await r.settle();
    expect(scene.ambience().milkyWayVisible).toBe(false);
    expect(r.fire()).toBe(8000);
    await r.settle();
    scene.setAdaptation(1);
    expect(scene.ambience().milkyWayVisible).toBe(true);
    expect(r.timers.size).toBe(0);
    expect(r.calls()).toBe(3);
    r.warn.mockRestore();
  });

  test('stops retrying on a timer after 2 s, 8 s and 30 s', async () => {
    const r = setupRetry(Infinity);
    await r.settle();
    const delays: number[] = [];
    while (r.timers.size) {
      delays.push(r.fire());
      await r.settle();
    }
    expect(delays).toEqual([2000, 8000, 30_000]);
    expect(r.calls()).toBe(4);
    r.warn.mockRestore();
  });

  test('retries when the page becomes visible or the context is restored while the picture is missing', async () => {
    const r = setupRetry(Infinity);
    await r.settle();
    while (r.timers.size) {
      r.fire();
      await r.settle();
    }
    const before = r.calls();
    document.dispatchEvent(new Event('visibilitychange'));
    await r.settle();
    expect(r.calls()).toBe(before + 1);
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    await r.settle();
    expect(r.calls()).toBe(before + 2);
    r.warn.mockRestore();
  });

  test('dispose cancels a pending retry', async () => {
    const r = setupRetry(1);
    await r.settle();
    expect(r.timers.size).toBe(1);
    scene.dispose();
    expect(r.timers.size).toBe(0);
    r.warn.mockRestore();
  });
});

describe('constellation names follow the star gain', () => {
  const orion = { raHours: 5.6, decDeg: -1.9, pmRaMasYr: 0, pmDecMasYr: 0 };
  const nameEl = () => [...document.querySelectorAll<HTMLElement>('.sky-labels > div')].find((el) => el.textContent === '오리온자리')!;
  function lookAtOrion(when: Date) {
    const h = starHorizontal(orion, PLACES[0], when);
    expect(h.altDeg).toBeGreaterThan(10); // 이름이 지평선 위에 있어야 시험이 뜻이 있다
    scene.update(PLACES[0], when);
    scene.resize(800, 400, 1);
    scene.setOptions({ lines: true, names: true });
    scene.setView({ azDeg: h.azDeg, altDeg: h.altDeg, fovDeg: 70 });
    flushFrame();
  }

  test('hidden in full daylight while the cardinal letters stay', () => {
    lookAtOrion(new Date('2026-04-20T03:00:00Z')); // 서울 정오, 오리온은 낮하늘 위
    expect(nameEl().style.display).toBe('none');
    const shown = [...document.querySelectorAll<HTMLElement>('.sky-labels > div')].filter((el) => el.style.display !== 'none');
    expect(shown.some((el) => ['북', '동', '남', '서'].includes(el.textContent!))).toBe(true);
  });

  test('shown at night with full opacity', () => {
    lookAtOrion(new Date('2026-01-20T13:00:00Z')); // 서울 22:00
    expect(nameEl().style.display).toBe('block');
    expect(Number(nameEl().style.opacity || '1')).toBe(1);
  });
});
