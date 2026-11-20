// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { watchPanelRects } from './panel-rects';

afterEach(() => document.body.replaceChildren());

function panel(rect: { left: number; top: number; right: number; bottom: number }): HTMLElement {
  const el = document.createElement('div');
  el.className = 'ctl-panel';
  // 자리가 없는(감춘) 판은 크기가 0 이다.
  el.getBoundingClientRect = () =>
    (el.hidden ? new DOMRect(0, 0, 0, 0) : new DOMRect(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top));
  document.body.appendChild(el);
  return el;
}

describe('watchPanelRects', () => {
  test('reports the visible panels at start and again when one is hidden or shown', async () => {
    const a = panel({ left: 0, top: 0, right: 100, bottom: 50 });
    const b = panel({ left: 0, top: 100, right: 100, bottom: 150 });
    const seen: number[] = [];
    const stop = watchPanelRects(document.body, (rects) => seen.push(rects.length), (cb) => queueMicrotask(cb));
    expect(seen).toEqual([2]);
    b.hidden = true;
    await vi.waitFor(() => expect(seen.at(-1)).toBe(1));
    b.hidden = false;
    await vi.waitFor(() => expect(seen.at(-1)).toBe(2));
    stop();
    a.hidden = true;
    await new Promise((r) => setTimeout(r, 20));
    expect(seen.at(-1)).toBe(2);
  });

  test('a burst of layout changes is coalesced into one report', async () => {
    const a = panel({ left: 0, top: 0, right: 100, bottom: 50 });
    const onChange = vi.fn();
    const stop = watchPanelRects(document.body, onChange, (cb) => queueMicrotask(cb));
    onChange.mockClear();
    a.hidden = true;
    a.hidden = false;
    a.classList.add('x');
    await new Promise((r) => setTimeout(r, 20));
    expect(onChange).toHaveBeenCalledTimes(1);
    stop();
  });
});
