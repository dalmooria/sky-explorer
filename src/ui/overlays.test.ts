// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createOverlays, type CloseReason, type OverlayHandle, type OverlayKind, type Overlays } from './overlays';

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
  const state: { handle: OverlayHandle; close: ReturnType<typeof vi.fn<(r: CloseReason) => void>> } = {} as never;
  state.close = vi.fn((_r: CloseReason) => state.handle.closed());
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
  test('inside the close callback of a screen (Escape), the regions it covered are already not inert, so focus can move back', () => {
    const e = setup();
    const seen: boolean[] = [];
    const s = reg('s', 'screen');
    s.close.mockImplementation(() => {
      seen.push(e.tr.hasAttribute('inert') || e.hint.hasAttribute('inert'));
      s.handle.closed();
    });
    s.handle.opened();
    expect(e.tr.hasAttribute('inert')).toBe(true);
    esc();
    expect(seen).toEqual([false]);
  });

  test('a screen replaced by another keeps the regions inert inside the first one\'s close callback', () => {
    const e = setup();
    const seen: boolean[] = [];
    const a = reg('a', 'screen');
    a.close.mockImplementation(() => {
      seen.push(e.tr.hasAttribute('inert'));
      a.handle.closed();
    });
    a.handle.opened();
    reg('b', 'screen').handle.opened();
    expect(seen).toEqual([true]);
  });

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

  test('closing the screen closes the modal too, so every mark is lifted', () => {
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
    m.handle.opened();
    sh.handle.opened(); // modal 보다 나중에 열린 sheet 는 남는다(modal 이 열릴 때 있던 sheet 만 닫힌다)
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

  test('with nothing open Escape is not marked handled', () => {
    setup();
    expect(esc().defaultPrevented).toBe(false);
  });

  test('Escape during IME composition closes nothing', () => {
    setup();
    reg('map', 'screen').handle.opened();
    const composing = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing: true });
    document.dispatchEvent(composing);
    const legacy = new KeyboardEvent('keydown', { key: 'Escape', keyCode: 229, bubbles: true, cancelable: true });
    document.dispatchEvent(legacy);
    expect([composing.defaultPrevented, legacy.defaultPrevented, overlays.isOpen('map')]).toEqual([false, false, true]);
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

describe('overlays: force close and reasons', () => {
  test.each(['screen', 'sheet', 'modal'] as const)('closeTop closes a %s whose close never calls closed(), and later Escapes reach the next one', (kind) => {
    setup();
    const stuck = overlays.register('stuck', kind, () => {});
    const below = reg('below', kind === 'screen' ? 'screen' : 'sheet');
    if (kind === 'screen') {
      stuck.opened();
      expect(overlays.closeTop()).toBe(true);
      expect(overlays.isOpen()).toBe(false);
      expect(setSceneActive).toHaveBeenLastCalledWith(true);
      return;
    }
    // 가장 위에 오는 것이 stuck 이어야 한다. modal 은 열릴 때 있던 sheet 를 닫으므로 modal 을 먼저 연다.
    if (kind === 'modal') {
      stuck.opened();
      below.handle.opened();
    } else {
      below.handle.opened();
      stuck.opened();
    }
    expect(overlays.closeTop()).toBe(true);
    expect(overlays.isOpen('stuck')).toBe(false);
    expect(overlays.closeTop()).toBe(true);
    expect(below.close).toHaveBeenCalledTimes(1);
    expect(overlays.closeTop()).toBe(false);
    expect(setInputActive).toHaveBeenLastCalledWith(true);
    expect(esc().defaultPrevented).toBe(false); // Escape 가 더는 삼켜지지 않는다
  });

  test('onEscape that forgets closed() is also counted as closed', () => {
    setup();
    const m = overlays.register('dialog', 'modal', () => {}, { onEscape: () => {} });
    m.opened();
    overlays.closeTop();
    expect(overlays.isOpen()).toBe(false);
    expect(setInputActive).toHaveBeenLastCalledWith(true);
  });

  test('a close callback that throws is logged, and scene, input and inert are still consistent', () => {
    const e = setup();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = overlays.register('map', 'screen', () => {
      throw new Error('boom');
    });
    s.opened();
    expect(() => overlays.closeTop()).not.toThrow();
    expect(log).toHaveBeenCalled();
    expect(overlays.isOpen()).toBe(false);
    expect(setSceneActive).toHaveBeenLastCalledWith(true);
    expect(setInputActive).toHaveBeenLastCalledWith(true);
    expect(e.tr.hasAttribute('inert')).toBe(false);
    log.mockRestore();
  });

  test('a throwing close does not stop the other overlays from closing', () => {
    setup();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = reg('map', 'screen');
    const bad = overlays.register('bad', 'sheet', () => {
      throw new Error('boom');
    });
    const good = reg('good', 'modal');
    s.handle.opened();
    bad.opened();
    good.handle.opened();
    s.handle.closed();
    expect(good.close).toHaveBeenCalledTimes(1);
    expect(overlays.isOpen()).toBe(false);
    log.mockRestore();
  });

  test('close reasons: Escape is user, a swap is replaced, a parent change is parent', () => {
    setup();
    const a = reg('a', 'screen');
    a.handle.opened();
    overlays.closeTop();
    expect(a.close).toHaveBeenLastCalledWith('user');
    a.handle.opened();
    const b = reg('b', 'screen');
    b.handle.opened();
    expect(a.close).toHaveBeenLastCalledWith('replaced');
    const m = reg('m', 'modal');
    m.handle.opened();
    b.handle.closed();
    expect(m.close).toHaveBeenLastCalledWith('parent');
  });
});

describe('overlays: input state (single source)', () => {
  test('sheet then screen then screen closed: input stays paused until the sheet is gone (the sheet is closed with its base)', () => {
    setup();
    const sh = reg('bag', 'sheet');
    const s = reg('map', 'screen');
    sh.handle.opened();
    s.handle.opened(); // 3D 위의 sheet 는 화면이 열리면 닫힌다
    expect(sh.close).toHaveBeenCalledWith('parent');
    expect(setSceneActive).toHaveBeenLastCalledWith(false);
    s.handle.closed();
    expect(setInputActive).toHaveBeenLastCalledWith(true);
    expect(overlays.inputPaused()).toBe(false);
  });

  test('inputPaused follows screens, modals and pausing sheets, not pausesInput:false sheets', () => {
    setup();
    expect(overlays.inputPaused()).toBe(false);
    const quiet = reg('hud', 'sheet', { pausesInput: false });
    quiet.handle.opened();
    expect(overlays.inputPaused()).toBe(false);
    const sh = reg('bag', 'sheet');
    sh.handle.opened();
    expect(overlays.inputPaused()).toBe(true);
    sh.handle.closed();
    const m = reg('dlg', 'modal', { pausesInput: false });
    m.handle.opened();
    expect(overlays.inputPaused()).toBe(true); // modal 은 늘 멈춘다
  });

  test('callbacks are sent only when the value changes', () => {
    setup();
    const a = reg('a', 'screen');
    const sh = reg('bag', 'sheet');
    sh.handle.opened();
    a.handle.opened(); // sheet 는 닫히고 화면이 연다
    expect(setInputActive.mock.calls).toEqual([[false]]);
    expect(setSceneActive.mock.calls).toEqual([[false]]);
  });
});

describe('overlays: sheets and modals belong to their base', () => {
  test.each(['sheet', 'modal'] as const)('a %s opened over the 3D view closes when a screen opens', (kind) => {
    setup();
    const x = reg('x', kind);
    x.handle.opened();
    reg('map', 'screen').handle.opened();
    expect(x.close).toHaveBeenCalledWith('parent');
    expect(overlays.isOpen('x')).toBe(false);
  });

  test.each(['sheet', 'modal'] as const)('a %s opened over a screen closes when that screen closes', (kind) => {
    setup();
    const s = reg('map', 'screen');
    const x = reg('x', kind);
    s.handle.opened();
    x.handle.opened();
    s.handle.closed();
    expect(x.close).toHaveBeenCalledWith('parent');
    expect(overlays.isOpen()).toBe(false);
    expect(setSceneActive).toHaveBeenLastCalledWith(true);
    expect(setInputActive).toHaveBeenLastCalledWith(true);
  });

  test.each(['sheet', 'modal'] as const)('a %s opened over a screen closes when that screen is replaced', (kind) => {
    setup();
    const a = reg('a', 'screen');
    const x = reg('x', kind);
    const b = reg('b', 'screen');
    a.handle.opened();
    x.handle.opened();
    b.handle.opened();
    expect(x.close).toHaveBeenCalledWith('parent');
    expect(overlays.isOpen('x')).toBe(false);
    expect(overlays.isOpen('b')).toBe(true);
    expect(setSceneActive.mock.calls).toEqual([[false]]);
  });

  test('a sheet opened after a screen can still be closed by itself while the screen stays', () => {
    setup();
    const s = reg('map', 'screen');
    const sh = reg('sheet', 'sheet');
    s.handle.opened();
    sh.handle.opened();
    sh.handle.closed();
    expect(overlays.isOpen('map')).toBe(true);
    expect(setSceneActive).toHaveBeenCalledTimes(1);
  });
});

describe('overlays: a modal closes the sheets under it', () => {
  test('sheet open, modal opens: the sheet is closed with parent, the modal stays, input stays paused, closing the modal does not reopen the sheet', () => {
    setup();
    const sheet = reg('sheet', 'sheet');
    sheet.handle.opened();
    expect(setInputActive).toHaveBeenLastCalledWith(false);
    const modal = reg('modal', 'modal');
    modal.handle.opened();
    expect(sheet.close).toHaveBeenCalledTimes(1);
    expect(sheet.close).toHaveBeenCalledWith('parent');
    expect(overlays.isOpen('sheet')).toBe(false);
    expect(overlays.isOpen('modal')).toBe(true);
    expect(overlays.inputPaused()).toBe(true);
    expect(setInputActive).not.toHaveBeenLastCalledWith(true);
    modal.handle.closed();
    expect(overlays.isOpen('sheet')).toBe(false);
    expect(overlays.isOpen()).toBe(false);
    expect(overlays.inputPaused()).toBe(false);
  });

  test('a sheet opened over a screen is closed by a modal; the screen stays', () => {
    setup();
    reg('map', 'screen').handle.opened();
    const sheet = reg('sheet', 'sheet');
    sheet.handle.opened();
    reg('modal', 'modal').handle.opened();
    expect(sheet.close).toHaveBeenCalledWith('parent');
    expect(overlays.isOpen('map')).toBe(true);
  });
});

describe('overlays: guards, destroy and inert edge cases', () => {
  test('registering the same id twice throws', () => {
    setup();
    reg('x', 'screen');
    expect(() => overlays.register('x', 'sheet', () => {})).toThrow(/already registered/);
  });

  test('destroy closes everything (parent), lifts inert it added, restores scene and input, and detaches', () => {
    const e = setup();
    e.dock.setAttribute('inert', ''); // 이미 있던 것
    const s = reg('map', 'screen');
    const m = reg('dlg', 'modal');
    s.handle.opened();
    m.handle.opened();
    overlays.destroy();
    expect(s.close).toHaveBeenCalledWith('parent');
    expect(m.close).toHaveBeenCalledWith('parent');
    expect(overlays.isOpen()).toBe(false);
    expect(setSceneActive).toHaveBeenLastCalledWith(true);
    expect(setInputActive).toHaveBeenLastCalledWith(true);
    for (const x of [e.tr, e.hint, e.tl]) expect(x.hasAttribute('inert')).toBe(false);
    expect(e.dock.hasAttribute('inert')).toBe(true);
    expect(esc().defaultPrevented).toBe(false);
  });

  test('an element covered for two reasons stays inert until both end', () => {
    const e = html();
    setSceneActive = vi.fn();
    setInputActive = vi.fn();
    overlays = createOverlays({ container: document.body, setSceneActive, setInputActive, coveredByScreen: () => [e.tr], coveredByModal: () => [e.tr] });
    const s = reg('map', 'screen');
    const m = reg('dlg', 'modal');
    s.handle.opened();
    m.handle.opened();
    m.handle.closed();
    expect(e.tr.hasAttribute('inert')).toBe(true); // 화면이 아직 덮고 있다
    s.handle.closed();
    expect(e.tr.hasAttribute('inert')).toBe(false);
  });

  test('a covered element removed from the DOM between open and close does not break closing', () => {
    const e = setup();
    const s = reg('map', 'screen');
    s.handle.opened();
    e.tr.remove();
    expect(() => s.handle.closed()).not.toThrow();
    expect(e.tr.hasAttribute('inert')).toBe(false);
  });
});
