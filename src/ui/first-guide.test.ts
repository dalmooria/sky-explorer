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
let toast: { show: ReturnType<typeof vi.fn<Toast['show']>>; destroy: ReturnType<typeof vi.fn<Toast['destroy']>> };
let frames: FrameRequestCallback[];
let guide: FirstGuide | null;
let observe: ReturnType<typeof vi.fn<(id: string) => void>>;
let goTo: ReturnType<typeof vi.fn<(d: Date) => void>>;
let openMap: ReturnType<typeof vi.fn<() => void>>;

const flush = () => {
  const f = frames.splice(0);
  for (const cb of f) cb(0);
};
const slot = () => bar.slot('guide');
const buttons = () => [...slot().querySelectorAll('button')].map((b) => b.textContent);
const press = (label: string) => [...slot().querySelectorAll('button')].find((b) => b.textContent === label)!.click();

function make(opts: { touch?: boolean; storage?: Parameters<typeof createFirstGuide>[0]['storage']; instant?: Date } = {}) {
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
    cancelFrame: () => {},
  });
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  overlays = createOverlays({ container: document.body, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
  bar = createActivityBar({ host, overlays });
  ex = fakeExplorer();
  storage = memStorage();
  toast = { show: vi.fn<Toast['show']>(), destroy: vi.fn<Toast['destroy']>() };
  frames = [];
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
    expect(slot().textContent).not.toContain('보기 좋아');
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
    flush();
    expect(suggestSpy).toHaveBeenCalledTimes(1);
    expect(buttons()).toEqual(['보이는 때로 이동', '건너뛰기']);
    store.setInstant(NIGHT);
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
      expect(toast.show.mock.calls[0][0]).toBe(LOCATION_ONLY);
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
