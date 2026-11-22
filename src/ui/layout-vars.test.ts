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

function panel(className: string, height: () => number, width: () => number = () => 100): HTMLElement {
  const el = document.createElement('div');
  el.className = className;
  el.getBoundingClientRect = () => ({ height: height(), width: width(), top: 0, left: 0, right: 100, bottom: height(), x: 0, y: 0, toJSON: () => ({}) });
  document.body.append(el);
  return el;
}

describe('watchLayoutVars', () => {
  test('reports the top-right panel height and width as --top-right-height and --top-right-width (sky comparison captions avoid it)', () => {
    let h = 108;
    let w = 216;
    panel('ctl-top-right', () => h, () => w);
    const stop = watchLayoutVars(document.body);
    expect(document.body.style.getPropertyValue('--top-right-height')).toBe('108px');
    expect(document.body.style.getPropertyValue('--top-right-width')).toBe('216px');
    h = 158;
    w = 132;
    observerCallback!();
    expect(document.body.style.getPropertyValue('--top-right-height')).toBe('158px');
    expect(document.body.style.getPropertyValue('--top-right-width')).toBe('132px');
    stop();
  });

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

  test('reports --activity-bar-max: dock bottom - (top panel bottom + 4) - (dock height - bar height), and removes it without a dock', () => {
    const rect = (el: HTMLElement, r: { top: number; bottom: number; left?: number; right?: number }) => {
      el.getBoundingClientRect = () => ({ ...r, left: r.left ?? 0, right: r.right ?? 100, height: r.bottom - r.top, width: (r.right ?? 100) - (r.left ?? 0), x: 0, y: 0, toJSON: () => ({}) });
    };
    const mk = (cls: string, r: { top: number; bottom: number; left?: number; right?: number }) => {
      const el = document.createElement('div');
      el.className = cls;
      rect(el, r);
      document.body.append(el);
      return el;
    };
    const stop0 = watchLayoutVars(document.body);
    expect(document.body.style.getPropertyValue('--activity-bar-max')).toBe('');
    stop0();
    mk('ctl-top-left', { top: 8, bottom: 66 });
    const dock = mk('ctl-dock', { top: 70, bottom: 312 });
    const bar = mk('activity-bar', { top: 70, bottom: 117 }); // 47px
    const stop = watchLayoutVars(document.body);
    // 312 - (66 + 4) - (242 - 47) = 47
    expect(document.body.style.getPropertyValue('--activity-bar-max')).toBe('47px');
    // 막대가 줄어도(받침도 같은 만큼 줄어든다) 값은 그대로다
    rect(bar, { top: 90, bottom: 117 });
    rect(dock, { top: 90, bottom: 312 });
    observerCallback!();
    expect(document.body.style.getPropertyValue('--activity-bar-max')).toBe('47px');
    stop();
  });

  test('a top-right panel that overlaps the upper dock horizontally also bounds the bar from above', () => {
    const mk = (cls: string, r: { top: number; bottom: number; left: number; right: number }) => {
      const el = document.createElement('div');
      el.className = cls;
      el.getBoundingClientRect = () => ({ ...r, height: r.bottom - r.top, width: r.right - r.left, x: 0, y: 0, toJSON: () => ({}) });
      document.body.append(el);
    };
    mk('ctl-top-left', { top: 8, bottom: 66, left: 8, right: 343 });
    mk('ctl-top-right', { top: 8, bottom: 116, left: 416, right: 632 });
    mk('ctl-dock', { top: 120, bottom: 352, left: 8, right: 632 });
    mk('ctl-dock-upper', { top: 120, bottom: 172, left: 8, right: 632 });
    mk('activity-bar', { top: 118, bottom: 172, left: 8, right: 632 });
    const stop = watchLayoutVars(document.body);
    // 352 - (116 + 4) - (232 - 54) = 54
    expect(document.body.style.getPropertyValue('--activity-bar-max')).toBe('54px');
    stop();
  });
});
