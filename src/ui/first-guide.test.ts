// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { bodyState } from '../astro/bodies';
import { observability } from '../astro/observability';
import * as suggestModule from '../astro/suggest';
import { placeById } from '../data/places';
import type { ExplorerState } from '../explore/explorer';
import { GUIDE_KEY, loadGuideDone } from '../state/guide-store';
import { createConditionStore, type ConditionStore } from '../state/conditions';
import { TARGETS } from '../targets/targets';
import { createActivityBar, type ActivityBar } from './activity-bar';
import { createFirstGuide, currentMagnitude, firstTarget, FIRST_GUIDE_TEXT, type FirstGuide } from './first-guide';
import { createOverlays, type Overlays } from './overlays';
import type { Toast } from './toast';

vi.mock('../astro/suggest', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../astro/suggest')>();
  return { ...actual, suggest: vi.fn(actual.suggest) };
});
const suggestSpy = vi.mocked(suggestModule.suggest);

const SEOUL = placeById('seoul')!;
const NIGHT = new Date('2026-11-21T12:00:00Z'); // 서울 21:00
const NOON = new Date('2026-11-21T03:00:00Z'); // 서울 12:00

describe('currentMagnitude', () => {
  test('bodies use bodyState, others use Target.mag, may be null', () => {
    const moon = TARGETS.find((t) => t.body === 'moon')!;
    expect(currentMagnitude(moon, SEOUL, NIGHT)).toBe(bodyState('moon', SEOUL, NIGHT).magnitude);
    const fixed = TARGETS.find((t) => !t.body && t.mag !== null)!;
    expect(currentMagnitude(fixed, SEOUL, NIGHT)).toBe(fixed.mag);
    expect(currentMagnitude({ ...fixed, mag: null }, SEOUL, NIGHT)).toBeNull();
  });
});

describe('firstTarget', () => {
  beforeEach(() => {
    suggestSpy.mockClear();
  });
  test('Seoul 2026-11-21T12:00Z: the brightest good target, ranked independently, is the Moon', () => {
    const good = TARGETS.filter((t) => observability(t, SEOUL, NIGHT).state === 'good');
    expect(good.length).toBeGreaterThan(1);
    const ranked = [...good].sort((a, b) => (currentMagnitude(a, SEOUL, NIGHT) ?? 99) - (currentMagnitude(b, SEOUL, NIGHT) ?? 99));
    const r = firstTarget(SEOUL, NIGHT);
    expect(r).not.toBeNull();
    expect('suggestion' in r!).toBe(false);
    expect(r!.target.id).toBe(ranked[0].id);
    expect(r!.target.body).toBe('moon');
    expect(suggestSpy).not.toHaveBeenCalled();
  });
  test('daytime with nothing good: suggest is called exactly once, result carries it, never the Sun', () => {
    expect(TARGETS.some((t) => observability(t, SEOUL, NOON).state === 'good')).toBe(false);
    const r = firstTarget(SEOUL, NOON);
    expect(r).not.toBeNull();
    expect(suggestSpy).toHaveBeenCalledTimes(1);
    expect('suggestion' in r!).toBe(true);
    expect(r!.target.body).not.toBe('sun');
    expect(r!.target.id).toBe(suggestSpy.mock.calls[0][0].id);
  });
});

function fakeExplorer() {
  let st = { walker: { x: 0, z: 0 }, mode: 'walk' } as unknown as ExplorerState;
  const subs = new Set<(s: ExplorerState) => void>();
  const moves = new Set<(w: { x: number; z: number }) => void>();
  return {
    state: () => st,
    subscribe: (l: (s: ExplorerState) => void) => (subs.add(l), () => subs.delete(l)),
    onMove: (l: (w: { x: number; z: number }) => void) => (moves.add(l), () => moves.delete(l)),
    walkTo(x: number, z: number) {
      st = { ...st, walker: { x, z } };
      for (const l of [...moves]) l({ x, z });
    },
    setMode(mode: 'walk' | 'sky') {
      st = { ...st, mode } as ExplorerState;
      for (const l of [...subs]) l(st);
    },
    counts: () => ({ subs: subs.size, moves: moves.size }),
  };
}

const memStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

let host: HTMLElement;
let overlays: Overlays;
let bar: ActivityBar;
let ex: ReturnType<typeof fakeExplorer>;
let store: ConditionStore;
let storage: ReturnType<typeof memStorage>;
let toast: { show: ReturnType<typeof vi.fn<Toast['show']>>; append: ReturnType<typeof vi.fn<Toast['append']>>; showing: ReturnType<typeof vi.fn<Toast['showing']>>; text: ReturnType<typeof vi.fn<Toast['text']>>; destroy: ReturnType<typeof vi.fn<Toast['destroy']>> };
let frames: FrameRequestCallback[];
let clock = 0;
let timers: { id: number; at: number; cb: () => void }[];
let cancelled: number[];
let cleared: number[];
let guide: FirstGuide | null;
let observe: ReturnType<typeof vi.fn<(id: string) => void>>;
let goTo: ReturnType<typeof vi.fn<(d: Date) => void>>;
let openMap: ReturnType<typeof vi.fn<() => void>>;

const flush = () => {
  const f = frames.splice(0);
  for (const cb of f) cb(0);
};
/** 시계를 ms 만큼 옮기고 기한이 된 타이머를 부른다. */
const advance = (ms: number) => {
  clock += ms;
  for (const t of timers.filter((x) => x.at <= clock)) {
    timers = timers.filter((x) => x !== t);
    t.cb();
  }
};
const slot = () => bar.slot('guide');
const buttons = () => [...slot().querySelectorAll('button')].map((b) => b.textContent);
const press = (label: string) => [...slot().querySelectorAll('button')].find((b) => b.textContent === label)!.click();

function make(opts: { touch?: boolean; storage?: Parameters<typeof createFirstGuide>[0]['storage']; instant?: Date; returnFocus?: () => void } = {}) {
  store = createConditionStore({ place: SEOUL, instant: opts.instant ?? NIGHT });
  guide = createFirstGuide({
    slot: slot(),
    setActive: (on) => bar.setActive('guide', on),
    explorer: ex,
    store,
    onObserve: observe,
    onGoTo: goTo,
    onOpenMap: openMap,
    touch: opts.touch ?? false,
    storage: opts.storage === undefined ? storage : opts.storage,
    toast,
    requestFrame: (cb) => frames.push(cb),
    cancelFrame: (id) => void cancelled.push(id),
    now: () => clock,
    setTimer: (cb, ms) => {
      const id = timers.length + 100;
      timers.push({ id, at: clock + ms, cb });
      return id;
    },
    clearTimer: (id) => {
      cleared.push(id);
      timers = timers.filter((t) => t.id !== id);
    },
    ...(opts.returnFocus ? { returnFocus: opts.returnFocus } : {}),
  });
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  overlays = createOverlays({ container: document.body, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
  bar = createActivityBar({ host, overlays });
  ex = fakeExplorer();
  storage = memStorage();
  toast = { show: vi.fn<Toast['show']>(), append: vi.fn<Toast['append']>(), showing: vi.fn<Toast['showing']>(() => false), text: vi.fn<Toast['text']>(() => ''), destroy: vi.fn<Toast['destroy']>() };
  frames = [];
  clock = 10_000;
  timers = [];
  cancelled = [];
  cleared = [];
  observe = vi.fn<(id: string) => void>();
  goTo = vi.fn<(d: Date) => void>();
  openMap = vi.fn<() => void>();
  suggestSpy.mockClear();
});
afterEach(() => {
  guide?.destroy();
  bar.destroy();
  overlays.destroy();
  document.body.replaceChildren();
});

const T = FIRST_GUIDE_TEXT;
const DONE_JOINED = "잘했어! 이제 마음대로 탐험해 봐. 내 위치의 하늘도 볼 수 있어. 지도에서 '내 위치'를 눌러 봐.";
const LOCATION_ONLY = "내 위치의 하늘도 볼 수 있어. 지도에서 '내 위치'를 눌러 봐.";
const stored = () => loadGuideDone(storage);

describe('first guide flow', () => {
  test('returns null when already done; otherwise step 1 shows at once in the bar', () => {
    storage.setItem(GUIDE_KEY, '{"v":1,"done":true}');
    make();
    expect(guide).toBeNull();
    expect(bar.slot('guide').hidden).toBe(true);
    storage.m.clear();
    make();
    expect(guide).not.toBeNull();
    expect(slot().textContent).toContain('걸어 보자. W, A, S, D 키로 움직여.');
    expect(buttons()).toEqual(['건너뛰기']);
    expect(slot().hidden).toBe(false);
    expect(host.querySelector<HTMLElement>('.activity-bar')!.hidden).toBe(false);
  });

  test('touch wording', () => {
    make({ touch: true });
    expect(slot().textContent).toContain('걸어 보자. 화면 왼쪽을 누르고 밀어 봐.');
  });

  test('walking 1 m or less stays at step 1; more than 1 m from where it started goes to step 2', () => {
    make();
    ex.walkTo(0.5, 0.5);
    expect(slot().textContent).toContain('걸어 보자');
    ex.walkTo(0, 1);
    expect(slot().textContent).toContain('걸어 보자');
    ex.walkTo(0, 1.01);
    expect(slot().textContent).toContain('하늘을 올려다보자. 화면을 위로 끌거나 \'하늘 보기\'를 눌러 봐.');
    expect(buttons()).toEqual(['건너뛰기']);
  });

  test('the walker place reset (a new place) does not count as walking', () => {
    make();
    ex.walkTo(0.2, 0);
    store.setPlace(placeById('sydney')!); // 앱이 resetWalker 를 부르면 onMove 가 먼저 온다: 자리는 바뀌었어도 걸음이 아니다
    ex.walkTo(40, 40);
    expect(slot().textContent).toContain('걸어 보자');
  });

  test('step 2 goes to step 3 when the mode becomes sky; sky during step 1 skips to step 3', () => {
    make();
    ex.walkTo(0, 2);
    ex.setMode('sky');
    expect(slot().textContent).toContain('첫 관측을 해 보자');
    guide!.destroy();
    document.body.replaceChildren();
    ex = fakeExplorer();
    host = document.createElement('div');
    document.body.append(host);
    bar.destroy();
    bar = createActivityBar({ host, overlays });
    make();
    ex.setMode('sky'); // 걷기 전에 올려다봤다
    expect(slot().textContent).toContain('첫 관측을 해 보자');
  });

  test('if the mode is already sky when step 2 would start, goes straight to step 3', () => {
    make();
    // 걷는 도중 모드가 sky 가 되었지만 알림 없이(상태만) 바뀐 경우
    (ex.state() as { mode: string }).mode = 'sky';
    ex.walkTo(0, 3);
    expect(slot().textContent).toContain('첫 관측을 해 보자');
  });

  test('step 3 with a good target: the name with its subject particle and "관측하러 가기" -> onObserve(id)', () => {
    make();
    ex.setMode('sky');
    const r = firstTarget(SEOUL, NIGHT)!;
    expect(r.target.body).toBe('moon');
    expect(slot().textContent).toContain('첫 관측을 해 보자. 지금은 달이 보기 좋아.');
    expect(T.step3Good('달')).toBe('첫 관측을 해 보자. 지금은 달이 보기 좋아.');
    expect(T.step3Good('목성')).toBe('첫 관측을 해 보자. 지금은 목성이 보기 좋아.');
    expect(T.step3Good('시리우스')).toBe('첫 관측을 해 보자. 지금은 시리우스가 보기 좋아.');
    expect(buttons()).toEqual(['관측하러 가기', '건너뛰기']);
    press('관측하러 가기');
    expect(observe).toHaveBeenCalledWith(r.target.id);
    expect(suggestSpy).not.toHaveBeenCalled();
  });

  test('step 3 with nothing good: the suggestion sentence and a go-to button -> onGoTo(instant)', () => {
    make({ instant: NOON });
    ex.setMode('sky');
    expect(suggestSpy).toHaveBeenCalledTimes(1);
    const sug = suggestSpy.mock.results[0].value as suggestModule.Suggestion;
    expect(sug.kind).toBe('goTo');
    expect(buttons()).toEqual(['보이는 때로 이동', '건너뛰기']);
    expect(slot().textContent).toContain('지금은 보기 좋은 대상이 없어.');
    press('보이는 때로 이동');
    expect(goTo).toHaveBeenCalledWith((sug as { instant: Date }).instant);
  });

  test('step 3 where the target never rises: the Phase 3 sentence and "지도 열기" -> onOpenMap', () => {
    suggestSpy.mockReturnValueOnce({ kind: 'neverRises' });
    make({ instant: NOON });
    ex.setMode('sky');
    expect(slot().textContent).toContain('여기서는 볼 수 없어. 다른 도시로 가 볼까?');
    expect(buttons()).toEqual(['지도 열기', '건너뛰기']);
    press('지도 열기');
    expect(openMap).toHaveBeenCalledTimes(1);
  });

  test('step 3 is recomputed (at most once per frame) when the instant changes', () => {
    make();
    ex.setMode('sky');
    expect(slot().textContent).toContain('달이');
    store.setInstant(NOON);
    store.setInstant(new Date(NOON.getTime() + 60_000));
    expect(frames.length).toBe(1);
    advance(500);
    flush();
    expect(suggestSpy).toHaveBeenCalledTimes(1);
    expect(buttons()).toEqual(['보이는 때로 이동', '건너뛰기']);
    store.setInstant(NIGHT);
    advance(500);
    flush();
    expect(slot().textContent).toContain('달이 보기 좋아');
  });

  test('skip exists on every step, finishes with only the location sentence and no done toast', () => {
    for (const goStep of [0, 1, 2]) {
      storage.m.clear();
      toast.show.mockClear();
      make();
      if (goStep >= 1) ex.walkTo(0, 2);
      if (goStep >= 2) ex.setMode('sky');
      expect(buttons()).toContain('건너뛰기');
      press('건너뛰기');
      expect(stored()).toBe(true);
      expect(toast.show).toHaveBeenCalledTimes(1);
      expect(toast.show).toHaveBeenCalledWith(LOCATION_ONLY, { ms: 6000 });
      expect(slot().textContent).toBe('');
      expect(host.querySelector<HTMLElement>('.activity-bar')!.hidden).toBe(true);
      guide!.destroy();
      document.body.replaceChildren();
      ex = fakeExplorer();
      host = document.createElement('div');
      document.body.append(host);
      bar.destroy();
      bar = createActivityBar({ host, overlays });
    }
  });

  test('noteDrew at any step (even without walking) finishes with ONE joined toast of 8000 ms, saves done, removes listeners', () => {
    make();
    guide!.noteDrew();
    expect(toast.show).toHaveBeenCalledTimes(1);
    expect(toast.show).toHaveBeenCalledWith(DONE_JOINED, { ms: 8000 });
    expect(stored()).toBe(true);
    expect(slot().textContent).toBe('');
    expect(host.querySelector<HTMLElement>('.activity-bar')!.hidden).toBe(true);
    expect(ex.counts()).toEqual({ subs: 0, moves: 0 });
  });

  test('after finishing, noteDrew, skip and destroy do nothing more (no second toast)', () => {
    make();
    ex.setMode('sky');
    guide!.noteDrew();
    guide!.noteDrew();
    guide!.destroy();
    guide!.destroy();
    ex.walkTo(5, 5);
    ex.setMode('walk');
    store.setInstant(NOON);
    flush();
    expect(toast.show).toHaveBeenCalledTimes(1);
    expect(suggestSpy).not.toHaveBeenCalled();
    expect(slot().textContent).toBe('');
  });

  test('destroy without finishing does not save and does not toast, and stops listening', () => {
    make();
    guide!.destroy();
    guide!.destroy();
    expect(stored()).toBe(false);
    expect(toast.show).not.toHaveBeenCalled();
    expect(ex.counts()).toEqual({ subs: 0, moves: 0 });
    expect(slot().textContent).toBe('');
    expect(host.querySelector<HTMLElement>('.activity-bar')!.hidden).toBe(true);
  });

  test('without usable storage the guide still ends for this session and never throws', () => {
    const throwing = {
      getItem: () => {
        throw new Error('x');
      },
      setItem: () => {
        throw new Error('x');
      },
    };
    make({ storage: throwing });
    expect(guide).not.toBeNull();
    expect(() => press('건너뛰기')).not.toThrow();
    expect(slot().textContent).toBe('');
    expect(toast.show).toHaveBeenCalledTimes(1);
    guide!.destroy();
    make({ storage: null });
    expect(guide).not.toBeNull();
    guide!.noteDrew();
    expect(toast.show).toHaveBeenLastCalledWith(DONE_JOINED, { ms: 8000 });
  });

  test('place change at step 3 (nothing good): the button jumps to the NEW place\'s instant, not the old one', () => {
    make({ instant: NOON });
    ex.setMode('sky');
    const first = (suggestSpy.mock.results[0].value as { instant: Date }).instant;
    const sydney = placeById('sydney')!;
    store.setPlace(sydney);
    advance(500);
    flush();
    expect(suggestSpy).toHaveBeenCalledTimes(2);
    const second = (suggestSpy.mock.results[1].value as suggestModule.Suggestion & { instant?: Date });
    expect(suggestSpy.mock.calls[1][1].id).toBe('sydney');
    if (second.kind === 'goTo') {
      expect(second.instant.getTime()).not.toBe(first.getTime());
      press('보이는 때로 이동');
      expect(goTo).toHaveBeenCalledTimes(1);
      expect(goTo).toHaveBeenCalledWith(second.instant);
    } else {
      expect(buttons()).toContain('지도 열기');
    }
  });

  test('the same line and button after an instant change still jump to the current suggestion', () => {
    make({ instant: NOON });
    ex.setMode('sky');
    const a = (suggestSpy.mock.results[0].value as { instant: Date }).instant;
    store.setInstant(new Date(NOON.getTime() + 2 * 3_600_000));
    advance(500);
    flush();
    const b = suggestSpy.mock.results[1].value as { kind: string; instant: Date };
    press('보이는 때로 이동');
    expect(goTo).toHaveBeenCalledWith(b.instant);
    expect(b.instant.getTime() === a.getTime() || goTo.mock.calls[0][0] !== a).toBe(true);
  });

  test('120 instant changes within one simulated second cost at most 2 suggest calls; a change after 500 ms costs one more, also within the same hour', () => {
    make({ instant: NOON });
    ex.setMode('sky');
    expect(suggestSpy).toHaveBeenCalledTimes(1);
    for (let i = 1; i <= 120; i++) {
      store.setInstant(new Date(NOON.getTime() + i * 60_000)); // 2 시간 훑는다
      advance(8);
      flush();
    }
    expect(suggestSpy.mock.calls.length).toBeLessThanOrEqual(2);
    advance(600); // 미뤄 둔 계산이 끝난다
    const before = suggestSpy.mock.calls.length;
    advance(600);
    store.setInstant(new Date(NOON.getTime() + 4 * 3_600_000));
    flush();
    advance(0);
    expect(suggestSpy.mock.calls.length).toBe(before + 1);
    // 같은 시 안에서 움직여도 500 ms 가 지났으면 다시 계산한다(고친 것: 시 열쇠는 같은 시 안의 변화를 놓쳤다)
    advance(600);
    store.setInstant(new Date(NOON.getTime() + 4 * 3_600_000 + 60_000));
    flush();
    advance(600);
    expect(suggestSpy.mock.calls.length).toBe(before + 2);
  });

  test('a changed place is recomputed (after the 500 ms) even within the same hour; one sky table is reused per place', () => {
    make({ instant: NOON });
    ex.setMode('sky');
    store.setPlace(placeById('tokyo')!);
    advance(500);
    flush();
    expect(suggestSpy).toHaveBeenCalledTimes(2);
    store.setPlace(placeById('seoul')!);
    advance(600);
    flush();
    expect(suggestSpy).toHaveBeenCalledTimes(3);
    const t1 = suggestSpy.mock.calls[0][3];
    const t3 = suggestSpy.mock.calls[2][3];
    expect(t1).toBeDefined();
    expect(t3).toBe(t1); // 서울 표를 다시 쓴다
  });

  test('destroy and finish cancel a pending frame and a pending timer (recorded cancel calls)', () => {
    make({ instant: NOON });
    ex.setMode('sky');
    store.setInstant(new Date(NOON.getTime() + 3_600_000)); // 500 ms 전: 프레임 + 타이머 대기
    expect(frames.length).toBe(1);
    guide!.destroy();
    expect(cancelled.length).toBe(1);
    expect(frames.length).toBe(1); // 대기열의 것은 취소 표시만(부르면 아무 일도 없다)
    flush();
    expect(suggestSpy).toHaveBeenCalledTimes(1);
    // 끝내기도 같다
    make({ instant: NOON });
    ex.setMode('sky');
    store.setInstant(new Date(NOON.getTime() + 3_600_000));
    flush();
    expect(timers.length).toBe(1);
    const n = cleared.length;
    guide!.noteDrew();
    expect(cleared.length).toBe(n + 1);
    expect(timers.length).toBe(0);
  });

  test('first target is "ok" (visible, not good): the child can observe it now with the new sentence', () => {
    const JUNE = new Date('2026-06-15T12:00:00Z'); // 서울 21:00
    const r = firstTarget(SEOUL, JUNE)!;
    expect('suggestion' in r || 'state' in r).toBe(true);
    expect(TARGETS.some((t) => observability(t, SEOUL, JUNE).state === 'good')).toBe(false);
    expect(observability(r.target, SEOUL, JUNE).state).toBe('ok');
    expect((r as { state: string }).state).toBe('ok');
    make({ instant: JUNE });
    ex.setMode('sky');
    expect(slot().textContent).toContain(T.step3Ok(r.target.nameKo));
    expect(T.step3Ok('금성')).toBe('첫 관측을 해 보자. 지금은 금성을 볼 수 있어.');
    expect(T.step3Ok('달')).toBe('첫 관측을 해 보자. 지금은 달을 볼 수 있어.');
    expect(T.step3Ok('목성')).toBe('첫 관측을 해 보자. 지금은 목성을 볼 수 있어.');
    expect(buttons()).toEqual(['관측하러 가기', '건너뛰기']);
    press('관측하러 가기');
    expect(observe).toHaveBeenCalledWith(r.target.id);
  });

  test('first target not visible now but a goTo exists: "지금은 보기 좋은 대상이 없어." + "보이는 때로 이동" (exact sentence)', () => {
    expect(T.step3NoneGood).toBe('지금은 보기 좋은 대상이 없어.');
    make({ instant: NOON });
    ex.setMode('sky');
    const r = firstTarget(SEOUL, NOON)!;
    expect((r as { state: string }).state).not.toBe('ok');
    expect(slot().querySelector('.fg-line')!.textContent).toBe('지금은 보기 좋은 대상이 없어.');
  });


  test('never disables or covers anything outside the bar; hidden while a screen is open and a mission outranks it', () => {
    const other = document.createElement('button');
    host.append(other);
    make();
    expect(host.querySelectorAll('[inert],[aria-disabled="true"],[disabled]').length).toBe(0);
    bar.setActive('mission', true);
    expect(bar.slot('mission').hidden).toBe(false);
    expect(slot().hidden).toBe(true);
    ex.walkTo(0, 2); // 가려져 있어도 단계는 간다
    bar.setActive('mission', false);
    expect(slot().hidden).toBe(false);
    expect(slot().textContent).toContain('하늘을 올려다보자');
  });
});

describe('fix wave C: a time throttle instead of the hour key (13) and focus when the bar goes away (16)', () => {
  // 서울 2026-01-09: 07:00 KST 에는 달이 보기 좋고, 07:59 KST 에는 해가 떠서(약 +1.2°) 달이 너무 밝은 하늘에 있다
  const AT_0700 = new Date('2026-01-08T22:00:00Z');
  const AT_0759 = new Date('2026-01-08T22:59:00Z');
  const moon = TARGETS.find((t) => t.body === 'moon')!;
  /** 3단계의 글이 그때 정말 맞는가: 이름을 댄 대상의 상태를 observability 로 다시 본다. */
  function expectLineTrueAt(when: Date): void {
    const line = slot().querySelector('.fg-line')!.textContent ?? '';
    const good = /^첫 관측을 해 보자\. 지금은 (.+?)(이|가) 보기 좋아\.$/.exec(line);
    const ok = /^첫 관측을 해 보자\. 지금은 (.+?)(을|를) 볼 수 있어\.$/.exec(line);
    const named = (name: string) => TARGETS.find((t) => t.nameKo === name)!;
    if (good) expect(observability(named(good[1]), SEOUL, when).state).toBe('good');
    else if (ok) {
      expect(observability(named(ok[1]), SEOUL, when).state).toBe('ok');
      expect(TARGETS.filter((t) => t.body !== 'sun').some((t) => observability(t, SEOUL, when).state === 'good')).toBe(false);
    } else expect(TARGETS.filter((t) => t.body !== 'sun').some((t) => observability(t, SEOUL, when).state === 'good')).toBe(false);
  }

  test('preconditions: the Moon is good at 07:00 and too bright at 07:59, the same local hour', () => {
    expect(observability(moon, SEOUL, AT_0700).state).toBe('good');
    expect(observability(moon, SEOUL, AT_0759).state).toBe('tooBright');
    expect(bodyState('sun', SEOUL, AT_0759).horizontal.altDeg).toBeGreaterThan(0.5);
  });

  test('Seoul 2026-01-09, step 3 at 07:00 says the Moon is good; at 07:59 (same hour) the line changes within 500 ms to one that is true then', () => {
    make({ instant: AT_0700 });
    ex.setMode('sky');
    expect(firstTarget(SEOUL, AT_0700)!.target.body).toBe('moon');
    expect(slot().textContent).toContain('지금은 달이 보기 좋아.');
    expectLineTrueAt(AT_0700);
    advance(1000);
    store.setInstant(AT_0759);
    flush();
    advance(500);
    flush();
    expect(slot().textContent).not.toContain('달이 보기 좋아');
    expectLineTrueAt(AT_0759);
  });

  test('120 changes in one second cost at most 3 suggest calls (leading, one throttled, trailing) and the last state is always evaluated', () => {
    make({ instant: NOON });
    ex.setMode('sky');
    advance(1000);
    suggestSpy.mockClear();
    let last = NOON;
    for (let i = 1; i <= 120; i++) {
      last = new Date(NOON.getTime() + i * 20_000); // 같은 시 안에서 40분 훑는다
      store.setInstant(last);
      advance(8);
      flush();
    }
    advance(1000);
    flush();
    expect(suggestSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(suggestSpy.mock.calls.length).toBeLessThanOrEqual(3);
    expect(suggestSpy.mock.calls.at(-1)![2].getTime()).toBe(last.getTime());
    // 조용해진 뒤에는 더 계산하지 않는다
    const n = suggestSpy.mock.calls.length;
    advance(2000);
    flush();
    expect(suggestSpy.mock.calls.length).toBe(n);
  });

  test('"관측하러 가기" re-checks the first target for the current instant: still good → observe; no longer good → no observe, the line updates', () => {
    make({ instant: AT_0700 });
    ex.setMode('sky');
    press('관측하러 가기');
    expect(observe).toHaveBeenCalledWith(moon.id);
    observe.mockClear();
    advance(1000);
    store.setInstant(AT_0759); // 계산은 아직 미뤄져 있다(프레임도 돌지 않았다)
    expect(slot().textContent).toContain('지금은 달이 보기 좋아.');
    press('관측하러 가기');
    expect(observe).not.toHaveBeenCalledWith(moon.id);
    expect(slot().textContent).not.toContain('달이 보기 좋아');
    expectLineTrueAt(AT_0759);
  });

  test('when the bar is rebuilt while focus is inside it, the new bar takes focus (the same kind of button)', () => {
    make();
    slot().querySelector<HTMLButtonElement>('.fg-skip')!.focus();
    ex.walkTo(0, 2); // 2단계: 막대가 새로 만들어진다
    expect(slot().textContent).toContain(T.step2);
    expect(document.activeElement).toBe(slot().querySelector('.fg-skip'));
  });

  test('"건너뛰기" by keyboard focus: the bar goes away and returnFocus moves focus to a visible control', () => {
    const fallback = document.createElement('button');
    document.body.append(fallback);
    const returnFocus = vi.fn(() => fallback.focus());
    make({ returnFocus });
    const skip = slot().querySelector<HTMLButtonElement>('.fg-skip')!;
    skip.focus();
    skip.click();
    expect(slot().textContent).toBe('');
    expect(returnFocus).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(fallback);
  });

  test('finishing while focus is elsewhere (noteDrew from the eyepiece screen) leaves focus alone', () => {
    const other = document.createElement('button');
    document.body.append(other);
    const returnFocus = vi.fn();
    make({ returnFocus });
    ex.setMode('sky');
    other.focus();
    guide!.noteDrew();
    expect(returnFocus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(other);
  });

  test('finishing while focus is still on the bar\'s last button (noteDrew) returns focus', () => {
    const returnFocus = vi.fn();
    make({ returnFocus });
    ex.setMode('sky');
    slot().querySelector<HTMLButtonElement>('.fg-action')!.focus();
    guide!.noteDrew();
    expect(returnFocus).toHaveBeenCalledTimes(1);
  });
});
