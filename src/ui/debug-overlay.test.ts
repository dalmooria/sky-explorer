// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { SkyScene } from '../sky/sky-scene';
import { createControls } from './controls';
import { createDebugOverlay, formatExplorerLine, installDebugHook, type DebugHooks } from './debug-overlay';
import type { Explorer } from '../explore/explorer';
import { createConditionStore, type ConditionStore, initialConditions } from '../state/conditions';

const fakeCanvas = {
  getContext: () => null,
  addEventListener: () => {},
  removeEventListener: () => {},
} as unknown as HTMLCanvasElement;
const fakeScene = {
  stats: () => ({ paused: false, fps: 60, drawCalls: 10, triangles: 1000, lastRendered: { drawCalls: 10, triangles: 1000 } }),
  maxPointSize: () => 64,
} as unknown as SkyScene;

const zIndexOf = (el: HTMLElement) => Number.parseInt(getComputedStyle(el).zIndex, 10);

let cleanup: Array<() => void> = [];
afterEach(() => {
  cleanup.forEach((f) => f());
  cleanup = [];
  document.body.replaceChildren();
});

function setup() {
  const controls = createControls({
    container: document.body,
    store: createConditionStore(initialConditions(new Date('2026-11-20T12:00:00Z'))),
    scene: { setOptions: () => {}, setAdaptation: () => {} },
    initialView: { azDeg: 180, altDeg: 35, fovDeg: 70 },
    onToggleMap: () => {},
  });
  cleanup.push(() => controls.destroy());
  cleanup.push(createDebugOverlay(document.body, fakeCanvas, fakeScene));
  const overlay = document.querySelector<HTMLElement>('.debug-overlay')!;
  const topLeft = document.querySelector<HTMLElement>('.ctl-top-left')!;
  return { overlay, topLeft };
}

describe('debug overlay vs. controls', () => {
  test('the overlay sits below the control panels and the open popover in z-order', () => {
    const { overlay } = setup();
    // 판(.ctl-panel)은 5, 열린 목록(.ctl-top-left.is-open)은 6 이다(controls.css).
    expect(zIndexOf(overlay)).toBeLessThan(5);
  });

  test('the overlay is hidden while a popover is open and returns when it closes', async () => {
    const { overlay, topLeft } = setup();
    expect(overlay.style.display).not.toBe('none');
    topLeft.classList.add('is-open');
    await vi.waitFor(() => expect(overlay.style.display).toBe('none'));
    topLeft.classList.remove('is-open');
    await vi.waitFor(() => expect(overlay.style.display).not.toBe('none'));
  });
});

const fakeExplorer = (mode: 'walk' | 'sky', x: number, z: number) =>
  ({ state: () => ({ walker: { x, z }, view: { azDeg: 0, altDeg: 0, fovDeg: 70 }, mode, blend: 0, nearTelescope: false }) }) as unknown as Explorer;

describe('debug overlay frame statistics (final review C3)', () => {
  const text = () => document.querySelector('.debug-overlay pre')!.textContent!;
  test('while 3D drawing runs it shows fps, calls and triangles and no paused line', () => {
    cleanup.push(createDebugOverlay(document.body, fakeCanvas, fakeScene));
    expect(text()).toContain('fps 60.0 · 호출 10');
    expect(text()).toContain('삼각형 1,000');
    expect(text()).not.toContain('멈춤');
  });

  test('while a full screen pauses 3D drawing it says so and labels the kept numbers as the last drawn frame', () => {
    const paused = {
      stats: () => ({ paused: true, fps: 0, drawCalls: 0, triangles: 0, lastRendered: { drawCalls: 13, triangles: 9396 } }),
      maxPointSize: () => 64,
    } as unknown as SkyScene;
    cleanup.push(createDebugOverlay(document.body, fakeCanvas, paused));
    expect(text()).toContain('3D 그리기 멈춤');
    expect(text()).toContain('마지막으로 그린 프레임: 호출 13 · 삼각형 9,396');
    expect(text()).not.toContain('fps');
  });
});

describe('debug overlay explorer line', () => {
  test('formatExplorerLine shows the view mode and coordinates to one decimal', () => {
    expect(formatExplorerLine(fakeExplorer('walk', 1.234, -5.678).state())).toBe('시점 walk · x 1.2 z -5.7');
    expect(formatExplorerLine(fakeExplorer('sky', 0, 0).state())).toBe('시점 sky · x 0.0 z 0.0');
  });

  test('the overlay text contains the mode and coordinates when an explorer is given', () => {
    cleanup.push(createDebugOverlay(document.body, fakeCanvas, fakeScene, fakeExplorer('walk', 3.04, -2)));
    expect(document.querySelector('.debug-overlay pre')!.textContent).toContain('시점 walk · x 3.0 z -2.0');
  });

  test('without an explorer the overlay still renders and has no mode line', () => {
    cleanup.push(createDebugOverlay(document.body, fakeCanvas, fakeScene));
    expect(document.querySelector('.debug-overlay pre')!.textContent).not.toContain('시점');
  });

  test('installDebugHook sets window.__sky with scene, store, explorer and stats only when debug is on', () => {
    const win: { __sky?: DebugHooks } = {};
    const store = {} as ConditionStore;
    const explorer = fakeExplorer('walk', 0, 0);
    installDebugHook(win, false, { scene: fakeScene, store, explorer });
    expect(win.__sky).toBeUndefined();
    installDebugHook(win, true, { scene: fakeScene, store, explorer });
    expect(win.__sky?.scene).toBe(fakeScene);
    expect(win.__sky?.store).toBe(store);
    expect(win.__sky?.explorer).toBe(explorer);
    expect(win.__sky?.stats().fps).toBe(60);
  });

  test('installDebugHook adds art(), artScreen() and starScreenByHip() only with debug on', () => {
    const win: { __sky?: DebugHooks } = {};
    const store = {} as ConditionStore;
    const explorer = fakeExplorer('walk', 0, 0);
    const state = { on: true, wanted: ['taurus.webp'], drawn: [], bytes: 5, pinned: [] };
    const parts = { scene: fakeScene, store, explorer, art: () => state, artScreen: () => ({ anchors: [{ hip: 1, x: 2, y: 3 }] }), starScreenByHip: () => ({ x: 4, y: 5 }) };
    installDebugHook(win, false, parts);
    expect(win.__sky).toBeUndefined();
    installDebugHook(win, true, parts);
    expect(win.__sky?.art?.()).toEqual(state);
    expect(win.__sky?.artScreen?.('Tau')).toEqual({ anchors: [{ hip: 1, x: 2, y: 3 }] });
    expect(win.__sky?.starScreenByHip?.(1)).toEqual({ x: 4, y: 5 });
  });
});
