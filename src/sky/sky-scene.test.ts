// @vitest-environment jsdom
import type * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { SkyData, Star } from '../data/load';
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
  scene = new SkyScene(canvas, data, {
    createRenderer: () => renderer as unknown as THREE.WebGLRenderer,
    requestFrame: (cb) => {
      frames.push(cb);
      return frames.length;
    },
    cancelFrame: () => {
      frames = [];
    },
  });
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
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    const before = renderer.render.mock.calls.length;
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(scene.generation).toBe(generation + 1);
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
});
