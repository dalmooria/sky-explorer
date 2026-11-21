// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { watchLayoutVars } from './layout-vars';

let observerCallback: (() => void) | null = null;
const disconnect = vi.fn();

beforeEach(() => {
  observerCallback = null;
  disconnect.mockClear();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: () => void) {
        observerCallback = cb;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function panel(className: string, height: () => number): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  el.getBoundingClientRect = () => ({ height: height(), width: 100, top: 0, left: 0, right: 100, bottom: height(), x: 0, y: 0, toJSON: () => ({}) });
  document.body.append(el);
  return el;
}

describe('watchLayoutVars', () => {
  test('sets the panel heights, updates on ResizeObserver and window resize, and stops', () => {
    let top = 96;
    let bottom = 166;
    panel('ctl-top-left', () => top);
    panel('ctl-bottom', () => bottom);
    const stop = watchLayoutVars(document.body);
    expect(document.body.style.getPropertyValue('--top-panel-height')).toBe('96px');
    expect(document.body.style.getPropertyValue('--bottom-panel-height')).toBe('166px');
    top = 140;
    observerCallback!();
    expect(document.body.style.getPropertyValue('--top-panel-height')).toBe('140px');
    bottom = 80;
    window.dispatchEvent(new Event('resize'));
    expect(document.body.style.getPropertyValue('--bottom-panel-height')).toBe('80px');
    stop();
    expect(disconnect).toHaveBeenCalled();
    bottom = 10;
    window.dispatchEvent(new Event('resize'));
    expect(document.body.style.getPropertyValue('--bottom-panel-height')).toBe('80px');
  });

  test('also reports the whole dock height as --dock-height (the toast floats above it)', () => {
    let dock = 200;
    panel('ctl-dock', () => dock);
    const stop = watchLayoutVars(document.body);
    expect(document.body.style.getPropertyValue('--dock-height')).toBe('200px');
    dock = 250;
    observerCallback!();
    expect(document.body.style.getPropertyValue('--dock-height')).toBe('250px');
    stop();
  });
});
