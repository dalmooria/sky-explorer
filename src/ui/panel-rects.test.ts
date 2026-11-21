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

describe('watchPanelRects: 떼어 낸 판을 붙잡고 있지 않는다(고칠 차례 B)', () => {
  test('판 네 개를 붙였다 떼기를 50번 해도 크기 감시가 보는 판의 수는 처음으로 돌아온다', async () => {
    const watched = new Set<Element>();
    class FakeResizeObserver {
      constructor(_cb: ResizeObserverCallback) {}
      observe(el: Element) { watched.add(el); }
      unobserve(el: Element) { watched.delete(el); }
      disconnect() { watched.clear(); }
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    const flush = () => new Promise((r) => setTimeout(r, 0));
    try {
      panel({ left: 0, top: 0, right: 100, bottom: 50 }); // 늘 있는 판 하나
      const seen: number[] = [];
      const stop = watchPanelRects(document.body, (rects) => seen.push(rects.length), (cb) => queueMicrotask(cb));
      const initial = watched.size;
      expect(initial).toBe(1);
      for (let i = 0; i < 50; i++) {
        const added = [0, 1, 2, 3].map((k) => panel({ left: 0, top: 100 + k * 10, right: 100, bottom: 105 + k * 10 }));
        await flush();
        expect(seen.at(-1)).toBe(5);
        for (const el of added) el.remove();
        await flush();
        expect(seen.at(-1)).toBe(1);
      }
      expect(watched.size).toBe(initial);
      stop();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
