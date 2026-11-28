// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { ObservabilityInfo } from '../astro/observability';
import type { Suggestion } from '../astro/suggest';
import { PLACES } from '../data/places';
import { createConditionStore, type ConditionStore } from '../state/conditions';
import { localToInstant } from '../time/zoned';
import { targetById } from '../targets/targets';
import { DESCRIPTIONS, SUN_WARNING } from '../targets/descriptions.ko';
import { createOverlays, type Overlays } from './overlays';
import { createTargetSheet, NOT_NAKED_EYE, STATE_TEXT, suggestionText, URANUS_NOTICE, type TargetSheet } from './target-sheet';

/** 판정과 제안을 시험이 정할 수 있게 감싼다. 정하지 않으면 진짜 계산으로 넘긴다. */
const mocks = vi.hoisted(() => ({
  obs: null as null | ((id: string) => ObservabilityInfo),
  suggest: null as null | ((id: string) => Suggestion | null),
  clear: null as null | (() => Date | null),
  suggestCalls: [] as string[],
  clearCalls: 0,
}));
vi.mock('../astro/observability', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../astro/observability')>();
  return { ...actual, observability: (t: { id: string }, ...rest: [never, never]) => (mocks.obs ? mocks.obs(t.id) : actual.observability(t as never, ...rest)) };
});
vi.mock('../astro/suggest', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../astro/suggest')>();
  return {
    ...actual,
    suggest: (t: { id: string }, ...rest: unknown[]) => {
      mocks.suggestCalls.push(t.id);
      return mocks.suggest ? mocks.suggest(t.id) : (actual.suggest as (...a: unknown[]) => Suggestion | null)(t, ...rest);
    },
    suggestClearOfSun: (...args: unknown[]) => {
      mocks.clearCalls++;
      return mocks.clear ? mocks.clear() : (actual.suggestClearOfSun as (...a: unknown[]) => Date | null)(...args);
    },
  };
});

const info = (over: Partial<ObservabilityInfo> = {}): ObservabilityInfo => ({
  state: 'good',
  moonlit: false,
  altDeg: 40,
  azDeg: 180,
  sunAltDeg: -40,
  sunSeparationDeg: 120,
  ...over,
});

const T0 = new Date('2026-11-20T12:00:00Z'); // 서울 21:00
let store: ConditionStore;
let overlays: Overlays;
let sheet: TargetSheet;
let observed: string[];
let goTos: Date[];
let maps: number;
let canvasEl: HTMLElement;
let sceneActive: boolean[];
let inputActive: boolean[];
/** the clock that spaces recomputations (ms) and the scheduled retries (run by the test) */
let clock: number;
let timers: Array<{ fn: () => void; ms: number; cancelled: boolean }>;
const runTimers = () => {
  for (const t of timers.splice(0)) if (!t.cancelled) t.fn();
};

beforeEach(() => {
  mocks.obs = null;
  mocks.suggest = () => null;
  mocks.clear = null;
  mocks.suggestCalls.length = 0;
  mocks.clearCalls = 0;
  store = createConditionStore({ place: PLACES[0], instant: T0 });
  sceneActive = [];
  inputActive = [];
  overlays = createOverlays({
    container: document.body,
    setSceneActive: (a) => sceneActive.push(a),
    setInputActive: (a) => inputActive.push(a),
    coveredByScreen: () => [],
    coveredByModal: () => [],
  });
  observed = [];
  goTos = [];
  maps = 0;
  canvasEl = document.createElement('canvas');
  canvasEl.tabIndex = -1;
  document.body.append(canvasEl);
  clock = 0;
  timers = [];
  sheet = createTargetSheet({
    now: () => clock,
    schedule: (fn, ms) => {
      const t = { fn, ms, cancelled: false };
      timers.push(t);
      return () => void (t.cancelled = true);
    },
    container: document.body,
    returnFocus: () => canvasEl,
    store,
    overlays,
    onObserve: (id) => observed.push(id),
    onGoTo: (d) => goTos.push(d),
    onOpenMap: () => void maps++,
  });
});
afterEach(() => {
  sheet.destroy();
  overlays.destroy();
  document.body.replaceChildren();
});

const root = () => document.querySelector<HTMLElement>('.target-sheet')!;
const shown = (el: Element) => el.closest('[hidden]') === null;
const btn = (text: string) => [...root().querySelectorAll('button')].find((b) => b.textContent === text);
const visibleBtn = (text: string) => {
  const b = btn(text);
  return b && shown(b) ? b : undefined;
};
const visibleText = () =>
  [...root().querySelectorAll('h2, p')]
    .filter(shown)
    .map((e) => e.textContent)
    .join('\n');
const click = (el: Element | undefined) => el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

describe('suggestionText', () => {
  const at = new Date(0);
  test('wording per case', () => {
    expect(suggestionText({ kind: 'goTo', instant: at, quality: 'good', withinDay: true }, 'below')).toEqual({ text: '', button: '보기 좋은 시간으로 이동' });
    expect(suggestionText({ kind: 'goTo', instant: at, quality: 'ok', withinDay: true }, 'tooBright')).toEqual({ text: '', button: '볼 수 있는 시간으로 이동' });
    expect(suggestionText({ kind: 'goTo', instant: at, quality: 'good', withinDay: false }, 'below')).toEqual({ text: '오늘은 보기 어려워.', button: '볼 수 있는 날로 이동' });
    expect(suggestionText({ kind: 'goTo', instant: at, quality: 'good', withinDay: false }, 'tooBright')).toEqual({ text: '오늘은 보기 어려워.', button: '볼 수 있는 날로 이동' });
    expect(suggestionText({ kind: 'neverRises' }, 'below')).toEqual({ text: '여기서는 볼 수 없어. 다른 도시로 가 볼까?', button: null });
    expect(suggestionText({ kind: 'noNight' }, 'below')).toEqual({ text: '이 계절에는 밤이 오지 않아.', button: null });
    expect(suggestionText({ kind: 'none' }, 'below')).toEqual({ text: '가까운 날에는 보기 어려워.', button: null });
  });

  test('ok (visible now): a better moment on another day is worded as "more visible", never "hard to see today"', () => {
    expect(suggestionText({ kind: 'goTo', instant: at, quality: 'good', withinDay: false }, 'ok')).toEqual({ text: '다른 날에는 더 잘 보여.', button: '더 잘 보이는 날로 이동' });
    expect(suggestionText({ kind: 'goTo', instant: at, quality: 'good', withinDay: true }, 'ok')).toEqual({ text: '', button: '보기 좋은 시간으로 이동' });
    expect(suggestionText({ kind: 'goTo', instant: at, quality: 'ok', withinDay: true }, 'ok')).toEqual({ text: '', button: null });
    expect(suggestionText({ kind: 'goTo', instant: at, quality: 'ok', withinDay: false }, 'ok')).toEqual({ text: '', button: null });
  });

  test('sweep: state sentence and suggestion sentence never say both "지금 볼 수 있어." and "보기 어려워"', () => {
    const suggestions: Suggestion[] = [
      ...([true, false] as const).flatMap((withinDay) => (['good', 'ok'] as const).map((quality) => ({ kind: 'goTo', instant: at, quality, withinDay }) as Suggestion)),
      { kind: 'neverRises' },
      { kind: 'noNight' },
      { kind: 'none' },
    ];
    for (const state of ['below', 'tooBright', 'ok', 'good'] as const) {
      for (const s of suggestions) {
        const pair = `${STATE_TEXT[state]}\n${suggestionText(s, state).text}`;
        const both = pair.includes('지금 볼 수 있어.') && pair.includes('보기 어려워');
        expect(both, `${state} ${JSON.stringify(s)}`).toBe(false);
      }
    }
  });
});

describe('one target', () => {
  test('Saturn shows name, description, state sentence and 관측', () => {
    mocks.obs = () => info({ state: 'good' });
    sheet.show(['saturn']);
    expect(sheet.isOpen()).toBe(true);
    expect(shown(root())).toBe(true);
    const text = visibleText();
    expect(text).toContain('토성');
    expect(text).toContain(DESCRIPTIONS.saturn);
    expect(text).toContain(STATE_TEXT.good);
    click(visibleBtn('관측'));
    expect(observed).toEqual(['saturn']);
  });

  test('below: no 관측, the suggestion text and button are shown and the button goes to that instant', () => {
    const at = new Date('2026-11-20T14:00:00Z'); // the same night (2 h later)
    mocks.obs = () => info({ state: 'below', altDeg: -20 });
    mocks.suggest = () => ({ kind: 'goTo', instant: at, quality: 'good', withinDay: true });
    sheet.show(['saturn']);
    expect(visibleBtn('관측')).toBeUndefined();
    expect(visibleText()).toContain(STATE_TEXT.below);
    click(visibleBtn('보기 좋은 시간으로 이동'));
    expect(goTos).toEqual([at]);

    const later = new Date('2026-11-22T14:00:00Z'); // two days later
    mocks.suggest = () => ({ kind: 'goTo', instant: later, quality: 'good', withinDay: false });
    sheet.show(['saturn']);
    expect(visibleText()).toContain('오늘은 보기 어려워.');
    expect(visibleBtn('볼 수 있는 날로 이동')).toBeDefined();
  });

  test('ok + a better day elsewhere: the sheet says "지금 볼 수 있어." and "다른 날에는 더 잘 보여." and never "오늘은 보기 어려워."', () => {
    const at = new Date('2026-11-25T14:00:00Z');
    mocks.obs = () => info({ state: 'ok' });
    mocks.suggest = () => ({ kind: 'goTo', instant: at, quality: 'good', withinDay: false });
    sheet.show(['saturn']);
    expect(visibleText()).toContain('지금 볼 수 있어.');
    expect(visibleText()).toContain('다른 날에는 더 잘 보여.');
    expect(visibleText()).not.toContain('오늘은 보기 어려워.');
    expect(visibleBtn('볼 수 있는 날로 이동')).toBeUndefined();
    click(visibleBtn('더 잘 보이는 날로 이동'));
    expect(goTos).toEqual([at]);
  });

  test('ok + a suggestion that is not better (quality ok): no suggestion text and no go button', () => {
    mocks.obs = () => info({ state: 'ok' });
    mocks.suggest = () => ({ kind: 'goTo', instant: new Date('2026-11-21T12:00:00Z'), quality: 'ok', withinDay: true });
    sheet.show(['saturn']);
    expect(visibleText()).toContain('지금 볼 수 있어.');
    expect(visibleBtn('볼 수 있는 시간으로 이동')).toBeUndefined();
    expect(visibleBtn('보기 좋은 시간으로 이동')).toBeUndefined();
  });

  test.each([
    ['neverRises', '여기서는 볼 수 없어. 다른 도시로 가 볼까?'],
    ['noNight', '이 계절에는 밤이 오지 않아.'],
  ] as const)('%s offers 다른 도시 살펴보기, which opens the map', (kind, text) => {
    mocks.obs = () => info({ state: 'below' });
    mocks.suggest = () => ({ kind });
    sheet.show(['m13']);
    expect(visibleText()).toContain(text);
    click(visibleBtn('다른 도시 살펴보기'));
    expect(maps).toBe(1);
  });

  test('none has no city button', () => {
    mocks.obs = () => info({ state: 'below' });
    mocks.suggest = () => ({ kind: 'none' });
    sheet.show(['m13']);
    expect(visibleText()).toContain('가까운 날에는 보기 어려워.');
    expect(visibleBtn('다른 도시 살펴보기')).toBeUndefined();
  });

  test('tooBright shows 관측, the state sentence and the move button together', () => {
    const at = new Date('2026-11-21T09:00:00Z');
    mocks.obs = () => info({ state: 'tooBright', sunAltDeg: 30, sunSeparationDeg: 100 });
    mocks.suggest = () => ({ kind: 'goTo', instant: at, quality: 'ok', withinDay: true });
    sheet.show(['pleiades']);
    expect(visibleBtn('관측')).toBeDefined();
    expect(visibleText()).toContain(STATE_TEXT.tooBright);
    click(visibleBtn('볼 수 있는 시간으로 이동'));
    expect(goTos).toEqual([at]);
  });

  test('good has no move button and does not call suggest', () => {
    mocks.obs = () => info({ state: 'good' });
    sheet.show(['pleiades']);
    expect(mocks.suggestCalls).toEqual([]);
    expect(visibleBtn('보기 좋은 시간으로 이동')).toBeUndefined();
  });
});

describe('near the sun (R22)', () => {
  test('sun up and Mercury 10 degrees away: no 관측, the warning is shown, the clear-of-sun button goes to the instant', () => {
    const at = new Date('2026-11-21T10:00:00Z');
    mocks.obs = () => info({ state: 'tooBright', sunAltDeg: 10, sunSeparationDeg: 10 });
    mocks.clear = () => at;
    sheet.show(['mercury']);
    expect(visibleBtn('관측')).toBeUndefined();
    expect(visibleText()).toContain(SUN_WARNING);
    expect(mocks.suggestCalls).toEqual([]);
    click(visibleBtn('해에서 멀어진 때로 이동'));
    expect(goTos).toEqual([at]);
  });

  test('when no instant is found there is no button', () => {
    mocks.obs = () => info({ state: 'tooBright', sunAltDeg: 10, sunSeparationDeg: 10 });
    mocks.clear = () => null;
    sheet.show(['mercury']);
    expect(visibleText()).toContain(SUN_WARNING);
    expect(visibleBtn('해에서 멀어진 때로 이동')).toBeUndefined();
  });

  test('the shown field of the current equipment sets the limit (max(15, field/2 + 5))', () => {
    // 맨눈 60° 시야: 한계 35°. 쌍안경 7x50(약 7°)은 15°.
    mocks.obs = () => info({ state: 'ok', sunAltDeg: 10, sunSeparationDeg: 25 });
    mocks.clear = () => null;
    sheet.show(['venus']);
    expect(shown(root().querySelector('.ts-warn')!)).toBe(true);
    expect(visibleBtn('관측')).toBeUndefined();
    store.setEquipment({ kind: 'binocular', binocularId: 'cometron-7x50' });
    expect(shown(root().querySelector('.ts-warn')!)).toBe(false);
    expect(visibleBtn('관측')).toBeDefined();
  });
});

describe('not for the naked eye (design 8)', () => {
  beforeEach(() => {
    mocks.obs = () => info({ state: 'good' });
  });
  test.each(['neptune', 'ring-nebula', 'm81', 'm13'])('%s gets the notice before the description', (id) => {
    sheet.show([id]);
    const text = visibleText();
    expect(text).toContain(NOT_NAKED_EYE);
    expect(text.indexOf(NOT_NAKED_EYE)).toBeLessThan(text.indexOf(DESCRIPTIONS[id]));
  });
  test('Uranus is within the limit but gets its own sentence', () => {
    sheet.show(['uranus']);
    expect(visibleText()).toContain(URANUS_NOTICE);
    expect(visibleText()).not.toContain(NOT_NAKED_EYE);
  });
  test.each(['andromeda', 'orion-nebula', 'omega-centauri', 'pleiades', 'saturn'])('%s has no notice', (id) => {
    sheet.show([id]);
    expect(visibleText()).not.toContain('맨눈으로는');
  });
  test('a target whose magnitude is null (Hyades) gets no notice', () => {
    expect(targetById('hyades')!.mag).toBeNull();
    sheet.show(['hyades']);
    expect(visibleText()).toContain('히아데스');
    expect(visibleText()).not.toContain('맨눈으로는');
  });
});

describe('the sun (design 6)', () => {
  test('only the warning is shown, there is no 관측 and no astro call', () => {
    mocks.obs = () => {
      throw new Error('the sun must not be observed');
    };
    sheet.show(['sun']);
    expect(visibleText()).toContain(SUN_WARNING);
    expect(visibleBtn('관측')).toBeUndefined();
    expect(mocks.suggestCalls).toEqual([]);
    store.setInstant(new Date(T0.getTime() + 60_000)); // 순간이 바뀌어도 해는 계산하지 않는다
    expect(visibleText()).toContain(SUN_WARNING);
  });
});

describe('candidates', () => {
  test('two or more show a list of name buttons and choosing one shows that target', () => {
    mocks.obs = () => info({ state: 'ok' });
    sheet.show(['mizar', 'saturn']);
    const names = [...root().querySelectorAll('.ts-pick')].filter(shown).map((b) => b.textContent);
    expect(names).toEqual(['미자르와 알코르', '토성']);
    expect(visibleBtn('관측')).toBeUndefined();
    click(visibleBtn('토성'));
    expect(visibleText()).toContain(DESCRIPTIONS.saturn);
    expect(visibleBtn('관측')).toBeDefined();
    expect([...root().querySelectorAll('.ts-pick')].some(shown)).toBe(false);
  });
});

describe('sun safety before any choice (whole-phase review fix 2)', () => {
  test.each([[['sun', 'moon']], [['moon', 'sun']], [['mizar', 'sun', 'saturn']]])('when the Sun is among the candidates %j only its warning is shown, never a list that hides it', (ids) => {
    mocks.obs = () => {
      throw new Error('the sun must not be observed');
    };
    sheet.show(ids);
    expect(visibleText()).toContain(SUN_WARNING);
    expect([...root().querySelectorAll('.ts-pick')].some(shown)).toBe(false);
    expect(visibleBtn('관측')).toBeUndefined();
    expect(root().getAttribute('aria-label')).toBe('해');
    expect(document.activeElement).toBe(root().querySelector('.ts-name'));
  });

  test('too close to the Sun: the state sentence, the naked-eye notice and the ordinary suggestion are hidden; the warning and the clear-of-sun button are shown; no 관측', () => {
    const at = new Date('2026-11-21T10:00:00Z');
    mocks.obs = () => info({ state: 'good', sunAltDeg: -0.5, sunSeparationDeg: 8 }); // 해가 막 진 때의 밝은 대상
    mocks.clear = () => at;
    sheet.show(['neptune']);
    const text = visibleText();
    expect(text).toContain(SUN_WARNING);
    for (const s of Object.values(STATE_TEXT)) expect(text).not.toContain(s);
    expect(text).not.toContain(NOT_NAKED_EYE);
    expect(visibleBtn('관측')).toBeUndefined();
    expect(mocks.suggestCalls).toEqual([]);
    click(visibleBtn('해에서 멀어진 때로 이동'));
    expect(goTos).toEqual([at]);
  });

  test('the decision follows the equipment while the sheet is open (eye 35°, 7x50 15°)', () => {
    mocks.obs = () => info({ state: 'good', sunAltDeg: -0.5, sunSeparationDeg: 25 });
    mocks.clear = () => null;
    sheet.show(['venus']);
    expect(visibleText()).toContain(SUN_WARNING);
    expect(visibleText()).not.toContain(STATE_TEXT.good);
    store.setEquipment({ kind: 'binocular', binocularId: 'cometron-7x50' });
    expect(visibleText()).not.toContain(SUN_WARNING);
    expect(visibleText()).toContain(STATE_TEXT.good);
    expect(visibleBtn('관측')).toBeDefined();
  });

  test('Seoul 2026-12-20 12:00 KST, Mercury 7.09° from the Sun (real astronomy): warning only, no state sentence, no 관측', () => {
    mocks.obs = null;
    mocks.suggest = null;
    mocks.clear = null;
    store.setPlace(PLACES.find((p) => p.id === 'seoul')!);
    store.setInstant(new Date('2026-12-20T03:00:00Z'));
    sheet.show(['mercury']);
    const text = visibleText();
    expect(text).toContain(SUN_WARNING);
    expect(text).not.toContain(STATE_TEXT.tooBright);
    expect(visibleBtn('관측')).toBeUndefined();
    const go = visibleBtn('해에서 멀어진 때로 이동');
    if (go) {
      click(go);
      expect(goTos[0].getTime()).toBeGreaterThan(store.get().instant.getTime());
    }
  });
});

describe('following the instant (Review Focus 2)', () => {
  test('state sentence changes and the 관측 button stays the same node; suggest is not called per tick', () => {
    let state: ObservabilityInfo['state'] = 'ok';
    mocks.obs = () => info({ state });
    const future = new Date(T0.getTime() + 5 * 3_600_000);
    mocks.suggest = () => ({ kind: 'goTo', instant: future, quality: 'good', withinDay: true });
    sheet.show(['saturn']);
    const observe = btn('관측');
    expect(visibleText()).toContain(STATE_TEXT.ok);
    expect(mocks.suggestCalls).toHaveLength(1);

    store.setInstant(new Date(T0.getTime() + 60_000));
    store.setInstant(new Date(T0.getTime() + 120_000));
    expect(mocks.suggestCalls).toHaveLength(1);
    expect(btn('관측')).toBe(observe);

    state = 'good';
    store.setInstant(new Date(T0.getTime() + 180_000));
    expect(visibleText()).toContain(STATE_TEXT.good);
    expect(btn('관측')).toBe(observe);
    expect(visibleBtn('보기 좋은 시간으로 이동')).toBeUndefined(); // good 이면 제안이 없다
  });

  test('suggest is computed again when the state changes, when the remembered instant is past, and when the place changes', () => {
    let state: ObservabilityInfo['state'] = 'below';
    mocks.obs = () => info({ state });
    const at = new Date(T0.getTime() + 3_600_000);
    mocks.suggest = () => ({ kind: 'goTo', instant: at, quality: 'good', withinDay: true });
    sheet.show(['saturn']);
    expect(mocks.suggestCalls).toHaveLength(1);
    state = 'ok';
    clock += 1000; // a state change alone recomputes at most once a second (playback)
    store.setInstant(new Date(T0.getTime() + 60_000));
    expect(mocks.suggestCalls).toHaveLength(2); // 상태가 바뀜
    store.setInstant(new Date(T0.getTime() + 120_000));
    expect(mocks.suggestCalls).toHaveLength(2);
    clock += 1000;
    store.setInstant(new Date(at.getTime() + 60_000)); // 기억한 순간이 과거가 됨
    expect(mocks.suggestCalls).toHaveLength(3);
    store.setPlace(PLACES[1]);
    expect(mocks.suggestCalls).toHaveLength(4);
  });

  test('a never-rising target switched to another below target changes the suggestion although both states are below', () => {
    mocks.obs = () => info({ state: 'below', altDeg: -30 });
    mocks.suggest = null; // 47 Tucanae from Seoul: the real suggestion is neverRises
    sheet.show(['47-tucanae']);
    expect(visibleText()).toContain('여기서는 볼 수 없어. 다른 도시로 가 볼까?');
    expect(visibleBtn('다른 도시 살펴보기')).toBeDefined();
    expect(visibleBtn('보기 좋은 시간으로 이동')).toBeUndefined();
    const at = new Date(T0.getTime() + 3_600_000);
    mocks.suggest = () => ({ kind: 'goTo', instant: at, quality: 'good', withinDay: true });
    sheet.show(['saturn']);
    expect(visibleText()).not.toContain('여기서는 볼 수 없어');
    expect(visibleBtn('다른 도시 살펴보기')).toBeUndefined();
    click(visibleBtn('보기 좋은 시간으로 이동'));
    expect(goTos).toEqual([at]);
    expect(mocks.suggestCalls).toEqual(['47-tucanae', 'saturn']);
  });

  test('showing the same target again recomputes (the sheet was opened again)', () => {
    mocks.obs = () => info({ state: 'below' });
    sheet.show(['saturn']);
    sheet.hide();
    sheet.show(['saturn']);
    expect(mocks.suggestCalls).toHaveLength(2);
  });
});

describe('overlay coordinator', () => {
  beforeEach(() => {
    mocks.obs = () => info();
  });
  test('registered as a sheet: opening pauses walking input, closing resumes it', () => {
    expect(overlays.isOpen('target-sheet')).toBe(false);
    sheet.show(['saturn']);
    expect(overlays.isOpen('target-sheet')).toBe(true);
    expect(overlays.inputPaused()).toBe(true);
    expect(inputActive.at(-1)).toBe(false);
    expect(sceneActive).toEqual([]); // 3D 그리기는 계속된다
    click(btn('닫기'));
    expect(sheet.isOpen()).toBe(false);
    expect(overlays.isOpen('target-sheet')).toBe(false);
    expect(inputActive.at(-1)).toBe(true);
    expect(shown(root())).toBe(false);
  });
  test('Escape closes it', () => {
    sheet.show(['saturn']);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(sheet.isOpen()).toBe(false);
    expect(shown(root())).toBe(false);
  });
  test('closed by the coordinator when a screen opens over it (parent)', () => {
    sheet.show(['saturn']);
    overlays.register('map', 'screen', () => {}).opened();
    expect(sheet.isOpen()).toBe(false);
    expect(shown(root())).toBe(false);
  });
  test('a list of candidates also registers; showing nothing known closes', () => {
    sheet.show(['saturn', 'm13']);
    expect(overlays.isOpen('target-sheet')).toBe(true);
    sheet.show(['nonexistent']);
    expect(sheet.isOpen()).toBe(false);
  });
  test('layout: close and observe buttons are outside the scrolling region; every button is a ctl-btn', () => {
    sheet.show(['saturn']);
    const scroll = root().querySelector('.ts-scroll')!;
    expect(scroll.contains(btn('관측')!)).toBe(false);
    expect(scroll.contains(btn('닫기')!)).toBe(false);
    for (const b of root().querySelectorAll('button')) expect(b.classList.contains('ctl-btn')).toBe(true);
    expect(root().classList.contains('ctl-panel')).toBe(true);
  });
});

describe('accessibility and focus', () => {
  beforeEach(() => {
    mocks.obs = () => info();
  });
  test('it is a non-modal dialog named by the target; opening moves focus to the heading', () => {
    sheet.show(['saturn']);
    expect(root().getAttribute('role')).toBe('dialog');
    expect(root().getAttribute('aria-label')).toBe('토성');
    expect(root().hasAttribute('aria-modal')).toBe(false);
    const h = root().querySelector<HTMLElement>('.ts-name')!;
    expect(h.getAttribute('tabindex')).toBe('-1');
    expect(document.activeElement).toBe(h);
    sheet.show(['sun']);
    expect(root().getAttribute('aria-label')).toBe('해');
  });
  test('a list focuses its first button; picking one focuses the new heading and renames the dialog', () => {
    sheet.show(['mizar', 'saturn']);
    expect(document.activeElement).toBe(root().querySelector('.ts-pick'));
    click(visibleBtn('토성'));
    expect(document.activeElement).toBe(root().querySelector('.ts-name'));
    expect(root().getAttribute('aria-label')).toBe('토성');
  });
  test('closing with 닫기 or Escape returns focus to the canvas', () => {
    sheet.show(['saturn']);
    click(btn('닫기'));
    expect(document.activeElement).toBe(canvasEl);
    sheet.show(['saturn']);
    expect(document.activeElement).not.toBe(canvasEl);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(canvasEl);
  });
  test('hide() after 관측 returns focus to the canvas', () => {
    sheet.show(['saturn']);
    sheet.hide();
    expect(document.activeElement).toBe(canvasEl);
  });
  test('a close by the parent does not move focus', () => {
    sheet.show(['saturn']);
    const other = document.createElement('button');
    document.body.append(other);
    other.focus();
    overlays.register('map', 'screen', () => {}).opened();
    expect(sheet.isOpen()).toBe(false);
    expect(document.activeElement).toBe(other);
  });
});

describe('the remembered suggestion does not go stale (whole-phase review fix 1)', () => {
  const tromso = PLACES.find((p) => p.id === 'tromso')!;
  const seoul = PLACES.find((p) => p.id === 'seoul')!;
  const local = (p: typeof seoul, y: number, mo: number, d: number, h: number, mi = 0) => localToInstant(p.timeZone, { year: y, month: mo, day: d, hour: h, minute: mi });
  const jump = (when: Date) => {
    clock += 2000;
    store.setInstant(when);
  };

  test('Tromsø, Albireo, naked eye: opened on 21 Dec, set back to 21 Jun → "오늘은 보기 어려워." and a button to 1 Sep', () => {
    mocks.suggest = null;
    store.setPlace(tromso);
    store.setInstant(local(tromso, 2026, 12, 21, 12));
    sheet.show(['albireo']);
    expect(visibleBtn('보기 좋은 시간으로 이동')).toBeDefined();
    const june = local(tromso, 2026, 6, 21, 12);
    jump(june);
    expect(visibleText()).toContain('오늘은 보기 어려워.');
    expect(visibleBtn('보기 좋은 시간으로 이동')).toBeUndefined();
    click(visibleBtn('볼 수 있는 날로 이동'));
    expect(goTos.at(-1)!.toISOString().slice(0, 16)).toBe('2026-09-01T22:03');
  });

  test('Seoul, Albireo: opened at 2100-12-31 23:59, set to 2026-11-21 23:59 → "가까운 날에는 보기 어려워." goes and the button goes to 22 Nov 18:18', () => {
    mocks.suggest = null;
    store.setPlace(seoul);
    store.setInstant(local(seoul, 2100, 12, 31, 23, 59));
    sheet.show(['albireo']);
    expect(visibleText()).toContain('가까운 날에는 보기 어려워.');
    jump(local(seoul, 2026, 11, 21, 23, 59));
    expect(visibleText()).not.toContain('가까운 날에는 보기 어려워.');
    click(visibleBtn('보기 좋은 시간으로 이동'));
    expect(goTos.at(-1)).toEqual(local(seoul, 2026, 11, 22, 18, 18));
  });

  test('a backward jump inside the one-second window hides the button until the retry, which shows the right one', () => {
    mocks.obs = () => info({ state: 'below' });
    let dest = new Date(T0.getTime() + 3 * 3_600_000);
    mocks.suggest = () => ({ kind: 'goTo', instant: dest, quality: 'good', withinDay: true });
    sheet.show(['saturn']);
    expect(visibleBtn('보기 좋은 시간으로 이동')).toBeDefined();
    clock += 100;
    store.setInstant(new Date(T0.getTime() - 86_400_000));
    expect(root().querySelector<HTMLElement>('.ts-goto')!.hidden).toBe(true);
    dest = new Date(T0.getTime() - 86_400_000 + 3 * 3_600_000);
    clock += 1000;
    runTimers();
    click(visibleBtn('보기 좋은 시간으로 이동'));
    expect(goTos).toEqual([dest]);
  });

  test('100 playback ticks with the state unchanged compute the suggestion at most twice', () => {
    mocks.obs = () => info({ state: 'below' });
    mocks.suggest = () => ({ kind: 'none' });
    sheet.show(['m13']);
    for (let i = 1; i <= 100; i++) {
      clock += 16;
      store.setInstant(new Date(T0.getTime() + i * (4 * 86_400_000) / 60)); // 한 해 넘겨 보기: 1초에 4일
    }
    expect(mocks.suggestCalls.length).toBeLessThanOrEqual(2);
  });

  test('property: after 200 random jumps for 3 targets the shown button never moves the instant backwards', () => {
    const MIN = 60_000;
    const stateAt = (id: string, ms: number): ObservabilityInfo['state'] => {
      const p = id === 'saturn' ? 1440 : id === 'albireo' ? 1436 : 5 * 1440;
      const x = ((((Math.floor(ms / MIN) + id.length * 97) % p) + p) % p) / p;
      return x < 0.45 ? 'below' : x < 0.6 ? 'tooBright' : x < 0.8 ? 'good' : 'ok';
    };
    const RANK = { below: 0, tooBright: 1, ok: 2, good: 3 } as const;
    mocks.obs = (id) => info({ state: stateAt(id, store.get().instant.getTime()) });
    mocks.suggest = (id) => {
      const from = Math.ceil(store.get().instant.getTime() / MIN) * MIN;
      for (let ms = from; ms < from + 10 * 1440 * MIN; ms += MIN) {
        if (stateAt(id, ms) === 'good') return { kind: 'goTo', instant: new Date(ms), quality: 'good', withinDay: ms - from <= 1440 * MIN };
      }
      return { kind: 'none' };
    };
    let seed = 3;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    let pressed = 0;
    for (const id of ['saturn', 'albireo', 'm81']) {
      sheet.show([id]);
      for (let k = 0; k < 200; k++) {
        clock += 1500;
        store.setInstant(new Date(store.get().instant.getTime() + Math.round((rand() - 0.5) * 40 * 86_400_000)));
        const go = [...root().querySelectorAll<HTMLElement>('.ts-goto')].find(shown);
        if (!go) continue;
        const before = store.get().instant.getTime();
        goTos.length = 0;
        click(go);
        pressed++;
        expect(goTos[0].getTime()).toBeGreaterThan(before);
        expect(RANK[stateAt(id, goTos[0].getTime())]).toBeGreaterThanOrEqual(RANK[stateAt(id, before)]);
      }
    }
    expect(pressed).toBeGreaterThan(100);
  });
});

describe('Sun-proximity flips go through the throttle (re-review N2)', () => {
  test('600 ticks with the Sun decision flipping every 5 ticks compute at most ceil(wall seconds) + 2 times', () => {
    let tick = 0;
    mocks.obs = () => (Math.floor(tick / 5) % 2 === 0 ? info({ state: 'ok', sunAltDeg: 0.5, sunSeparationDeg: 5 }) : info({ state: 'tooBright', sunAltDeg: -0.5, sunSeparationDeg: 50 }));
    mocks.suggest = () => ({ kind: 'none' });
    mocks.clear = () => null;
    sheet.show(['venus']);
    const start = clock;
    for (tick = 1; tick <= 600; tick++) {
      clock += 16;
      store.setInstant(new Date(T0.getTime() + tick * 20_000));
    }
    expect(mocks.suggestCalls.length + mocks.clearCalls).toBeLessThanOrEqual(Math.ceil((clock - start) / 1000) + 2);
  });
});

describe('the "실제 사진 보기" button (real photos)', () => {
  let photoSheet: TargetSheet;
  let asked: string[];
  let backs: Array<() => void>;
  const make = (onRealPhoto?: (id: string, back: () => void) => void) => {
    // 같은 이름으로 두 번 등록할 수 없으므로 조율자도 새로 만든다
    sheet.destroy();
    overlays.destroy();
    overlays = createOverlays({ container: document.body, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
    photoSheet = createTargetSheet({
      container: document.body,
      returnFocus: () => canvasEl,
      store,
      overlays,
      onObserve: (id) => observed.push(id),
      onGoTo: (d) => goTos.push(d),
      onOpenMap: () => void maps++,
      onSkyCompare: () => {},
      ...(onRealPhoto ? { onRealPhoto } : {}),
    });
    sheet = photoSheet;
  };
  const photoBtn = () => btn('실제 사진 보기');
  beforeEach(() => {
    mocks.obs = () => info();
    asked = [];
    backs = [];
  });

  test('without onRealPhoto there is no such button', () => {
    make();
    sheet.show(['m13']);
    expect(photoBtn()).toBeUndefined();
  });
  test('shown only for a target that has a photo; not for the sun or a list of candidates', () => {
    make((id, back) => {
      asked.push(id);
      backs.push(back);
    });
    sheet.show(['m13']);
    expect(visibleBtn('실제 사진 보기')).toBeDefined();
    sheet.show(['saturn']);
    expect(visibleBtn('실제 사진 보기')).toBeUndefined();
    sheet.show(['almach']);
    expect(visibleBtn('실제 사진 보기')).toBeUndefined();
    sheet.show(['sun']);
    expect(visibleBtn('실제 사진 보기')).toBeUndefined();
    sheet.show(['m13', 'saturn']);
    expect(visibleBtn('실제 사진 보기')).toBeUndefined();
    click(visibleBtn('M13'));
    expect(visibleBtn('실제 사진 보기')).toBeDefined();
  });
  test('shown even when the target is below the horizon (a photo does not depend on the sky)', () => {
    make(() => {});
    mocks.obs = () => info({ state: 'below', altDeg: -10 });
    sheet.show(['orion-nebula']);
    expect(visibleBtn('관측')).toBeUndefined();
    expect(visibleBtn('실제 사진 보기')).toBeDefined();
  });
  test('a ctl-btn in the action row (outside the scroll), before 닫기', () => {
    make(() => {});
    sheet.show(['m13']);
    const b = photoBtn()!;
    expect(b.classList.contains('ctl-btn')).toBe(true);
    expect(b.parentElement!.classList.contains('ts-actions')).toBe(true);
    const texts = [...root().querySelectorAll('.ts-actions button')].map((x) => x.textContent);
    expect(texts).toEqual(['관측', '이것으로 하늘 비교', '실제 사진 보기', '닫기']);
  });
  test('pressing it asks for the photo of that target', () => {
    make((id, back) => {
      asked.push(id);
      backs.push(back);
    });
    sheet.show(['pleiades']);
    click(photoBtn());
    expect(asked).toEqual(['pleiades']);
  });
  test('the returned function shows the sheet of that target again and puts the focus on the button', () => {
    make((id, back) => {
      asked.push(id);
      backs.push(back);
    });
    sheet.show(['pleiades']);
    click(photoBtn());
    // 사진 대화 상자(modal)가 열리면 조율자가 시트를 닫는다
    overlays.register('fake-photo', 'modal', () => {}).opened();
    expect(sheet.isOpen()).toBe(false);
    overlays.closeTop();
    backs[0]();
    expect(sheet.isOpen()).toBe(true);
    expect(root().getAttribute('aria-label')).toBe('플레이아데스');
    expect(document.activeElement).toBe(photoBtn());
  });
});
