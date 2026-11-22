// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { watchPanelRects } from './panel-rects';
import { createSkyCompareView, SKY_COMPARE_VIEW_TEXT, type SkyCompareView } from './sky-compare-view';

// Vitest 는 CSS 를 빈 글로 바꾸므로 파일을 직접 읽는다(@types/node 가 없어 이름을 글로 넘긴다).
const nodeFs = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ nodeFs)) as { readFileSync(path: string, enc: 'utf8'): string };
const css = readFileSync('src/ui/sky-compare.css', 'utf8');
const mainTs = readFileSync('src/main.ts', 'utf8');

/** 규칙 하나의 본문(선택자가 정확히 이것인 첫 규칙). */
function rule(selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
  const m = new RegExp(`(?:^|[}\\s,])${esc}\\s*(?:,[^{]*)?\\{([^}]*)\\}`).exec(css);
  expect(m, selector).not.toBeNull();
  return m![1];
}

type Layout = 'side' | 'alternate';

/** 하늘 비교 상태(16A)의 가짜: 보이기에 필요한 것만. */
/** resize·occluders·retake 의 차례를 함께 적는 곳 */
let log: string[] = [];

function fakeCompare() {
  const state = {
    active: false,
    layout: 'side' as Layout,
    showing: 'live' as 'frozen' | 'live',
    failed: false,
    captions: { a: [] as string[], b: [] as string[] },
  };
  const listeners = new Set<() => void>();
  const still = document.createElement('canvas');
  still.className = 'sky-compare-still';
  still.hidden = true;
  document.body.append(still);
  const calls = { retake: 0, setShowing: [] as string[] };
  const notify = () => {
    for (const l of [...listeners]) l();
  };
  return {
    state,
    listeners,
    calls,
    notify,
    active: () => state.active,
    still: () => still,
    layout: () => state.layout,
    showing: () => state.showing,
    setShowing(which: 'frozen' | 'live') {
      calls.setShowing.push(which);
      if (state.showing === which) return;
      state.showing = which;
      notify();
    },
    captions: () => structuredClone(state.captions),
    stillFailed: () => state.failed,
    retake() {
      calls.retake++;
      log.push('retake');
      notify(); // 실제 상태도 다시 찍으면 알린다(되먹임이 없어야 한다)
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
}

let compare: ReturnType<typeof fakeCompare>;
let slot: HTMLElement;
let dockUpper: HTMLElement;
let barRow: HTMLElement;
let view: SkyCompareView;
let frames: FrameRequestCallback[];
/** resize·occluders·retake 의 차례 */
let calls: string[];
let timers: Map<number, () => void>;
let timerDelays: number[];
let nextTimer: number;
let screen: boolean;
let modal: boolean;
let ovListeners: Set<() => void>;
let winListeners: Map<string, Set<() => void>>;

const win = {
  addEventListener(type: string, l: () => void) {
    if (!winListeners.has(type)) winListeners.set(type, new Set());
    winListeners.get(type)!.add(l);
  },
  removeEventListener(type: string, l: () => void) {
    winListeners.get(type)?.delete(l);
  },
};
const winCount = () => [...winListeners.values()].reduce((n, s) => n + s.size, 0);
const fire = (type: string) => {
  for (const l of [...(winListeners.get(type) ?? [])]) l();
};
const runFrames = () => {
  for (let i = 0; i < 10 && frames.length > 0; i++) {
    const fs = frames.splice(0);
    for (const f of fs) f(0);
  }
};
/** 마지막 크기 바뀜 뒤 150ms 가 지났다 */
const runTimers = () => {
  const ts = [...timers.values()];
  timers.clear();
  for (const t of ts) t();
};
const setScreen = (open: boolean) => {
  screen = open;
  for (const l of [...ovListeners]) l();
};

/** "다시 시도"가 사라질 때 초점을 받는 곳(앱은 메뉴 단추) */
let focusFallback: HTMLButtonElement;
let returnFocusCalls = 0;

/** onLayoutSettled 가 불릴 때마다 그때 "처음"·"지금" 묶음이 숨어 있었는가(묶음이 없으면 null) */
let settledLog: (boolean | null)[] = [];

function makeView() {
  view = createSkyCompareView({
    root: document.body,
    compare,
    onLayoutSettled: () => {
      const toggle = document.querySelector<HTMLElement>('.sky-compare-toggle');
      settledLog.push(toggle ? toggle.hidden === true : null);
    },
    returnFocus: () => {
      returnFocusCalls++;
      focusFallback.focus();
    },
    linesHost: dockUpper,
    linesBefore: barRow,
    slot,
    overlays: {
      anyScreenOpen: () => screen,
      anyModalOpen: () => modal,
      subscribe(l) {
        ovListeners.add(l);
        return () => void ovListeners.delete(l);
      },
    },
    resizeScene: () => calls.push('resize'),
    resendOccluders: () => calls.push('occluders'),
    win,
    setTimer: (cb, ms) => {
      const id = ++nextTimer;
      timers.set(id, cb);
      timerDelays.push(ms);
      return id;
    },
    clearTimer: (id) => void timers.delete(id),
    requestFrame: (cb) => frames.push(cb),
    cancelFrame: (id) => {
      frames[id - 1] = () => {};
    },
  });
}

/** 상태가 비교를 시작한 것처럼: 막대(다른 점 문장 ul 포함)를 slot 에 넣고 알린다. */
function startCompare(lines = ['한 줄']) {
  const bar = document.createElement('div');
  bar.className = 'sky-compare-bar';
  const ul = document.createElement('ul');
  ul.className = 'sc-lines';
  ul.setAttribute('role', 'list');
  for (const t of lines) {
    const li = document.createElement('li');
    li.className = 'sc-line';
    li.textContent = t;
    ul.append(li);
  }
  ul.hidden = lines.length === 0;
  const state = document.createElement('p');
  state.className = 'sc-state';
  const aim = document.createElement('p');
  aim.className = 'sc-aim';
  aim.textContent = '가운데에 오리온자리를 두고 보고 있어.';
  const buttons = document.createElement('div');
  buttons.className = 'sc-buttons';
  const stop = document.createElement('button');
  stop.className = 'ctl-btn sc-stop';
  stop.textContent = '그만두기';
  buttons.append(stop);
  bar.append(aim, state, ul, buttons);
  slot.replaceChildren(bar);
  compare.state.active = true;
  compare.state.showing = 'live';
  compare.state.captions = { a: ['서울 · 2026-01-15 21:00'], b: ['시드니 · 2026-01-15 23:00', '이때는 땅 아래에 있어.'] };
  compare.notify();
}
function stopCompare() {
  slot.replaceChildren();
  compare.state.active = false;
  compare.state.captions = { a: [], b: [] };
  compare.still().hidden = true; // 상태는 멈출 때 정지 화면을 숨긴다
  compare.notify();
}

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const shown = (el: Element | null) => el !== null && el.closest('[hidden]') === null && !el.classList.contains('is-paused');
const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));

beforeEach(() => {
  compare = fakeCompare();
  dockUpper = document.createElement('div');
  dockUpper.className = 'ctl-dock-upper';
  barRow = document.createElement('div');
  barRow.className = 'ctl-panel activity-bar';
  slot = document.createElement('div');
  slot.className = 'activity-slot activity-compare';
  barRow.append(slot);
  dockUpper.append(barRow);
  document.body.append(dockUpper);
  frames = [];
  calls = [];
  log = calls;
  timers = new Map();
  timerDelays = [];
  nextTimer = 0;
  screen = false;
  modal = false;
  ovListeners = new Set();
  winListeners = new Map();
  focusFallback = document.createElement('button');
  focusFallback.className = 'fallback';
  document.body.append(focusFallback);
  returnFocusCalls = 0;
  makeView();
});
afterEach(() => {
  view.destroy();
  document.body.replaceChildren();
  document.body.className = '';
});

describe('CSS rules (D4, labels, input)', () => {
  test('side by side: the 3D canvas and the live label layer take the right half, the still the left half', () => {
    for (const sel of ['.sky-compare-side #sky', '.sky-compare-side .sky-labels']) {
      const r = rule(sel);
      expect(r, sel).toMatch(/left\s*:\s*50%\s*!important/);
      expect(r, sel).toMatch(/width\s*:\s*50%\s*!important/);
    }
    const still = rule('.sky-compare-side .sky-compare-still');
    expect(still).toMatch(/left\s*:\s*0/);
    expect(still).toMatch(/width\s*:\s*50%/);
  });
  test('the still never takes pointer input, fills the canvas box and hides with [hidden]', () => {
    const base = rule('.sky-compare-still');
    expect(base).toMatch(/pointer-events\s*:\s*none/);
    expect(base).toMatch(/position\s*:\s*absolute/);
    expect(base).toMatch(/height\s*:\s*100%/);
    expect(base).toMatch(/width\s*:\s*100%/);
    expect(rule('.sky-compare-still[hidden]')).toMatch(/display\s*:\s*none/);
  });
  test('captions sit below the top panels and let drags through; the lines box scrolls inside a max-height', () => {
    const cap = rule('.sky-compare-caption');
    expect(cap).toMatch(/top\s*:\s*calc\(var\(--top-panel-height/);
    expect(cap).toMatch(/pointer-events\s*:\s*none/);
    expect(rule('.sky-compare-side .scc-b')).toMatch(/left\s*:\s*calc\(50%/);
    const lines = rule('.sky-compare-lines');
    expect(lines).toMatch(/max-height\s*:/);
    expect(lines).toMatch(/overflow-y\s*:\s*auto/);
  });
  test('low screens: the caption avoids the measured top-right panel (no hard-coded height)', () => {
    const media = (q: string) => {
      const i = css.indexOf(`@media (${q})`);
      expect(i, q).toBeGreaterThanOrEqual(0);
      let depth = 0;
      let j = css.indexOf('{', i);
      const start = j;
      for (; j < css.length; j++) {
        if (css[j] === '{') depth++;
        else if (css[j] === '}' && --depth === 0) break;
      }
      return css.slice(start, j);
    };
    const short = /\.sky-compare-caption\s*\{([^}]*)\}/.exec(media('max-height: 480px'))![1];
    expect(short).toMatch(/max-width\s*:\s*calc\(100% - 16px - var\(--top-right-width, 224px\)/);
    const tiny = /\.sky-compare-caption\s*\{([^}]*)\}/.exec(media('max-height: 340px'))![1];
    expect(tiny).toMatch(/top\s*:\s*calc\(8px \+ var\(--top-right-height, 108px\) \+ 8px \+ env\(safe-area-inset-top\)\)/);
    expect(tiny).toMatch(/max-width\s*:\s*var\(--top-right-width/);
    expect(css).not.toMatch(/\+ 108px \+/);
  });
  test('alternate layout: compact rules scoped under .sky-compare-alt (the wide layout is untouched)', () => {
    expect(rule('.sky-compare-alt .ctl-bottom .ctl-actions')).toMatch(/display\s*:\s*none/);
    expect(rule('.sky-compare-alt .sky-compare-bar .sc-aim')).toMatch(/display\s*:\s*none/);
    const lines = rule('.sky-compare-alt .sky-compare-lines');
    expect(lines).toMatch(/max-height\s*:\s*calc\(2 \* /);
    expect(lines).toMatch(/line-height\s*:/);
    expect(lines).toMatch(/margin-bottom\s*:\s*-2px/);
    const cap = rule('.sky-compare-alt .sky-compare-caption');
    expect(cap).toMatch(/top\s*:\s*calc\(var\(--top-panel-height, 124px\) \+ 14px/);
    expect(cap).toMatch(/var\(--top-right-width/);
    expect(css).toMatch(/@media \(max-height: 480px\) and \(min-width: 600px\) \{\s*\.sky-compare-alt \.ctl-steps \.ctl-btn \{[^}]*padding/);
    expect(css).not.toMatch(/\.ctl-dock-upper\s*>\s*\.sky-compare-toggle/);
    expect(css).not.toMatch(/\.ctl-panel\.sky-compare-toggle/);
  });
  test('the activity bar grows only for the compare slot', () => {
    expect(css).toMatch(/\.ctl-panel\.activity-bar:has\(>\s*\.activity-compare:not\(\[hidden\]\)\)\s*\{[^}]*max-height/);
    expect(rule('.activity-slot.activity-compare')).toMatch(/max-height\s*:\s*none/);
  });
  test('main.ts loads the stylesheet', () => {
    expect(mainTs).toContain("import './ui/sky-compare.css';");
  });
});

describe('side by side and alternating', () => {
  test('wide: the body gets sky-compare-side, the still shows, two captions with headings 처음 and 지금', () => {
    startCompare();
    expect(document.body.classList.contains('sky-compare-side')).toBe(true);
    expect(compare.still().hidden).toBe(false);
    const a = q('.scc-a')!;
    const b = q('.scc-b')!;
    expect(shown(a) && shown(b)).toBe(true);
    expect(a.querySelector('.scc-head')!.textContent).toBe(SKY_COMPARE_VIEW_TEXT.frozen);
    expect(b.querySelector('.scc-head')!.textContent).toBe(SKY_COMPARE_VIEW_TEXT.live);
    expect([...a.querySelectorAll('.scc-line')].map((e) => e.textContent)).toEqual(['서울 · 2026-01-15 21:00']);
    expect([...b.querySelectorAll('.scc-line')].map((e) => e.textContent)).toEqual(['시드니 · 2026-01-15 23:00', '이때는 땅 아래에 있어.']);
    expect(shown(q('.sky-compare-toggle'))).toBe(false); // 나란히에는 바꾸기 단추가 없다
  });

  test('narrow: no class, the still shows only while "처음" is pressed; one caption follows the visible side', () => {
    compare.state.layout = 'alternate';
    startCompare();
    expect(document.body.classList.contains('sky-compare-side')).toBe(false);
    const toggle = q('.sky-compare-toggle')!;
    expect(shown(toggle)).toBe(true);
    const [first, now] = [...toggle.querySelectorAll('button')];
    expect(first.textContent).toBe('처음');
    expect(now.textContent).toBe('지금');
    expect(first.classList.contains('ctl-btn') && now.classList.contains('ctl-btn')).toBe(true);
    expect(first.getAttribute('aria-pressed')).toBe('false');
    expect(now.getAttribute('aria-pressed')).toBe('true');
    expect(compare.still().hidden).toBe(true);
    expect(shown(q('.scc-a'))).toBe(false);
    expect(shown(q('.scc-b'))).toBe(true);

    click(first);
    expect(compare.calls.setShowing).toEqual(['frozen']);
    expect(compare.still().hidden).toBe(false);
    expect(first.getAttribute('aria-pressed')).toBe('true');
    expect(now.getAttribute('aria-pressed')).toBe('false');
    expect(shown(q('.scc-a'))).toBe(true);
    expect(shown(q('.scc-b'))).toBe(false);

    click(now);
    expect(compare.calls.setShowing).toEqual(['frozen', 'live']);
    expect(compare.still().hidden).toBe(true);
  });

  test('narrow: one compact panel — "처음"/"지금" are the first buttons of the bar\'s own button row; the lines box sits in the dock just before the bar', () => {
    compare.state.layout = 'alternate';
    startCompare();
    const row = slot.querySelector('.sc-buttons')!;
    const toggle = q('.sky-compare-toggle')!;
    expect(toggle.parentElement).toBe(row);
    expect(row.firstElementChild).toBe(toggle);
    expect(toggle.getAttribute('role')).toBe('group');
    expect(toggle.classList.contains('ctl-panel')).toBe(false);
    expect([...row.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['처음', '지금', '그만두기']);
    const kids = [...dockUpper.children];
    expect(kids.indexOf(q('.sky-compare-lines')!)).toBe(kids.indexOf(barRow) - 1);
  });

  test('narrow: the root gets sky-compare-alt (compact rules); wide does not; stop removes it', () => {
    compare.state.layout = 'alternate';
    startCompare();
    expect(document.body.classList.contains('sky-compare-alt')).toBe(true);
    expect(document.body.classList.contains('sky-compare-side')).toBe(false);
    stopCompare();
    expect(document.body.classList.contains('sky-compare-alt')).toBe(false);
    compare.state.layout = 'side';
    startCompare();
    expect(document.body.classList.contains('sky-compare-alt')).toBe(false);
    expect(shown(q('.sky-compare-toggle'))).toBe(false);
  });

  test('narrow caption: heading and place · time on ONE line; the aim line moves into the caption (small) unless a below-horizon line takes that place', () => {
    compare.state.layout = 'alternate';
    startCompare();
    compare.state.captions = { a: ['서울 · 2026-01-15 21:00'], b: ['시드니 · 2026-01-15 23:00'] };
    compare.notify();
    const b = q('.scc-b')!;
    const first = b.querySelector('.scc-first')!;
    expect(first.textContent).toBe('지금 · 시드니 · 2026-01-15 23:00');
    expect(first.querySelector('.scc-head')!.textContent).toBe('지금');
    expect(b.querySelector('.scc-aim')!.textContent).toBe('가운데에 오리온자리를 두고 보고 있어.');
    compare.state.captions = { a: ['서울 · 2026-01-15 21:00'], b: ['시드니 · 2026-01-15 23:00', '이때는 땅 아래에 있어.'] };
    compare.notify();
    expect([...b.querySelectorAll('.scc-line')].map((e) => e.textContent)).toEqual(['시드니 · 2026-01-15 23:00', '이때는 땅 아래에 있어.']);
    expect(b.querySelector('.scc-aim')).toBeNull();
  });

  test('wide caption: no aim line in the caption (the bar keeps it)', () => {
    startCompare();
    expect(q('.scc-a .scc-aim')).toBeNull();
    expect(q('.scc-b .scc-aim')).toBeNull();
  });

  test('captions update when the state notifies', () => {
    startCompare();
    compare.state.captions = { a: ['서울 · 2026-01-15 21:00'], b: ['부산 · 2026-01-15 21:00'] };
    compare.notify();
    expect([...q('.scc-b')!.querySelectorAll('.scc-line')].map((e) => e.textContent)).toEqual(['부산 · 2026-01-15 21:00']);
  });

  test('every text goes in by textContent (no markup from captions)', () => {
    startCompare();
    compare.state.captions = { a: ['<b>x</b>'], b: ['y'] };
    compare.notify();
    expect(q('.scc-a .scc-line')!.textContent).toBe('<b>x</b>');
    expect(q('.scc-a b')).toBeNull();
  });
});

describe('the difference lines leave the activity bar', () => {
  test('the controller list moves into its own .sky-compare-lines box (role=list) outside the slot', () => {
    startCompare(['가', '나']);
    const box = q('.sky-compare-lines')!;
    expect(box.getAttribute('role')).toBe('list');
    expect(box.classList.contains('ctl-panel')).toBe(true);
    expect(slot.querySelector('.sc-lines')).toBeNull();
    expect([...box.querySelectorAll('.sc-line')].map((l) => l.textContent)).toEqual(['가', '나']);
    expect(shown(box)).toBe(true);
  });
  test('no lines: the box is hidden', () => {
    startCompare([]);
    expect(shown(q('.sky-compare-lines'))).toBe(false);
  });
});

describe('layout changes resize the scene, re-send occluders and retake', () => {
  test('start: class first, then resize and occluders at once, then one retake on the next frame (resize → occluders → retake)', () => {
    startCompare();
    expect(calls).toEqual(['resize', 'occluders']);
    expect(compare.calls.retake).toBe(0);
    runFrames();
    expect(calls).toEqual(['resize', 'occluders', 'retake']);
    runFrames();
    expect(compare.calls.retake).toBe(1); // 다시 찍기의 알림이 또 다시 찍게 하지 않는다
  });

  test('window resizes are debounced: one trailing relayout 150 ms after the last event (resize → occluders → retake)', () => {
    startCompare();
    runFrames();
    calls.length = 0;
    compare.calls.retake = 0;
    compare.state.layout = 'alternate';
    fire('resize');
    fire('resize');
    fire('orientationchange');
    runFrames();
    expect(calls).toEqual([]); // 끄는 동안에는 아무것도 하지 않는다
    expect(timers.size).toBe(1);
    expect(timerDelays.every((ms) => ms === 150)).toBe(true);
    runTimers();
    expect(document.body.classList.contains('sky-compare-side')).toBe(false);
    expect(calls).toEqual(['resize', 'occluders', 'retake']);
    // 넓어지면 다시 나란히
    calls.length = 0;
    compare.state.layout = 'side';
    fire('resize');
    runTimers();
    expect(document.body.classList.contains('sky-compare-side')).toBe(true);
    expect(calls).toEqual(['resize', 'occluders', 'retake']);
  });

  test('a resize in the same layout still retakes once (the still gets the new pixel size)', () => {
    startCompare();
    runFrames();
    calls.length = 0;
    fire('resize');
    runTimers();
    expect(calls).toEqual(['resize', 'occluders', 'retake']);
  });

  test('onLayoutSettled is called once after the settled render of a resize, with the new layout already shown', () => {
    startCompare();
    runFrames();
    settledLog = [];
    compare.state.layout = 'alternate';
    fire('resize');
    fire('resize');
    expect(settledLog).toEqual([]); // 끄는 동안에는 부르지 않는다
    runTimers();
    expect(settledLog).toEqual([false]); // 번갈아: 묶음이 이미 보인다
    compare.state.layout = 'side';
    fire('resize');
    runTimers();
    expect(settledLog).toEqual([false, true]);
  });

  test('a resize while a screen is open waits: the screen closing does the one resize and retake', () => {
    startCompare();
    runFrames();
    setScreen(true);
    calls.length = 0;
    fire('resize');
    runTimers();
    runFrames();
    expect(calls).toEqual([]);
    setScreen(false);
    runFrames();
    expect(calls).toEqual(['resize', 'occluders', 'retake']);
  });
});

describe('capture failure', () => {
  test('shows "그림을 만들지 못했어." with "다시 시도" over the frozen half; retry calls retake', () => {
    startCompare();
    compare.state.failed = true;
    compare.notify();
    const fail = q('.sky-compare-fail')!;
    expect(shown(fail)).toBe(true);
    expect(fail.querySelector('p')!.textContent).toBe('그림을 만들지 못했어.');
    const retry = [...fail.querySelectorAll('button')].find((b) => b.textContent === '다시 시도')!;
    expect(retry.classList.contains('ctl-btn')).toBe(true);
    const before = compare.calls.retake;
    click(retry);
    expect(compare.calls.retake).toBe(before + 1);
    compare.state.failed = false;
    compare.notify();
    expect(shown(q('.sky-compare-fail'))).toBe(false);
  });
  test('narrow: the failure shows only while the frozen side is shown', () => {
    compare.state.layout = 'alternate';
    startCompare();
    compare.state.failed = true;
    compare.notify();
    expect(shown(q('.sky-compare-fail'))).toBe(false);
    compare.setShowing('frozen');
    expect(shown(q('.sky-compare-fail'))).toBe(true);
  });
});

describe('screens', () => {
  test('while a screen is open the still, captions, lines and toggle hide; the class stays (no renderer resize under the screen); on close they return and the still is retaken once', () => {
    startCompare();
    runFrames();
    calls.length = 0;
    setScreen(true);
    expect(document.body.classList.contains('sky-compare-side')).toBe(true);
    expect(compare.still().hidden).toBe(true);
    expect(shown(q('.scc-a'))).toBe(false);
    expect(shown(q('.scc-b'))).toBe(false);
    expect(shown(q('.sky-compare-lines'))).toBe(false);
    runFrames();
    expect(calls).toEqual([]); // 화면이 열려 있는 동안 크기를 바꾸지도 찍지도 않는다
    setScreen(false);
    expect(compare.still().hidden).toBe(false);
    expect(shown(q('.scc-a'))).toBe(true);
    expect(shown(q('.sky-compare-lines'))).toBe(true);
    runFrames();
    expect(calls).toEqual(['retake']);
  });
  test('narrow: closing a screen also retakes', () => {
    compare.state.layout = 'alternate';
    startCompare();
    runFrames();
    compare.calls.retake = 0;
    setScreen(true);
    setScreen(false);
    runFrames();
    expect(compare.calls.retake).toBe(1);
    expect(calls.filter((c) => c === 'resize')).toHaveLength(0); // 번갈아에서는 캔버스 크기가 그대로다
  });
  test('a modal hides the view parts too', () => {
    startCompare();
    modal = true;
    for (const l of [...ovListeners]) l();
    expect(shown(q('.sky-compare-lines'))).toBe(false);
    expect(shown(q('.scc-a'))).toBe(false);
  });
});

describe('stop and destroy', () => {
  test('stop removes the class and every view node, resizes the canvas back and re-sends occluders', () => {
    startCompare();
    runFrames();
    calls.length = 0;
    stopCompare();
    expect(document.body.classList.contains('sky-compare-side')).toBe(false);
    for (const sel of ['.sky-compare-caption', '.sky-compare-lines', '.sky-compare-toggle', '.sky-compare-fail', '.sc-lines']) expect(q(sel), sel).toBeNull();
    expect(calls).toEqual(['resize', 'occluders']);
    expect(winCount()).toBe(0);
    expect(timers.size).toBe(0);
    const r = compare.calls.retake;
    runFrames();
    expect(compare.calls.retake).toBe(r);
  });

  test('30 start/stop cycles leave no class, no nodes, no window listeners and no pending frames; destroy unsubscribes', () => {
    for (let i = 0; i < 30; i++) {
      compare.state.layout = i % 2 === 0 ? 'side' : 'alternate';
      startCompare();
      if (i % 3 === 0) runFrames();
      if (i % 4 === 0) fire('resize');
      stopCompare();
    }
    runFrames();
    expect(document.body.classList.contains('sky-compare-side')).toBe(false);
    expect(document.querySelectorAll('.sky-compare-caption, .sky-compare-lines, .sky-compare-toggle, .sky-compare-fail').length).toBe(0);
    expect(winCount()).toBe(0);
    expect(timers.size).toBe(0);
    expect(compare.listeners.size).toBe(1);
    expect(ovListeners.size).toBe(1);
    view.destroy();
    expect(compare.listeners.size).toBe(0);
    expect(ovListeners.size).toBe(0);
  });

  test('destroy while active removes the class, the nodes and the window listeners', () => {
    startCompare();
    view.destroy();
    expect(document.body.classList.contains('sky-compare-side')).toBe(false);
    expect(q('.sky-compare-caption')).toBeNull();
    expect(q('.sky-compare-lines')).toBeNull();
    expect(winCount()).toBe(0);
    runFrames();
    runTimers();
    expect(compare.calls.retake).toBe(0);
    view.destroy(); // 두 번 불러도 괜찮다
  });

  test('a restart (stop then start inside the state) shows the new bar list, not the old one', () => {
    startCompare(['옛 줄']);
    stopCompare();
    startCompare(['새 줄']);
    expect([...document.querySelectorAll('.sc-line')].map((l) => l.textContent)).toEqual(['새 줄']);
  });
});

describe('panel observer (고칠 차례 B)', () => {
  test('50 start/stop cycles: the panel observer tracks as many panels as before the first one', async () => {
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
      const stopWatch = watchPanelRects(document.body, () => {}, (cb) => queueMicrotask(cb));
      const initial = watched.size;
      for (let i = 0; i < 50; i++) {
        startCompare();
        runFrames();
        await flush();
        stopCompare();
        await flush();
      }
      expect(watched.size).toBe(initial);
      stopWatch();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('focus when "다시 시도" goes away (고칠 차례 B)', () => {
  const retryBtn = () => [...q('.sky-compare-fail')!.querySelectorAll('button')].find((b) => b.textContent === '다시 시도')!;
  test('the retry succeeds while focused: the panel hides and focus moves to the fallback, not <body>', () => {
    startCompare();
    compare.state.failed = true;
    compare.notify();
    retryBtn().focus();
    expect(document.activeElement).toBe(retryBtn());
    compare.state.failed = false;
    compare.notify();
    expect(shown(q('.sky-compare-fail'))).toBe(false);
    expect(document.activeElement).toBe(focusFallback);
    expect(returnFocusCalls).toBe(1);
  });
  test('the comparison stops while "다시 시도" is focused: focus moves to the fallback', () => {
    startCompare();
    compare.state.failed = true;
    compare.notify();
    retryBtn().focus();
    stopCompare();
    expect(q('.sky-compare-fail')).toBeNull();
    expect(document.activeElement).toBe(focusFallback);
  });
  test('focus elsewhere: the panel hides without moving focus', () => {
    const other = document.createElement('button');
    document.body.append(other);
    startCompare();
    compare.state.failed = true;
    compare.notify();
    other.focus();
    compare.state.failed = false;
    compare.notify();
    stopCompare();
    expect(returnFocusCalls).toBe(0);
    expect(document.activeElement).toBe(other);
  });
});
