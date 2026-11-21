// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createOverlays, type OverlayHandle, type OverlayKind, type Overlays } from './overlays';

let overlays: Overlays;
let setSceneActive: ReturnType<typeof vi.fn<(a: boolean) => void>>;
let setInputActive: ReturnType<typeof vi.fn<(a: boolean) => void>>;

function html() {
  document.body.innerHTML =
    '<div id="tr"></div><div id="hint"></div><div id="tl"></div><div id="dock"></div>';
  const el = (id: string) => document.getElementById(id)!;
  return { tr: el('tr'), hint: el('hint'), tl: el('tl'), dock: el('dock') };
}

function setup() {
  const els = html();
  setSceneActive = vi.fn<(a: boolean) => void>();
  setInputActive = vi.fn<(a: boolean) => void>();
  overlays = createOverlays({
    container: document.body,
    setSceneActive,
    setInputActive,
    coveredByScreen: () => [els.tr, els.hint],
    coveredByModal: () => [els.tl, els.dock],
  });
  return els;
}

/** 닫기 콜백이 곧바로 handle.closed() 를 부르는, 실제 화면과 같은 가짜. */
function reg(id: string, kind: OverlayKind, options?: { compactBottom?: boolean; pausesInput?: boolean; onEscape?: () => void }) {
  const state: { handle: OverlayHandle; close: ReturnType<typeof vi.fn<() => void>> } = {} as never;
  state.close = vi.fn(() => state.handle.closed());
  state.handle = overlays.register(id, kind, state.close, options);
  return state;
}
const esc = (prevented = false) => {
  const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  if (prevented) e.preventDefault();
  document.dispatchEvent(e);
  return e;
};

afterEach(() => {
  overlays.destroy();
  document.body.innerHTML = '';
});

describe('overlays: one screen at a time', () => {
  test('opening screen B closes screen A; closing B does not bring A back', () => {
    setup();
    const a = reg('a', 'screen');
    const b = reg('b', 'screen');
    a.handle.opened();
    b.handle.opened();
    expect(a.close).toHaveBeenCalledTimes(1);
    expect(overlays.isOpen('a')).toBe(false);
    expect(overlays.isOpen('b')).toBe(true);
    expect(setSceneActive.mock.calls).toEqual([[false]]); // 갈아 끼우는 동안 3D 가 잠깐 켜지지 않는다
    b.handle.closed();
    expect(overlays.isOpen()).toBe(false);
    expect(a.close).toHaveBeenCalledTimes(1);
    expect(setSceneActive).toHaveBeenLastCalledWith(true);
  });

  test('a close callback that forgets to call closed() is still treated as closed', () => {
    setup();
    const close = vi.fn();
    const a = overlays.register('a', 'screen', close);
    a.opened();
    const b = reg('b', 'screen');
    b.handle.opened();
    expect(close).toHaveBeenCalled();
    expect(overlays.isOpen('a')).toBe(false);
  });
});

describe('overlays: drawing and input', () => {
  test('a screen pauses both; closing resumes both; nothing is called at creation', () => {
    setup();
    expect(setSceneActive).not.toHaveBeenCalled();
    expect(setInputActive).not.toHaveBeenCalled();
    const s = reg('map', 'screen');
    s.handle.opened();
    expect(setSceneActive).toHaveBeenLastCalledWith(false);
    expect(setInputActive).toHaveBeenLastCalledWith(false);
    s.handle.closed();
    expect(setSceneActive).toHaveBeenLastCalledWith(true);
    expect(setInputActive).toHaveBeenLastCalledWith(true);
  });

  test('a sheet alone pauses input but not drawing; closing it resumes input', () => {
    setup();
    const sh = reg('bag', 'sheet');
    sh.handle.opened();
    expect(setSceneActive).not.toHaveBeenCalled();
    expect(setInputActive).toHaveBeenLastCalledWith(false);
    sh.handle.closed();
    expect(setInputActive).toHaveBeenLastCalledWith(true);
    expect(setSceneActive).not.toHaveBeenCalled();
  });

  test('a sheet with pausesInput:false leaves input alone', () => {
    setup();
    const sh = reg('hud', 'sheet', { pausesInput: false });
    sh.handle.opened();
    expect(setInputActive).not.toHaveBeenCalled();
  });

  test('closing a sheet over a screen resumes neither drawing nor input; closing the screen does', () => {
    setup();
    const s = reg('map', 'screen');
    const sh = reg('sheet', 'sheet');
    s.handle.opened();
    sh.handle.opened();
    setSceneActive.mockClear();
    setInputActive.mockClear();
    sh.handle.closed();
    expect(setSceneActive).not.toHaveBeenCalled();
    expect(setInputActive).not.toHaveBeenCalledWith(true);
    s.handle.closed();
    expect(setSceneActive).toHaveBeenLastCalledWith(true);
    expect(setInputActive).toHaveBeenLastCalledWith(true);
  });

  test('closing a screen closes a modal above it', () => {
    setup();
    const s = reg('map', 'screen');
    const m = reg('dialog', 'modal');
    s.handle.opened();
    m.handle.opened();
    s.handle.closed();
    expect(m.close).toHaveBeenCalledTimes(1);
    expect(overlays.isOpen()).toBe(false);
    expect(setSceneActive).toHaveBeenLastCalledWith(true);
  });

  test('opened() and closed() are idempotent', () => {
    setup();
    const s = reg('map', 'screen');
    s.handle.closed();
    expect(setSceneActive).not.toHaveBeenCalled();
    s.handle.opened();
    s.handle.opened();
    expect(setSceneActive).toHaveBeenCalledTimes(1);
  });
});

describe('overlays: inert', () => {
  test('a screen makes the screen-covered elements inert and lifts it on close', () => {
    const e = setup();
    const s = reg('map', 'screen');
    s.handle.opened();
    expect(e.tr.hasAttribute('inert') && e.hint.hasAttribute('inert')).toBe(true);
    expect(e.tl.hasAttribute('inert')).toBe(false);
    s.handle.closed();
    expect(e.tr.hasAttribute('inert') || e.hint.hasAttribute('inert')).toBe(false);
  });

  test('a modal also covers the modal-covered elements, and only while it is open', () => {
    const e = setup();
    const s = reg('map', 'screen');
    const m = reg('dialog', 'modal');
    s.handle.opened();
    m.handle.opened();
    expect([e.tl, e.dock].every((x) => x.hasAttribute('inert'))).toBe(true);
    m.handle.closed();
    expect([e.tl, e.dock].some((x) => x.hasAttribute('inert'))).toBe(false);
    expect(e.tr.hasAttribute('inert')).toBe(true); // 화면은 아직 열려 있다
  });

  test('closing the modal leaves a screen-covered element inert; closing the screen first keeps modal marks until the modal is gone', () => {
    const e = setup();
    const s = reg('map', 'screen');
    const m = reg('dialog', 'modal');
    s.handle.opened();
    m.handle.opened();
    s.handle.closed();
    for (const x of [e.tr, e.hint, e.tl, e.dock]) expect(x.hasAttribute('inert')).toBe(false);
  });

  test('inert that was already there for another reason is never removed', () => {
    const e = setup();
    e.tr.setAttribute('inert', '');
    e.dock.setAttribute('inert', '');
    const s = reg('map', 'screen');
    const m = reg('dialog', 'modal');
    s.handle.opened();
    m.handle.opened();
    s.handle.closed();
    expect(e.tr.hasAttribute('inert')).toBe(true);
    expect(e.dock.hasAttribute('inert')).toBe(true);
    expect(e.hint.hasAttribute('inert')).toBe(false);
  });
});

describe('overlays: Escape', () => {
  test('closeTop closes the modal, then the sheet, then the screen, one per call; false when nothing is open', () => {
    setup();
    expect(overlays.closeTop()).toBe(false);
    const s = reg('map', 'screen');
    const sh = reg('sheet', 'sheet');
    const m = reg('dialog', 'modal');
    s.handle.opened();
    sh.handle.opened();
    m.handle.opened();
    expect(overlays.closeTop()).toBe(true);
    expect([m.close, sh.close, s.close].map((f) => f.mock.calls.length)).toEqual([1, 0, 0]);
    expect(overlays.closeTop()).toBe(true);
    expect([m.close, sh.close, s.close].map((f) => f.mock.calls.length)).toEqual([1, 1, 0]);
    expect(overlays.closeTop()).toBe(true);
    expect(s.close).toHaveBeenCalledTimes(1);
    expect(overlays.closeTop()).toBe(false);
  });

  test('onEscape replaces close for Escape only', () => {
    setup();
    const onEscape = vi.fn();
    const m = reg('dialog', 'modal', { onEscape });
    m.handle.opened();
    overlays.closeTop();
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(m.close).not.toHaveBeenCalled();
  });

  test('the document Escape listener closes the top overlay and marks the key handled', () => {
    setup();
    const s = reg('map', 'screen');
    s.handle.opened();
    expect(esc().defaultPrevented).toBe(true);
    expect(overlays.isOpen()).toBe(false);
  });

  test('an Escape someone else already handled (date picker) closes nothing', () => {
    setup();
    const s = reg('map', 'screen');
    s.handle.opened();
    esc(true);
    expect(overlays.isOpen('map')).toBe(true);
  });

  test('with nothing open Escape is not marked handled; after destroy it is ignored', () => {
    setup();
    expect(esc().defaultPrevented).toBe(false);
    const s = reg('map', 'screen');
    s.handle.opened();
    overlays.destroy();
    expect(esc().defaultPrevented).toBe(false);
    expect(overlays.isOpen('map')).toBe(true);
  });
});

describe('overlays: queries and subscription', () => {
  test('isOpen / anyScreenOpen / needsCompactBottom', () => {
    setup();
    const map = reg('map', 'screen');
    const eye = reg('eyepiece', 'screen', { compactBottom: true });
    const sh = reg('bag', 'sheet');
    expect([overlays.isOpen(), overlays.anyScreenOpen(), overlays.needsCompactBottom()]).toEqual([false, false, false]);
    sh.handle.opened();
    expect([overlays.isOpen(), overlays.anyScreenOpen()]).toEqual([true, false]);
    sh.handle.closed();
    map.handle.opened();
    expect([overlays.isOpen('map'), overlays.anyScreenOpen(), overlays.needsCompactBottom()]).toEqual([true, true, false]);
    eye.handle.opened();
    expect(overlays.needsCompactBottom()).toBe(true);
    eye.handle.closed();
    expect(overlays.needsCompactBottom()).toBe(false);
  });

  test('subscribers hear each change once (even a screen swap), and can unsubscribe', () => {
    setup();
    const l = vi.fn();
    const off = overlays.subscribe(l);
    const a = reg('a', 'screen');
    const b = reg('b', 'screen');
    a.handle.opened();
    expect(l).toHaveBeenCalledTimes(1);
    b.handle.opened();
    expect(l).toHaveBeenCalledTimes(2);
    off();
    b.handle.closed();
    expect(l).toHaveBeenCalledTimes(2);
  });
});
