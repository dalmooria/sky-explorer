// @vitest-environment jsdom
import type * as THREE from 'three';
import { type Mock, afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { SkyData, Star } from '../data/load';
import { starHorizontal } from '../astro/stars';
import { PLACES } from '../data/places';
import { EYE_HEIGHT_M } from '../world/character-model';
import { heightAt } from '../world/terrain';
import { SkyScene, type StillRequest } from './sky-scene';
import { skyLook } from './atmosphere';
import { Color } from 'three';
import { PALETTES } from '../world/palette';
import { createFakeContext } from '../observe/fake-context';
import type { CharacterPose, WorldLayer } from '../world/world-layer';
import type { Climate } from '../astro/types';

/** 세계 층을 진짜로 만들되, 장면이 넣어 준 값을 기록한다(층 자체는 기후대와 밝기를 읽는 길이 없다). */
interface WorldRecord {
  layer: WorldLayer;
  climate: Climate;
  light: number | null;
  character: CharacterPose | null;
  dispose: Mock<() => void>;
}
const noop = () => {};
const worlds = vi.hoisted(() => [] as unknown[]);
vi.mock('../world/world-layer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../world/world-layer')>();
  return {
    ...actual,
    createWorldLayer: (options: { climate: Climate; quality: 'low' | 'high' }) => {
      const layer = actual.createWorldLayer(options);
      const record: WorldRecord = { layer, climate: options.climate, light: null, character: null, dispose: vi.fn(noop) };
      const { setClimate, setLight, setCharacter, dispose } = layer;
      layer.setClimate = (c) => {
        record.climate = c;
        setClimate(c);
      };
      layer.setLight = (l) => {
        record.light = l;
        setLight(l);
      };
      layer.setCharacter = (p) => {
        record.character = { ...p };
        setCharacter(p);
      };
      layer.dispose = () => {
        record.dispose();
        dispose();
      };
      worlds.push(record);
      return layer;
    },
  };
});
/** 천체 층의 update 호출을 센다(층은 진짜로 만든다). */
const bodyUpdates = vi.hoisted(() => ({ calls: [] as Array<{ place: unknown; when: Date }> }));
vi.mock('./bodies-layer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./bodies-layer')>();
  return {
    ...actual,
    createBodiesLayer: (...args: Parameters<typeof actual.createBodiesLayer>) => {
      const layer = actual.createBodiesLayer(...args);
      const update = layer.update.bind(layer);
      layer.update = (place, when) => {
        bodyUpdates.calls.push({ place, when });
        return update(place, when);
      };
      return layer;
    },
  };
});
const lastWorld = () => (worlds as WorldRecord[])[worlds.length - 1];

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
  worlds.length = 0;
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
    scene.setOptions({ lines: true, names: true, art: false });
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
  const always = () => 0.5; // 첫 별똥별 ≈ 13.9초(평균 간격 20초)

  test('meteors appear with the injected random source and can be switched off', () => {
    scene.dispose();
    scene = new SkyScene(canvas, data, { ...deps(), random: always });
    scene.update(PLACES[0], new Date('2026-11-20T12:00:00Z'));
    runFrames(0, 13_900);
    expect(scene.ambience().meteorVisible).toBe(true);
    scene.setEffects({ meteors: false });
    expect(scene.ambience().meteorVisible).toBe(false);
    runFrames(14_000, 200_000, 250);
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
    scene.setOptions({ lines: true, names: true, art: false });
    scene.setView({ azDeg: h.azDeg, altDeg: h.altDeg, fovDeg: 70 });
    flushFrame();
  }

  test('hidden in full daylight while the cardinal letters stay', () => {
    lookAtOrion(new Date('2026-04-20T03:00:00Z')); // 서울 정오, 오리온은 낮하늘 위
    expect(nameEl().style.display).toBe('none');
    const shown = [...document.querySelectorAll<HTMLElement>('.sky-labels > div')].filter((el) => el.style.display !== 'none');
    expect(shown.some((el) => ['북', '동', '남', '서'].includes(el.textContent!))).toBe(true);
  });

  test('a scene used alone starts with its default options: names shown without any setOptions call (fix wave B 5)', () => {
    const when = new Date('2026-01-20T13:00:00Z');
    const h = starHorizontal(orion, PLACES[0], when);
    scene.update(PLACES[0], when);
    scene.resize(800, 400, 1);
    scene.setView({ azDeg: h.azDeg, altDeg: h.altDeg, fovDeg: 70 });
    flushFrame();
    expect(nameEl().style.display).toBe('block');
  });

  test('shown at night with full opacity', () => {
    lookAtOrion(new Date('2026-01-20T13:00:00Z')); // 서울 22:00
    expect(nameEl().style.display).toBe('block');
    expect(Number(nameEl().style.opacity || '1')).toBe(1);
  });
});

// --- 세계 층 (2단계 작업 8) ---
describe('world layer', () => {
  type Internals = {
    scene: THREE.Scene;
    labels: { layout: (...a: unknown[]) => void };
    layers: Record<string, { object: THREE.Object3D }> & { world: WorldLayer };
  };
  const internals = () => scene as unknown as Internals;
  const view = { azDeg: 200, altDeg: 20, fovDeg: 60 };
  const skyKeys = ['stars', 'milkyWay', 'lines', 'bodies', 'dome', 'meteors'];
  const skyMatrices = () => {
    internals().scene.updateMatrixWorld(true);
    return skyKeys.map((k) => internals().layers[k].object.matrixWorld.toArray());
  };
  const labelPositions = () =>
    [...document.querySelectorAll<HTMLElement>('.sky-labels > div')]
      .filter((el) => ['북', '오리온자리'].includes(el.textContent!))
      .map((el) => [el.textContent, el.style.display, el.style.transform]);
  const placeNamed = (id: string) => PLACES.find((p) => p.id === id)!;
  const when = new Date('2026-11-20T12:00:00Z');

  test('the camera stays at the origin and the world group moves by -position', () => {
    scene.setView(view);
    const want = scene.camera.quaternion.clone();
    scene.setCameraPose({ position: [5, 3, -7], view });
    expect(scene.camera.position.toArray()).toEqual([0, 0, 0]);
    expect(lastWorld().layer.object.position.toArray()).toEqual([-5, -3, 7]);
    expect(scene.camera.quaternion.toArray()).toEqual(want.toArray());
    expect(scene.camera.fov).toBe(60);
  });

  test('setView keeps the position and changes only the view', () => {
    scene.setCameraPose({ position: [5, 3, -7], view });
    scene.setView({ ...view, azDeg: 10 });
    expect(lastWorld().layer.object.position.toArray()).toEqual([-5, -3, 7]);
  });

  test('before any pose the world stands at the site centre at eye height', () => {
    const p = lastWorld().layer.object.position;
    expect(p.x).toBe(-0);
    expect(-p.y).toBeCloseTo(heightAt(0, 0) + EYE_HEIGHT_M, 10);
    expect(p.z).toBe(-0);
  });

  test('sky layers keep their world matrices', () => {
    scene.update(PLACES[0], when);
    const before = skyMatrices();
    scene.setCameraPose({ position: [5, 3, -7], view });
    expect(skyMatrices()).toEqual(before);
  });

  test('labels stay where they were', () => {
    scene.resize(800, 400, 1);
    scene.setOptions({ lines: true, names: true, art: false });
    scene.setView(view);
    flushFrame();
    const before = labelPositions();
    expect(before.length).toBeGreaterThan(0);
    scene.setCameraPose({ position: [5, 3, -7], view });
    flushFrame();
    expect(labelPositions()).toEqual(before);
  });

  test('a position-only change does not lay the labels out again', () => {
    scene.setCameraPose({ position: [0, 3, 0], view });
    flushFrame(); // 이름표를 한 번 놓고 가라앉힌다
    const layout = vi.spyOn(internals().labels, 'layout');
    for (let i = 1; i <= 100; i++) {
      scene.setCameraPose({ position: [i, 3, -i], view });
      flushFrame();
    }
    expect(layout).toHaveBeenCalledTimes(0);
    scene.setCameraPose({ position: [101, 3, -101], view: { ...view, azDeg: 10 } });
    flushFrame();
    expect(layout).toHaveBeenCalledTimes(1);
  });

  test('depth: world is opaque and writes depth; transparent sky layers test but do not write', () => {
    const world = lastWorld().layer.object;
    const meshes: THREE.Mesh[] = [];
    world.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });
    expect(meshes.length).toBeGreaterThan(0);
    for (const m of meshes) {
      const mat = m.material as THREE.Material;
      expect(mat.transparent).toBe(false);
      expect(mat.depthTest).toBe(true);
      expect(mat.depthWrite).toBe(true);
    }
    let transparent = 0;
    internals().scene.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (!mat || meshes.includes(o as THREE.Mesh)) return;
      if (mat.transparent) {
        transparent++;
        expect(mat.depthTest).toBe(true);
        expect(mat.depthWrite).toBe(false);
      }
    });
    expect(transparent).toBeGreaterThan(0);
    const dome = internals().layers.dome.object;
    for (const m of meshes) expect(dome.renderOrder).toBeLessThan(m.renderOrder);
  });

  test('climate follows the place', () => {
    scene.update(placeNamed('tromso'), when);
    expect(lastWorld().climate).toBe('polar');
    scene.update(placeNamed('cairo'), when);
    expect(lastWorld().climate).toBe('arid');
  });

  test('ground light follows the sun altitude', () => {
    scene.update(PLACES[0], when);
    const sunAlt = (at: Date) => {
      scene.update(PLACES[0], at);
      return (scene as unknown as { sunAltDeg: number }).sunAltDeg;
    };
    expect(sunAlt(new Date('2026-11-20T12:00:00Z'))).toBeLessThan(-6);
    expect(lastWorld().light).toBe(0.08);
    expect(sunAlt(new Date('2026-06-20T03:00:00Z'))).toBeGreaterThan(6);
    expect(lastWorld().light).toBe(1);
  });

  test('a context restore keeps character, climate, light, pose and view', () => {
    scene.update(placeNamed('cairo'), new Date('2026-06-20T10:00:00Z'));
    const pose = { x: 3, z: -2, headingDeg: 90, bobM: 0.05, visible: true };
    scene.setCharacter(pose);
    scene.setCameraPose({ position: [5, 3, -7], view });
    const old = lastWorld();
    const count = worlds.length;
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(worlds.length).toBe(count + 1);
    const now = lastWorld();
    expect(now).not.toBe(old);
    expect(now.character).toEqual(pose);
    expect(now.climate).toBe('arid');
    expect(now.light).toBe(old.light);
    expect(now.layer.object.position.toArray()).toEqual([-5, -3, 7]);
    expect(scene.camera.fov).toBe(60);
    expect(scene.camera.position.toArray()).toEqual([0, 0, 0]);
  });

  test('a restore keeps the view of the pose', () => {
    scene.setCameraPose({ position: [5, 3, -7], view });
    const ref = scene.camera.quaternion.clone();
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(scene.camera.quaternion.toArray()).toEqual(ref.toArray());
  });

  test('the low quality survives a restore', () => {
    scene.dispose();
    scene = new SkyScene(canvas, data, { ...deps(), quality: 'low' });
    const names = () => lastWorld().layer.object.children.map((c) => c.name);
    const before = names();
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(names()).toEqual(before);
    // 저사양도 장식은 단순한 상자로 남는다(막힌 칸이 보이지 않는 벽이 되지 않게).
    expect(before).toContain('decor');
  });

  test('resize keeps the world position and the character', () => {
    const pose = { x: 3, z: -2, headingDeg: 90, bobM: 0, visible: true };
    scene.setCharacter(pose);
    scene.setCameraPose({ position: [5, 3, -7], view });
    scene.resize(640, 480, 2);
    expect(lastWorld().layer.object.position.toArray()).toEqual([-5, -3, 7]);
    expect(lastWorld().character).toEqual(pose);
  });

  test('before-render listeners run once per frame, before drawing, with dt capped at 250 ms', () => {
    const calls: number[] = [];
    const order: string[] = [];
    const off = scene.onBeforeRender((dt) => {
      calls.push(dt);
      order.push('listener');
    });
    renderer.render.mockImplementation(() => order.push('render'));
    flushFrame(0);
    flushFrame(16);
    flushFrame(5016);
    expect(calls).toEqual([0, 16, 250]);
    expect(order).toEqual(['listener', 'render', 'listener', 'render', 'listener', 'render']);
    off();
    flushFrame(5032);
    expect(calls.length).toBe(3);
  });

  test('a throwing listener is logged once, does not stop the loop or the other listeners', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = vi.fn(() => {
      throw new Error('boom');
    });
    const good = vi.fn();
    scene.onBeforeRender(bad);
    scene.onBeforeRender(good);
    const drawn = renderer.render.mock.calls.length;
    flushFrame(0);
    flushFrame(16);
    flushFrame(32);
    expect(bad).toHaveBeenCalledTimes(3);
    expect(good).toHaveBeenCalledTimes(3);
    expect(renderer.render.mock.calls.length).toBe(drawn + 3);
    expect(frames.length).toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  test('a listener removed by an earlier listener in the same frame is not called that frame', () => {
    const second = vi.fn();
    let off2 = () => {};
    scene.onBeforeRender(() => off2());
    off2 = scene.onBeforeRender(second);
    flushFrame(0);
    flushFrame(16);
    expect(second).not.toHaveBeenCalled();
  });

  test('listeners are not called while the context is lost nor for one-off draws', () => {
    const listener = vi.fn();
    scene.onBeforeRender(listener);
    scene.resize(800, 400, 1);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(listener).not.toHaveBeenCalled();
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    flushFrame(100);
    expect(listener).not.toHaveBeenCalled();
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(listener).not.toHaveBeenCalled();
    flushFrame(200);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('setRendering(false) stops frames and listeners; true draws once and resumes', () => {
    const listener = vi.fn();
    scene.onBeforeRender(listener);
    flushFrame(0);
    expect(listener).toHaveBeenCalledTimes(1);
    scene.setRendering(false);
    expect(frames.length).toBe(0);
    const drawn = renderer.render.mock.calls.length;
    scene.update(placeNamed('cairo'), new Date('2026-06-20T10:00:00Z'));
    scene.resize(800, 400, 1);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(frames.length).toBe(0);
    expect(renderer.render.mock.calls.length).toBe(drawn);
    scene.setRendering(true);
    expect(renderer.render.mock.calls.length).toBe(drawn + 1);
    expect(lastWorld().climate).toBe('arid');
    expect(lastWorld().light).toBe(1);
    expect(frames.length).toBe(1);
    expect(listener).toHaveBeenCalledTimes(1);
    flushFrame(1000);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenLastCalledWith(0);
  });

  test('setRendering(true) does not resume while the context is lost or after dispose', () => {
    scene.setRendering(false);
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    const drawn = renderer.render.mock.calls.length;
    scene.setRendering(true);
    expect(renderer.render.mock.calls.length).toBe(drawn);
    expect(frames.length).toBe(0);
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(frames.length).toBe(1);
    scene.setRendering(false);
    scene.dispose();
    scene.setRendering(true);
    expect(frames.length).toBe(0);
  });

  test('a restore while paused does not schedule frames', () => {
    scene.setRendering(false);
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(frames.length).toBe(0);
    scene.setRendering(true);
    expect(frames.length).toBe(1);
  });

  test('walking pose draws at most 50 objects', () => {
    scene.setCameraPose({ position: [5, 3, -7], view });
    scene.setCharacter({ x: 3, z: -2, headingDeg: 90, bobM: 0, visible: true });
    let count = 0;
    const visit = (o: THREE.Object3D) => {
      if (!o.visible) return;
      const t = o as THREE.Mesh;
      if (t.isMesh || (o as THREE.Points).isPoints || (o as THREE.LineSegments).isLineSegments) count++;
      o.children.forEach(visit);
    };
    visit(internals().scene);
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThanOrEqual(50);
  });

  test('dispose disposes the world layer', () => {
    const w = lastWorld();
    scene.dispose();
    expect(w.dispose).toHaveBeenCalled();
  });
});

describe('paused rendering (map open)', () => {
  const t0 = new Date('2026-11-20T12:00:00Z');
  const placeNamed = (id: string) => PLACES.find((p) => p.id === id)!;
  test('updates while paused only store the latest; resuming applies once with the last values', () => {
    scene.setRendering(false);
    bodyUpdates.calls.length = 0;
    for (let i = 1; i <= 60; i++) scene.update(PLACES[0], new Date(t0.getTime() + i * 60_000));
    scene.update(placeNamed('cairo'), new Date('2026-06-20T10:00:00Z'));
    expect(bodyUpdates.calls).toHaveLength(0);
    scene.setRendering(true);
    expect(bodyUpdates.calls).toHaveLength(1);
    expect(bodyUpdates.calls[0].when.toISOString()).toBe('2026-06-20T10:00:00.000Z');
    expect((bodyUpdates.calls[0].place as { id: string }).id).toBe('cairo');
    expect(lastWorld().climate).toBe('arid');
    scene.setRendering(true);
    expect(bodyUpdates.calls).toHaveLength(1);
  });

  test('resuming without a change applies nothing', () => {
    scene.setRendering(false);
    bodyUpdates.calls.length = 0;
    scene.setRendering(true);
    expect(bodyUpdates.calls).toHaveLength(0);
  });

  test('a context restore while paused rebuilds with the latest values and resuming then draws', () => {
    scene.setRendering(false);
    scene.update(placeNamed('cairo'), new Date('2026-06-20T10:00:00Z'));
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(lastWorld().climate).toBe('arid');
    expect(lastWorld().light).toBe(1);
    const before = renderer.render.mock.calls.length;
    scene.setRendering(true);
    expect(renderer.render.mock.calls.length).toBeGreaterThan(before);
    expect(lastWorld().climate).toBe('arid');
  });
});

// --- 대상 표식과 투영 (3단계 작업 7) ---
describe('target markers layer', () => {
  type MarkerInternals = {
    scene: THREE.Scene;
    skyGroup: THREE.Group;
    layers: {
      markers: { object: THREE.Points; ids: string[] };
      stars: { object: THREE.Points };
      lines: { object: THREE.LineSegments };
    };
  };
  const internals = () => scene as unknown as MarkerInternals;
  const markerPositions = () => Array.from((internals().layers.markers.object.geometry.getAttribute('position') as THREE.BufferAttribute).array);
  const uniforms = (o: THREE.Object3D) => (o as THREE.Points).material as THREE.ShaderMaterial;
  const night = new Date('2026-11-20T12:00:00Z'); // 서울 21:00
  const noon = new Date('2026-11-20T03:00:00Z'); // 서울 12:00

  test('markers sit in the scene next to the sun/moon/planet layer, not inside the rotated star group', () => {
    const { markers, stars } = internals().layers;
    expect(markers.object.parent).toBe(internals().scene);
    expect(markers.object.parent).not.toBe(internals().skyGroup);
    expect(markers.ids.length).toBeGreaterThan(0);
    // 별의 층의 점 개수는 그대로다: 표식은 별이 아니다.
    expect(stars.object.geometry.getAttribute('position').count).toBe(data.stars.length);
    expect(markers.object.geometry.getAttribute('position').count).toBe(markers.ids.length);
  });

  test('daylight fades the markers with the same gain as the constellation lines', () => {
    const ratio = () => {
      const { markers, lines } = internals().layers;
      return [uniforms(markers.object).uniforms.uOpacity.value as number, uniforms(lines.object).uniforms.uOpacity.value as number];
    };
    scene.update(PLACES[0], night);
    const [m1, l1] = ratio();
    expect(m1).toBeGreaterThan(0);
    scene.update(PLACES[0], noon);
    const [m0, l0] = ratio();
    expect(m0).toBe(0);
    expect(l0).toBe(0);
    // 박명: 둘 다 같은 비율로 흐려진다.
    scene.update(PLACES[0], new Date('2026-11-20T08:50:00Z')); // 서울 17:50, 해가 막 진 뒤
    const [m, l] = ratio();
    expect(m / m1).toBeCloseTo(l / l1, 6);
  });

  test('rebuilt after a context restore, with positions for the current conditions', () => {
    const before = markerPositions();
    const old = internals().layers.markers.object;
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(internals().layers.markers.object).not.toBe(old);
    expect(old.parent).toBeNull();
    expect(markerPositions()).toEqual(before);
  });

  test('updates while rendering is paused apply once on resume', () => {
    scene.update(PLACES[0], night);
    scene.setRendering(false);
    const spy = vi.spyOn(internals().layers.markers as unknown as { update: () => void }, 'update');
    const before = markerPositions();
    for (let i = 1; i <= 5; i++) scene.update(PLACES[0], new Date(night.getTime() + i * 3_600_000));
    expect(spy).toHaveBeenCalledTimes(0);
    expect(markerPositions()).toEqual(before);
    scene.setRendering(true);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(markerPositions()).not.toEqual(before);
  });

  test('the horizon rule is pinned: world height comes from the identity-placed object, and the fragment drops negative heights', () => {
    const { markers } = internals().layers;
    internals().scene.updateMatrixWorld(true);
    expect(markers.object.matrixWorld.toArray()).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); // 장면 y 가 곧 세계 y
    const mat = uniforms(markers.object);
    expect(mat.vertexShader).toMatch(/vUp = world\.y;/);
    expect(mat.fragmentShader).toMatch(/if \(vUp < 0\.0\) discard;/);
    expect(mat.fragmentShader).not.toMatch(/vUp\s*[<>]=?\s*[1-9-]/);
  });
});

describe('projectUnclipped', () => {
  beforeEach(() => scene.resize(800, 400, 1));

  test('on-screen points equal projectHorizontal', () => {
    scene.setView({ azDeg: 180, altDeg: 20, fovDeg: 70 });
    const h = { azDeg: 190, altDeg: 25 };
    expect(scene.projectUnclipped(h)).toEqual(scene.projectHorizontal(h));
  });

  test('off-screen points still get a position outside the viewport; behind the camera is null', () => {
    scene.setView({ azDeg: 180, altDeg: 20, fovDeg: 70 });
    expect(scene.projectHorizontal({ azDeg: 180, altDeg: 85 })).toBeNull();
    const p = scene.projectUnclipped({ azDeg: 180, altDeg: 85 })!;
    expect(p.y).toBeLessThan(0);
    expect(scene.projectUnclipped({ azDeg: 0, altDeg: 20 })).toBeNull();
  });
});

describe('projectHorizontal', () => {
  beforeEach(() => scene.resize(800, 400, 1));

  test('the direction of the view centre maps to the canvas centre', () => {
    scene.setView({ azDeg: 130, altDeg: 25, fovDeg: 70 });
    const p = scene.projectHorizontal({ azDeg: 130, altDeg: 25 })!;
    expect(p.x).toBeCloseTo(400, 3);
    expect(p.y).toBeCloseTo(200, 3);
  });

  test('facing south, larger azimuth (toward west) is to the right; higher altitude is smaller y', () => {
    scene.setView({ azDeg: 180, altDeg: 20, fovDeg: 70 });
    const right = scene.projectHorizontal({ azDeg: 190, altDeg: 20 })!;
    expect(right.x).toBeGreaterThan(400);
    const left = scene.projectHorizontal({ azDeg: 170, altDeg: 20 })!;
    expect(left.x).toBeLessThan(400);
    const up = scene.projectHorizontal({ azDeg: 180, altDeg: 30 })!;
    expect(up.y).toBeLessThan(200);
  });

  test('behind the camera and outside the viewport give null', () => {
    scene.setView({ azDeg: 180, altDeg: 20, fovDeg: 70 });
    expect(scene.projectHorizontal({ azDeg: 0, altDeg: 20 })).toBeNull();
    expect(scene.projectHorizontal({ azDeg: 180, altDeg: 85 })).toBeNull();
    expect(scene.projectHorizontal({ azDeg: 180, altDeg: 20 })).not.toBeNull();
  });

  test('moving the camera position in walk view does not change the result for a direction', () => {
    const view = { azDeg: 200, altDeg: 20, fovDeg: 60 };
    scene.setCameraPose({ position: [0, 1.6, 0], view });
    const a = scene.projectHorizontal({ azDeg: 205, altDeg: 22 });
    scene.setCameraPose({ position: [30, 2.5, -12], view });
    expect(scene.projectHorizontal({ azDeg: 205, altDeg: 22 })).toEqual(a);
  });

  test('uses the same projection as the labels (the south letter sits where the label is placed)', () => {
    scene.setView({ azDeg: 180, altDeg: 10, fovDeg: 70 });
    flushFrame();
    const south = [...document.querySelectorAll<HTMLElement>('.sky-labels > div')].find((el) => el.textContent === '남')!;
    const m = /translate\(([\d.-]+)px, ([\d.-]+)px\)/.exec(south.style.transform)!;
    const p = scene.projectHorizontal({ azDeg: 180, altDeg: 2 })!; // CARDINAL_ALT_DEG
    expect(p.x).toBeCloseTo(Number(m[1]), 0);
    expect(p.y).toBeCloseTo(Number(m[2]), 0);
  });
});

// --- 정지 화면 (4단계 작업 10B) ---
describe('captureStill', () => {
  type StillInternals = {
    scene: THREE.Scene;
    skyGroup: THREE.Group;
    rendering: boolean;
    conditions: { place: { id: string }; when: Date } | null;
    view: unknown;
    options: unknown;
    effects: unknown;
    adaptation: number;
    cameraPosition: unknown;
    width: number;
    height: number;
    pixelRatio: number;
    sunAltDeg: number;
    climate: string;
    labelsDirty: boolean;
    layers: {
      world: { object: THREE.Object3D };
      meteors: { object: THREE.Object3D; started: number };
      stars: { object: THREE.Points };
      lines: { object: THREE.Object3D };
    };
  };
  const internals = () => scene as unknown as StillInternals;
  const sydney = PLACES.find((p) => p.id === 'sydney')!;
  const live = { place: PLACES[0], when: new Date('2026-11-20T12:00:00Z') };
  const liveView = { azDeg: 180, altDeg: 10, fovDeg: 70 };
  let copyTo: Mock<(source: HTMLCanvasElement, into: HTMLCanvasElement) => void>;
  let order: string[];
  let renders: ReturnType<typeof renderSnapshot>[];

  /** 장면의 모든 셰이더 값과 보이기 여부(그리는 순간의 상태). */
  function uniformsOf(root: THREE.Object3D) {
    const out: unknown[] = [];
    root.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.ShaderMaterial | undefined;
      const u = mat && 'uniforms' in mat ? mat.uniforms : {};
      out.push([
        o.type,
        o.visible,
        Object.entries(u ?? {}).map(([k, v]) => {
          const val = v.value as unknown;
          if (typeof val === 'number' || typeof val === 'boolean') return [k, val];
          if (val && typeof (val as { toArray?: unknown }).toArray === 'function') return [k, (val as { toArray: () => number[] }).toArray()];
          return [k, val === null ? null : typeof val];
        }),
      ]);
    });
    return out;
  }
  function renderSnapshot() {
    const i = internals();
    return {
      sky: i.skyGroup.matrix.toArray(),
      quaternion: scene.camera.quaternion.toArray(),
      fov: scene.camera.fov,
      world: i.layers.world.object.visible,
      meteors: i.layers.meteors.object.visible,
      lines: i.layers.lines.object.visible,
      time: (i.layers.stars.object.material as THREE.ShaderMaterial).uniforms.uTime.value as number,
      starGain: (i.layers.stars.object.material as THREE.ShaderMaterial).uniforms.uGain.value as number,
      uniforms: uniformsOf(i.scene),
    };
  }
  /** 장면의 살아 있는 상태 전부. */
  function liveState() {
    const i = internals();
    return {
      place: i.conditions?.place.id,
      when: i.conditions?.when.toISOString(),
      view: i.view,
      options: i.options,
      effects: i.effects,
      adaptation: i.adaptation,
      ambience: scene.ambience(),
      cameraPosition: i.cameraPosition,
      quaternion: scene.camera.quaternion.toArray(),
      fov: scene.camera.fov,
      aspect: scene.camera.aspect,
      size: [i.width, i.height, i.pixelRatio, canvas.width, canvas.height],
      rendering: i.rendering,
      frames: frames.length,
      sunAltDeg: i.sunAltDeg,
      climate: i.climate,
      world: lastWorld().climate,
      light: lastWorld().light,
      worldPosition: i.layers.world.object.position.toArray(),
      meteorsStarted: i.layers.meteors.started,
      labelsDirty: i.labelsDirty,
      labels: document.querySelector('.sky-labels')!.outerHTML,
      sky: i.skyGroup.matrix.toArray(),
      uniforms: uniformsOf(i.scene),
    };
  }
  function stillCanvas() {
    const into = document.createElement('canvas');
    const fake = createFakeContext();
    into.getContext = (() => fake.ctx) as unknown as HTMLCanvasElement['getContext'];
    // 가짜 컨텍스트는 font 를 호출마다 적지 않으므로, 글자를 쓸 때의 글꼴을 따로 적는다.
    const fonts = new Map<string, string>();
    const fillText = fake.ctx.fillText.bind(fake.ctx);
    fake.ctx.fillText = (text: string, x: number, y: number) => {
      fonts.set(text, fake.ctx.font);
      fillText(text, x, y);
    };
    return { into, log: fake.log, fonts };
  }
  const req = (over: Partial<StillRequest> = {}): StillRequest => ({
    place: sydney,
    when: new Date('2026-01-15T12:00:00Z'),
    view: { azDeg: 90, altDeg: 40, fovDeg: 60 },
    options: { lines: false, names: true, art: false },
    ...over,
  });

  beforeEach(() => {
    scene.dispose();
    document.body.replaceChildren();
    canvas = document.createElement('canvas');
    document.body.appendChild(canvas);
    order = [];
    renders = [];
    copyTo = vi.fn(() => void order.push('copy'));
    scene = new SkyScene(canvas, data, { ...deps(), copyTo });
    renderer.render.mockImplementation(() => {
      order.push('render');
      renders.push(renderSnapshot());
    });
    scene.update(live.place, live.when);
    scene.resize(800, 400, 2);
    canvas.width = 1600; // 가짜 렌더러는 캔버스 크기를 정하지 않는다
    canvas.height = 800;
    scene.setOptions({ lines: true, names: false, art: false });
    scene.setView(liveView);
    flushFrame(1000);
    flushFrame(1016);
    order.length = 0;
    renders.length = 0;
  });

  /** 같은 조건을 살아 있는 장면에 걸었을 때 그리는 순간의 상태(비교용, 마지막에만 부른다). */
  function expectedFor(r: StillRequest) {
    scene.update(r.place, r.when);
    scene.setView(r.view);
    return { sky: internals().skyGroup.matrix.toArray(), quaternion: scene.camera.quaternion.toArray(), fov: scene.camera.fov };
  }

  test('draws once with the requested place, instant and view, then copies once into a canvas of the live pixel size', () => {
    const { into } = stillCanvas();
    const r = req();
    expect(scene.captureStill(r, into)).toBe(true);
    expect(order).toEqual(['render', 'copy', 'render']); // 정지 화면, 옮기기, 살아 있는 화면 되돌리기
    expect(copyTo).toHaveBeenCalledWith(canvas, into);
    expect([into.width, into.height]).toEqual([1600, 800]);
    const setSizes = renderer.setSize.mock.calls.length;
    scene.captureStill(r, stillCanvas().into);
    expect(renderer.setSize.mock.calls.length).toBe(setSizes); // 렌더러의 크기를 바꾸지 않는다
    const still = renders[0];
    expect(still.lines).toBe(false);
    const want = expectedFor(r);
    expect(still.sky).toEqual(want.sky);
    expect(still.quaternion).toEqual(want.quaternion);
    expect(still.fov).toBe(60);
  });

  test('leaves every piece of live state as it was, also for two calls in a row with different requests', () => {
    const before = liveState();
    scene.captureStill(req(), stillCanvas().into);
    expect(liveState()).toEqual(before);
    scene.captureStill(req({ place: PLACES[0], when: new Date('2026-06-20T03:00:00Z'), view: { azDeg: 10, altDeg: 80, fovDeg: 90 }, options: { lines: true, names: false, art: false } }), stillCanvas().into);
    expect(liveState()).toEqual(before);
  });

  test('the last draw after the call uses the live conditions', () => {
    const liveDraw = renderSnapshot();
    scene.captureStill(req(), stillCanvas().into);
    expect(renders).toHaveLength(2);
    expect(renders[1]).toEqual(liveDraw);
    expect(renders[0].sky).not.toEqual(liveDraw.sky);
  });

  test('while rendering is off: still drawn, stays off, loop not restarted, no second draw; resuming draws the live sky', () => {
    scene.setRendering(false);
    const before = liveState();
    expect(scene.captureStill(req(), stillCanvas().into)).toBe(true);
    expect(order).toEqual(['render', 'copy']);
    expect(liveState()).toEqual(before);
    expect(frames).toHaveLength(0);
    expect(internals().rendering).toBe(false);
    scene.setRendering(true);
    expect(renders[renders.length - 1].sky).toEqual(before.sky);
    expect(renders[renders.length - 1].quaternion).toEqual(before.quaternion);
  });

  test('a copy that throws gives false and the state is restored', () => {
    const before = liveState();
    copyTo.mockImplementation(() => {
      throw new Error('tainted');
    });
    expect(scene.captureStill(req(), stillCanvas().into)).toBe(false);
    expect(liveState()).toEqual(before);
  });

  test('while the context is lost: no draw, no copy, false', () => {
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    const { into, log } = stillCanvas();
    const drawn = renderer.render.mock.calls.length;
    expect(scene.captureStill(req(), into)).toBe(false);
    expect(renderer.render.mock.calls.length).toBe(drawn);
    expect(copyTo).not.toHaveBeenCalled();
    expect(log.calls).toHaveLength(0);
  });

  test('world and meteor layers are hidden in the still draw and back afterwards; the flying meteor keeps flying', () => {
    scene.dispose();
    scene = new SkyScene(canvas, data, { ...deps(), copyTo, random: () => 0.5 });
    scene.update(live.place, live.when);
    runFrames(0, 13_900);
    const meteors = internals().layers.meteors;
    expect(meteors.object.visible).toBe(true);
    expect(internals().layers.world.object.visible).toBe(true);
    const started = meteors.started;
    renders.length = 0;
    scene.captureStill(req(), stillCanvas().into);
    expect(renders[0].world).toBe(false);
    expect(renders[0].meteors).toBe(false);
    expect(renders[1].world).toBe(true);
    expect(renders[1].meteors).toBe(true);
    expect(meteors.object.visible).toBe(true);
    flushFrame(14_000);
    expect(meteors.object.visible).toBe(true);
    expect(meteors.started).toBe(started);
  });

  test('twinkle is frozen at a fixed value and the eyes are fully adapted in the still; the live clock and adaptation are kept', () => {
    scene.setAdaptation(0);
    flushFrame(5000);
    renders.length = 0;
    scene.captureStill(req({ place: PLACES[0], when: live.when }), stillCanvas().into);
    const a = renders[0];
    flushFrame(9000);
    renders.length = 0;
    scene.captureStill(req({ place: PLACES[0], when: live.when }), stillCanvas().into);
    expect(renders[0].time).toBe(a.time); // 시계가 흘러도 같은 값
    expect(renders[0].time).not.toBe(9);
    expect(renders[1].time).toBe(9);
    const look = skyLook(internals().sunAltDeg, 0, 1);
    expect(renders[0].starGain).toBeGreaterThan(renders[1].starGain);
    expect(scene.ambience().adaptation).toBeLessThan(1);
    expect(look.starGain).toBeGreaterThan(0);
  });

  test('the still star gain is exactly skyLook(sun altitude, moon wash, 1) of the request', () => {
    scene.setAdaptation(0.2);
    renders.length = 0;
    scene.captureStill(req({ place: PLACES[0], when: live.when }), stillCanvas().into);
    const i = internals() as unknown as { sunAltDeg: number; moonWashLevel: number };
    expect(renders[0].starGain).toBe(skyLook(i.sunAltDeg, i.moonWashLevel, 1).starGain);
    expect(renders[1].starGain).toBe(skyLook(i.sunAltDeg, i.moonWashLevel, 0.2).starGain);
  });

  test('a context lost during the still render gives false and no live redraw', () => {
    let lost = false;
    renderer.render.mockImplementation(() => {
      order.push('render');
      lost = true;
    });
    (renderer as unknown as { getContext: () => unknown }).getContext = () => ({ isContextLost: () => lost });
    expect(scene.captureStill(req(), stillCanvas().into)).toBe(false);
    expect(order).toEqual(['render']);
  });

  test('an into without a 2D context gives false even with an injected copy', () => {
    const into = document.createElement('canvas');
    into.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(scene.captureStill(req(), into)).toBe(false);
    warn.mockRestore();
  });

  test('with rendering off the sky group world matrix is the live one again', () => {
    // three 의 render 처럼 그리기 전에 장면의 세계 행렬을 계산한다.
    renderer.render.mockImplementation(() => internals().scene.updateMatrixWorld());
    scene.setRendering(false);
    const g = internals().skyGroup;
    g.updateMatrixWorld(true);
    const before = g.matrixWorld.toArray();
    scene.captureStill(req(), stillCanvas().into);
    expect(g.matrixWorld.toArray()).toEqual(before);
  });

  describe('ground below the horizon', () => {
    /** 2D 호출에서 땅을 채운 사각형(캔버스 픽셀)과 그 색. */
    const groundFill = (log: ReturnType<typeof stillCanvas>['log']) => {
      const fills = log.calls.filter((c) => c.op === 'fillRect');
      return fills.map((c) => ({ y: c.args[1] as number, h: c.args[3] as number, x: c.args[0] as number, w: c.args[2] as number, color: c.style.fillStyle }));
    };
    const at = (view: { azDeg: number; altDeg: number; fovDeg: number }) => {
      const s = stillCanvas();
      scene.captureStill(req({ place: live.place, when: live.when, view }), s.into);
      return { fills: groundFill(s.log), log: s.log };
    };
    // 살아 있는 땅(높이 0, 반지름 600 m 의 둘레 바닥)은 눈높이의 카메라에서 지평선보다 atan(높이/600) 만큼 아래에서 끝난다.
    const eyeY = heightAt(0, 0) + EYE_HEIGHT_M;
    const dipDeg = (Math.atan2(eyeY, 600) * 180) / Math.PI;
    const horizonY = (alt: number, fov: number, dip = dipDeg) => 200 * (1 + Math.tan(((alt + dip) * Math.PI) / 180) / Math.tan((fov * Math.PI) / 360)) * 2;

    test('alt 0 fills the lower half, from the ground edge just below the horizon', () => {
      const { fills } = at({ azDeg: 180, altDeg: 0, fovDeg: 70 });
      expect(fills).toHaveLength(1);
      expect(fills[0].x).toBe(0);
      expect(fills[0].w).toBe(1600);
      expect(fills[0].y).toBeCloseTo(horizonY(0, 70), 6);
      expect(fills[0].y).toBeGreaterThan(400);
      expect(fills[0].y).toBeLessThan(410); // 0.3° 남짓 아래
      expect(fills[0].y + fills[0].h).toBeCloseTo(800, 6);
    });

    test('a higher camera sees the ground edge lower', () => {
      scene.setCameraPose({ position: [0, 60, 0], view: liveView });
      const { fills } = at({ azDeg: 180, altDeg: 0, fovDeg: 70 });
      expect(fills[0].y).toBeCloseTo(horizonY(0, 70, (Math.atan2(60, 600) * 180) / Math.PI), 6);
    });

    test('alt 30 fills below the lowered horizon, alt -10 below the raised one', () => {
      const up = at({ azDeg: 180, altDeg: 30, fovDeg: 70 }).fills[0];
      expect(up.y).toBeCloseTo(horizonY(30, 70), 6);
      expect(up.y).toBeGreaterThan(400);
      expect(up.y + up.h).toBeCloseTo(800, 6);
      const down = at({ azDeg: 180, altDeg: -10, fovDeg: 70 }).fills[0];
      expect(down.y).toBeCloseTo(horizonY(-10, 70), 6);
      expect(down.y).toBeLessThan(400);
      expect(down.y + down.h).toBeCloseTo(800, 6);
    });

    test('looking far down fills everything; looking at 60 degrees with a narrow field fills nothing', () => {
      const all = at({ azDeg: 180, altDeg: -60, fovDeg: 70 }).fills;
      expect(all).toHaveLength(1);
      expect(all[0].y).toBe(0);
      expect(all[0].h).toBe(800);
      expect(at({ azDeg: 180, altDeg: 60, fovDeg: 20 }).fills).toHaveLength(0);
    });

    test('the ground is drawn after the copy and before the letters', () => {
      const s = stillCanvas();
      const ops: string[] = [];
      copyTo.mockImplementation(() => void ops.push('copy'));
      scene.captureStill(req({ place: live.place, when: live.when, view: { azDeg: 180, altDeg: 10, fovDeg: 70 } }), s.into);
      const first = (op: string) => s.log.calls.findIndex((c) => c.op === op);
      expect(ops).toEqual(['copy']);
      expect(first('fillRect')).toBeGreaterThanOrEqual(0);
      expect(first('fillText')).toBeGreaterThan(first('fillRect'));
    });

    test('the colour is the live ground colour (backdrop x ground light) for a night and a day request', () => {
      /** 살아 있는 장면이 같은 조건에서 땅(둘레 바닥)에 쓰는 색: 기후대의 backdrop(선형) × 세계 층의 밝기, sRGB 로. */
      const liveGround = (place: typeof live.place, when: Date) => {
        scene.update(place, when);
        const w = lastWorld();
        const c = new Color(PALETTES[w.climate].backdrop).multiplyScalar(w.light!);
        return `#${c.getHexString()}`;
      };
      const cairo = PLACES.find((p) => p.id === 'cairo')!;
      const cases = [
        { place: live.place, when: live.when }, // 서울 밤
        { place: cairo, when: new Date('2026-06-20T10:00:00Z') }, // 카이로 낮
      ];
      const got = cases.map((c) => {
        const s = stillCanvas();
        scene.captureStill(req({ ...c, view: { azDeg: 180, altDeg: 0, fovDeg: 70 } }), s.into);
        return groundFill(s.log)[0].color;
      });
      const want = cases.map((c) => liveGround(c.place, c.when));
      expect(want[0]).not.toBe(want[1]);
      expect(got).toEqual(want);
    });
  });

  test('the live label DOM is untouched', () => {
    scene.setOptions({ lines: true, names: true, art: false });
    scene.setView({ azDeg: 100, altDeg: 10, fovDeg: 70 });
    flushFrame(2000);
    const before = document.querySelector('.sky-labels')!.outerHTML;
    scene.captureStill(req({ options: { lines: true, names: false, art: false }, view: { azDeg: 300, altDeg: 5, fovDeg: 40 } }), stillCanvas().into);
    expect(document.querySelector('.sky-labels')!.outerHTML).toBe(before);
    flushFrame(2016);
    expect(document.querySelector('.sky-labels')!.outerHTML).toBe(before);
  });

  /** 살아 있는 이름표 가운데 보이는 것의 글자와 자리(CSS px). */
  const liveLabels = () =>
    [...document.querySelectorAll<HTMLElement>('.sky-labels > div')]
      .filter((el) => el.style.display !== 'none')
      .map((el) => {
        const m = /translate\(([\d.-]+)px, ([\d.-]+)px\)/.exec(el.style.transform)!;
        return { text: el.textContent!, x: Number(m[1]), y: Number(m[2]), font: el.style.fontSize };
      });
  const texts = (log: ReturnType<typeof stillCanvas>['log']) =>
    log.calls.filter((c) => c.op === 'fillText').map((c) => ({ text: c.args[0] as string, x: c.args[1] as number, y: c.args[2] as number, font: '' }));

  test('draws the on-screen cardinal letters, and constellation names only when options.names, where the live labels would be', () => {
    // 서울 2026-11-20 21:00, 동쪽을 보면 동과 오리온자리가 화면에 있다.
    const view = { azDeg: 100, altDeg: 10, fovDeg: 70 };
    scene.setOptions({ lines: true, names: true, art: false });
    scene.setView(view);
    flushFrame(2000);
    const want = liveLabels();
    expect(want.map((l) => l.text).sort()).toEqual(['동', '오리온자리']);
    scene.setOptions({ lines: true, names: false, art: false });
    flushFrame(2016);

    const on = stillCanvas();
    scene.captureStill({ place: live.place, when: live.when, view, options: { lines: true, names: true, art: false } }, on.into);
    const got = texts(on.log);
    expect(got.map((t) => t.text).sort()).toEqual(['동', '오리온자리']);
    for (const w of want) {
      const g = got.find((t) => t.text === w.text)!;
      // 이름표의 자리는 소수 첫째 자리로 적히고, 캔버스에는 픽셀 비율 2 를 곱해 그린다.
      expect(Math.abs(g.x - w.x * 2)).toBeLessThanOrEqual(0.11);
      expect(Math.abs(g.y - w.y * 2)).toBeLessThanOrEqual(0.11);
    }
    // 글꼴 크기도 살아 있는 이름표(18px, 13px)에 픽셀 비율을 곱한 값이다.
    expect(want.find((l) => l.text === '동')!.font).toBe('18px');
    expect(want.find((l) => l.text === '오리온자리')!.font).toBe('13px');
    expect(on.fonts.get('동')).toMatch(/\b36px\b/);
    expect(on.fonts.get('오리온자리')).toMatch(/\b26px\b/);

    const off = stillCanvas();
    scene.captureStill({ place: live.place, when: live.when, view, options: { lines: true, names: false, art: false } }, off.into);
    expect(texts(off.log).map((t) => t.text)).toEqual(['동']);
  });

  test('does not call the before-render listeners', () => {
    const listener = vi.fn();
    scene.onBeforeRender(listener);
    scene.captureStill(req(), stillCanvas().into);
    scene.setRendering(false);
    scene.captureStill(req(), stillCanvas().into);
    expect(listener).not.toHaveBeenCalled();
  });

  test('the live constellation name labels keep an inherited font weight', () => {
    const el = [...document.querySelectorAll<HTMLElement>('.sky-labels > div')].find((e) => e.textContent === '오리온자리')!;
    expect(el.style.fontWeight).toBe('');
  });

  test('a request mutated after the call does not affect the scene', () => {
    const r = req({ when: new Date('2026-01-15T12:00:00Z'), place: { ...sydney } });
    scene.captureStill(r, stillCanvas().into);
    const before = liveState();
    r.when.setTime(0);
    (r.place as { latDeg: number }).latDeg = 0;
    (r.view as { azDeg: number }).azDeg = 0;
    flushFrame(3000);
    flushFrame(3016);
    const after = liveState();
    expect(after.place).toBe(before.place);
    expect(after.when).toBe(before.when);
    expect(after.sky).toEqual(before.sky);
    expect(after.view).toEqual(before.view);
  });
});

describe('setSteadyView', () => {
  test('turning it off keeps the adaptation at 1, even after a setAdaptation while steady; only a later call changes it', () => {
    scene.setAdaptation(0.4);
    scene.setSteadyView(true);
    scene.setAdaptation(0);
    runFrames(0, 500);
    scene.setSteadyView(false);
    expect(scene.ambience().adaptation).toBe(1);
    const gain = scene.ambience().look.starGain;
    runFrames(600, 1500);
    expect(scene.ambience().adaptation).toBe(1);
    expect(scene.ambience().look.starGain).toBe(gain);
    scene.setAdaptation(0);
    expect(scene.ambience().adaptation).toBe(0);
  });

  const always = () => 0.5;
  test('keeps the adaptation at 1 whatever setAdaptation is given; after turning off only a new call changes it', () => {
    scene.setSteadyView(true);
    expect(scene.ambience().adaptation).toBe(1);
    scene.setAdaptation(0);
    expect(scene.ambience().adaptation).toBe(1);
    const gain = scene.ambience().look.starGain;
    runFrames(0, 1000);
    expect(scene.ambience().adaptation).toBe(1);
    expect(scene.ambience().look.starGain).toBe(gain);
    scene.setAdaptation(0.3);
    scene.setSteadyView(false); // 판정(작업 10B 고침 1): 끌 때는 1 에서 이어 간다
    expect(scene.ambience().adaptation).toBe(1);
    scene.setAdaptation(0.3);
    expect(scene.ambience().adaptation).toBeCloseTo(0.3, 10);
    runFrames(1100, 2200); // 12 프레임 × 100 ms
    expect(scene.ambience().adaptation).toBeCloseTo(0.5, 2); // 다시 6초 비율로 오른다
  });

  test('no meteors while steady; they come back when it is turned off', () => {
    scene.dispose();
    scene = new SkyScene(canvas, data, { ...deps(), random: always });
    scene.update(PLACES[0], new Date('2026-11-20T12:00:00Z'));
    runFrames(0, 13_900);
    expect(scene.ambience().meteorVisible).toBe(true);
    scene.setSteadyView(true);
    expect(scene.ambience().meteorVisible).toBe(false);
    let seen = false;
    for (let t = 14_000; t <= 400_000; t += 250) {
      flushFrame(t);
      seen ||= scene.ambience().meteorVisible;
    }
    expect(seen).toBe(false);
    scene.setSteadyView(false);
    for (let t = 400_250; t <= 800_000 && !seen; t += 250) {
      flushFrame(t);
      seen ||= scene.ambience().meteorVisible;
    }
    expect(seen).toBe(true);
  });
});

describe('glints', () => {
  const always = () => 0.5; // 첫 반짝임 ≈ 3.47초(평균 간격 5초), 첫 별똥별 ≈ 13.9초
  const when = new Date('2026-11-20T12:00:00Z'); // 서울 21:00
  type GlintInternals = { skyGroup: THREE.Group; layers: { glints: { object: THREE.Object3D; started: number } } };
  const glints = () => (scene as unknown as GlintInternals).layers.glints;
  /** 시험 별(오리온자리, 모두 2.5등급보다 밝다)의 가운데를 본다. */
  function lookAtOrion() {
    const h = starHorizontal(stars[2], PLACES[0], when);
    expect(h.altDeg).toBeGreaterThan(5);
    scene.setView({ azDeg: h.azDeg, altDeg: h.altDeg, fovDeg: 70 });
  }
  function fresh(extra: Record<string, unknown> = {}) {
    scene.dispose();
    scene = new SkyScene(canvas, data, { ...deps(), random: always, ...extra });
    scene.resize(800, 400, 1);
    scene.update(PLACES[0], when);
  }

  test('a bright star in view glints with the injected random source; the glint lives in the sky group', () => {
    fresh();
    lookAtOrion();
    runFrames(0, 3_400);
    expect(scene.ambience().glintVisible).toBe(false);
    runFrames(3_500, 3_600);
    expect(scene.ambience().glintVisible).toBe(true);
    expect(glints().started).toBe(1);
    expect(glints().object.parent).toBe((scene as unknown as GlintInternals).skyGroup);
    runFrames(4_300, 4_300);
    expect(scene.ambience().glintVisible).toBe(false);
  });

  test('no bright star in view: none glint', () => {
    fresh();
    const h = starHorizontal(stars[2], PLACES[0], when);
    scene.setView({ azDeg: h.azDeg + 180, altDeg: 30, fovDeg: 70 });
    runFrames(0, 60_000, 100);
    expect(glints().started).toBe(0);
    expect(scene.ambience().glintVisible).toBe(false);
  });

  test('a bright sky (star gain 0) starts none', () => {
    fresh();
    scene.update(PLACES[0], new Date('2026-11-20T03:00:00Z')); // 서울 정오
    expect(scene.ambience().look.starGain).toBe(0);
    lookAtOrion();
    runFrames(0, 60_000, 100);
    expect(glints().started).toBe(0);
  });

  test('switched off with the meteors, while steady, and with reduced motion', () => {
    fresh();
    lookAtOrion();
    runFrames(0, 3_500);
    expect(scene.ambience().glintVisible).toBe(true);
    scene.setEffects({ meteors: false });
    expect(scene.ambience().glintVisible).toBe(false);
    runFrames(3_600, 60_000, 100);
    expect(glints().started).toBe(1);
    scene.setEffects({ meteors: true });
    scene.setSteadyView(true);
    runFrames(60_100, 120_000, 100);
    expect(glints().started).toBe(1);
    scene.setSteadyView(false);
    runFrames(120_100, 180_000, 100);
    expect(glints().started).toBeGreaterThan(1);

    const mql = { matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    fresh({ matchMedia: () => mql as unknown as MediaQueryList });
    lookAtOrion();
    runFrames(0, 60_000, 100);
    expect(glints().started).toBe(0);
  });

  test('hidden in the still draw with the meteors and back afterwards', () => {
    fresh();
    lookAtOrion();
    runFrames(0, 3_500);
    expect(glints().object.visible).toBe(true);
    const seen: boolean[] = [];
    renderer.render.mockImplementation(() => {
      seen.push(glints().object.visible);
      renderer.info.render.calls = 6;
      renderer.info.render.triangles = 23_044;
    });
    const into = document.createElement('canvas');
    into.getContext = (() => createFakeContext().ctx) as unknown as HTMLCanvasElement['getContext'];
    const ok = scene.captureStill({ place: PLACES[0], when, view: { azDeg: 0, altDeg: 30, fovDeg: 70 }, options: { lines: true, names: false, art: false } }, into);
    expect(ok).toBe(true);
    expect(seen[0]).toBe(false); // 정지 화면
    expect(seen.at(-1)).toBe(true); // 되돌린 살아 있는 그리기
    expect(glints().object.visible).toBe(true);
  });
});

describe('onRestored', () => {
  test('is called once after each context restore and can be unsubscribed', () => {
    const listener = vi.fn();
    const off = scene.onRestored(listener);
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    expect(listener).not.toHaveBeenCalled();
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(listener).toHaveBeenCalledTimes(1);
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(listener).toHaveBeenCalledTimes(2);
    off();
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test('is also called while rendering is paused', () => {
    const listener = vi.fn();
    scene.onRestored(listener);
    scene.setRendering(false);
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('frame statistics say what is true (final review C3)', () => {
  /** 정지 화면을 받는 캔버스(옮기기는 가짜 2D 로). */
  const into = () => {
    const c = document.createElement('canvas');
    const fake = createFakeContext();
    c.getContext = (() => fake.ctx) as unknown as HTMLCanvasElement['getContext'];
    return c;
  };
  const stillReq = (): StillRequest => ({
    place: PLACES[0],
    when: new Date('2026-01-15T12:00:00Z'),
    view: { azDeg: 90, altDeg: 40, fovDeg: 60 },
    options: { lines: false, names: false, art: false },
  });

  test('while 3D drawing runs: not paused, this frame’s calls and triangles', () => {
    flushFrame(0);
    flushFrame(16);
    expect(scene.stats()).toMatchObject({ paused: false, drawCalls: 6, triangles: 23_044, lastRendered: { drawCalls: 6, triangles: 23_044 } });
  });

  test('while a full screen pauses 3D drawing: paused, nothing drawn, no fps; the last rendered frame is kept under its own name', () => {
    flushFrame(0);
    flushFrame(16);
    flushFrame(32);
    scene.setRendering(false);
    const s = scene.stats();
    expect(s.paused).toBe(true);
    expect(s.drawCalls).toBe(0);
    expect(s.triangles).toBe(0);
    expect(s.fps).toBe(0);
    expect(s.lastRendered).toEqual({ drawCalls: 6, triangles: 23_044 });
  });

  test('resuming starts a fresh fps window (the paused scene’s frame times are not mixed in)', () => {
    flushFrame(0);
    flushFrame(100); // 10 fps
    scene.setRendering(false);
    scene.setRendering(true);
    flushFrame(1000);
    flushFrame(1016);
    flushFrame(1032);
    expect(scene.stats().paused).toBe(false);
    expect(scene.stats().fps).toBeCloseTo(62.5, 0);
  });

  test('a frame that takes a still reports its real total: still + live restore + the frame itself', () => {
    flushFrame(0);
    flushFrame(16);
    const before = renderer.render.mock.calls.length;
    expect(scene.captureStill(stillReq(), into())).toBe(true);
    expect(renderer.render.mock.calls.length - before).toBe(2); // 정지 화면, 살아 있는 화면 되돌리기
    flushFrame(32);
    expect(scene.stats()).toMatchObject({ drawCalls: 18, triangles: 3 * 23_044 });
    flushFrame(48);
    expect(scene.stats()).toMatchObject({ drawCalls: 6, triangles: 23_044 });
  });
});
