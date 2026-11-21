// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { SkyScene } from '../sky/sky-scene';
import { createControls } from './controls';
import { createDebugOverlay } from './debug-overlay';
import { createConditionStore, initialConditions } from '../state/conditions';

const fakeCanvas = {
  getContext: () => null,
  addEventListener: () => {},
  removeEventListener: () => {},
} as unknown as HTMLCanvasElement;
const fakeScene = {
  stats: () => ({ fps: 60, drawCalls: 10, triangles: 1000 }),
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
