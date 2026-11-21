// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { sortByObservability, type Observability, type ObservabilityInfo } from '../astro/observability';
import type { Suggestion } from '../astro/suggest';
import { PLACES } from '../data/places';
import { createConditionStore, type ConditionStore } from '../state/conditions';
import { localToInstant } from '../time/zoned';
import { TARGETS } from '../targets/targets';
import { createOverlays, type Overlays } from './overlays';
import { createTargetList, type TargetList } from './target-list';
import { SUN_CLOSE_ROW_TEXT } from './sun-rule';
import { STATE_TEXT } from './target-sheet';

/** 판정과 제안을 시험이 정할 수 있게 감싼다. 정하지 않으면 진짜 계산으로 넘긴다. */
const mocks = vi.hoisted(() => ({
  obs: null as null | ((id: string) => ObservabilityInfo),
  suggest: null as null | ((id: string) => Suggestion | null),
  suggestCalls: [] as string[],
  obsCalls: 0,
  tables: 0,
}));
vi.mock('../astro/observability', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../astro/observability')>();
  return {
    ...actual,
    observability: (t: { id: string }, ...rest: [never, never]) => {
      mocks.obsCalls++;
      return mocks.obs ? mocks.obs(t.id) : actual.observability(t as never, ...rest);
    },
  };
});
vi.mock('../astro/suggest', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../astro/suggest')>();
  return {
    ...actual,
    createSkyTable: (...a: unknown[]) => {
      mocks.tables++;
      return (actual.createSkyTable as (...x: unknown[]) => unknown)(...a);
    },
    suggest: (t: { id: string }, ...rest: unknown[]) => {
      mocks.suggestCalls.push(t.id);
      return mocks.suggest ? mocks.suggest(t.id) : (actual.suggest as (...a: unknown[]) => Suggestion | null)(t, ...rest);
    },
  };
});

const info = (state: Observability, altDeg: number): ObservabilityInfo => ({ state, moonlit: false, altDeg, azDeg: 180, sunAltDeg: -40, sunSeparationDeg: 120 });
/** id 마다 정해 준 상태. 없으면 below. */
let plan: Record<string, ObservabilityInfo>;
const planned = (id: string) => plan[id] ?? info('below', -10);

const T0 = new Date('2026-11-20T12:00:00Z');
let store: ConditionStore;
let overlays: Overlays;
let list: TargetList;
let picked: string[];
let atPick: Array<string | null>;
let goTos: Date[];
let opens: Array<[boolean, string | undefined]>;
let sceneActive: boolean[];
let clock: number;
/** 뒤따르는 순서 바꿈 예약: 시험이 직접 돌린다. */
let timers: Array<{ fn: () => void; ms: number; cancelled: boolean; fired: boolean }>;
const pending = () => timers.filter((t) => !t.cancelled && !t.fired);
const fire = () => {
  for (const t of pending()) {
    t.fired = true;
    t.fn();
  }
};

function build(): void {
  store = createConditionStore({ place: PLACES[0], instant: T0 });
  sceneActive = [];
  overlays = createOverlays({ container: document.body, setSceneActive: (a) => sceneActive.push(a), setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
  picked = [];
  atPick = [];
  goTos = [];
  opens = [];
  list = createTargetList({
    container: document.body,
    store,
    overlays,
    onPick: (id) => {
      picked.push(id);
      atPick.push(store.get().targetId);
    },
    onGoTo: (d) => goTos.push(d),
    onOpenChange: (open, reason) => opens.push([open, reason]),
    now: () => clock,
    schedule: (fn, ms) => {
      const t = { fn, ms, cancelled: false, fired: false };
      timers.push(t);
      return () => void (t.cancelled = true);
    },
  });
}
beforeEach(() => {
  mocks.obs = planned;
  mocks.suggest = () => null;
  mocks.suggestCalls.length = 0;
  mocks.obsCalls = 0;
  mocks.tables = 0;
  plan = {};
  clock = 1_000_000;
  timers = [];
  build();
});
afterEach(() => {
  list.destroy();
  overlays.destroy();
  document.body.replaceChildren();
});

const listEl = () => document.querySelector<HTMLElement>('.tl-list')!;
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('.tl-row')];
const rowIds = () => rows().map((r) => r.dataset.id);
const byText = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === text);
const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const ids = TARGETS.map((t) => t.id);

describe('target list: screen', () => {
  test('is registered as a screen with compactBottom, pauses drawing, closes with Escape', () => {
    expect(overlays.isOpen('target-list')).toBe(false);
    list.open();
    expect(list.isOpen()).toBe(true);
    expect(overlays.isOpen('target-list')).toBe(true);
    expect(overlays.anyScreenOpen()).toBe(true);
    expect(overlays.needsCompactBottom()).toBe(true);
    expect(sceneActive.at(-1)).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(list.isOpen()).toBe(false);
    expect(overlays.needsCompactBottom()).toBe(false);
    expect(opens).toEqual([[true, undefined], [false, 'user']]);
  });

  test('a replacing screen closes it with reason replaced', () => {
    list.open();
    const other = overlays.register('other', 'screen', () => {});
    other.opened();
    expect(list.isOpen()).toBe(false);
    expect(opens.at(-1)).toEqual([false, 'replaced']);
  });

  test('the close button is outside the scrolling region and closes it', () => {
    list.open();
    const scroll = document.querySelector('.tl-scroll')!;
    const closeBtn = byText('닫기')!;
    expect(scroll.contains(closeBtn)).toBe(false);
    expect(scroll.contains(rows()[0])).toBe(true);
    expect(document.querySelector('.target-list h2')!.textContent).toBe('관측 대상');
    click(closeBtn);
    expect(list.isOpen()).toBe(false);
    expect(opens.at(-1)).toEqual([false, 'user']);
  });
});

describe('target list: rows', () => {
  test('one button per target with name, kind label and state sentence, in sortByObservability order', () => {
    plan = { [ids[3]]: info('good', 60), [ids[5]]: info('good', 30), [ids[1]]: info('ok', 50), [ids[2]]: info('tooBright', 10) };
    list.open();
    expect(rows()).toHaveLength(29);
    expect(TARGETS).toHaveLength(29);
    const expected = sortByObservability(TARGETS.map((t) => ({ t, info: planned(t.id) }))).map((x) => x.t.id);
    expect(rowIds()).toEqual(expected);
    expect(rowIds().slice(0, 4)).toEqual([ids[3], ids[5], ids[1], ids[2]]);
    for (const r of rows()) {
      expect(r.classList.contains('ctl-btn')).toBe(true);
      const t = TARGETS.find((x) => x.id === r.dataset.id)!;
      expect(r.textContent).toContain(t.nameKo);
      expect(r.textContent).toContain(STATE_TEXT[planned(t.id).state]);
    }
  });

  test('kind labels', () => {
    list.open();
    const label = (kind: string) => {
      const t = TARGETS.find((x) => x.kind === kind);
      return t ? document.querySelector(`.tl-row[data-id="${t.id}"] .tl-kind`)!.textContent : undefined;
    };
    expect(label('moon')).toBe('달');
    expect(label('planet')).toBe('행성');
    expect(label('double')).toBe('이중성');
    expect(label('openCluster')).toBe('성단');
    expect(label('globular')).toBe('성단');
    expect(label('nebula')).toBe('성운');
    expect(label('galaxy')).toBe('은하');
  });

  test('pressing a row sets the target then calls onPick, also for targets below the horizon', () => {
    plan = { [ids[0]]: info('good', 50) };
    list.open();
    const below = rows().at(-1)!;
    expect(below.textContent).toContain(STATE_TEXT.below);
    click(below);
    expect(store.get().targetId).toBe(below.dataset.id);
    expect(picked).toEqual([below.dataset.id]);
    expect(atPick).toEqual([below.dataset.id]); // onPick 이 불릴 때 대상은 이미 정해져 있다
  });
});

describe('target list: no good target', () => {
  test('shows the sentence and a go-to button for the first target', () => {
    plan = { [ids[4]]: info('ok', 40) };
    const instant = new Date('2026-11-20T14:00:00Z'); // the same night
    mocks.suggest = () => ({ kind: 'goTo', instant, quality: 'good', withinDay: true });
    list.open();
    expect(document.querySelector('.tl-scroll')!.textContent).toContain('지금은 보기 좋은 대상이 없어.');
    expect(mocks.suggestCalls).toEqual([ids[4]]);
    click(byText('보기 좋은 시간으로 이동')!);
    expect(goTos).toEqual([instant]);
  });

  test('first target ok + a better day elsewhere: the button says "더 잘 보이는 날로 이동"', () => {
    plan = { [ids[4]]: info('ok', 40) };
    const instant = new Date('2026-11-25T14:00:00Z');
    mocks.suggest = () => ({ kind: 'goTo', instant, quality: 'good', withinDay: false });
    list.open();
    expect(byText('볼 수 있는 날로 이동')).toBeUndefined();
    click(byText('더 잘 보이는 날로 이동')!);
    expect(goTos).toEqual([instant]);
  });

  test('no sentence and no suggest call while some target is good; a non-goTo suggestion gives no button', () => {
    plan = { [ids[4]]: info('good', 40) };
    list.open();
    const note = document.querySelector<HTMLElement>('.tl-none')!;
    expect(note.hidden).toBe(true);
    expect(mocks.suggestCalls).toEqual([]);
    plan = {};
    mocks.suggest = () => ({ kind: 'none' });
    store.setInstant(new Date(T0.getTime() + 600_000));
    expect(note.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>('.tl-goto')!.hidden).toBe(true);
  });

  test('suggest is computed on open, on a place change and when the remembered one stops being valid, never per tick', () => {
    mocks.suggest = () => ({ kind: 'none' });
    list.open();
    expect(mocks.suggestCalls).toHaveLength(1);
    expect(mocks.tables).toBe(1);
    for (let i = 1; i <= 20; i++) store.setInstant(new Date(T0.getTime() + i * 60_000));
    expect(mocks.suggestCalls).toHaveLength(1);
    expect(mocks.tables).toBe(1);
    store.setPlace(PLACES[1]);
    expect(mocks.suggestCalls).toHaveLength(2);
    expect(mocks.tables).toBe(2);
    store.setInstant(new Date(T0.getTime() + 30 * 60_000));
    expect(mocks.suggestCalls).toHaveLength(2);
    // 좋은 대상이 생겼다가 다시 없어져도, 기억한 답(첫 줄의 대상과 상태가 같고 6시간 안)은 그대로 맞다.
    plan = { [ids[0]]: info('good', 50) };
    store.setInstant(new Date(T0.getTime() + 31 * 60_000));
    expect(mocks.suggestCalls).toHaveLength(2);
    plan = {};
    store.setInstant(new Date(T0.getTime() + 32 * 60_000));
    expect(mocks.suggestCalls).toHaveLength(2);
    // 갈 곳이 없는 답은 6시간까지만 믿는다(1초 뒤).
    clock += 1000;
    store.setInstant(new Date(T0.getTime() + 7 * 60 * 60_000));
    expect(mocks.suggestCalls).toHaveLength(3);
    list.close();
    list.open();
    expect(mocks.suggestCalls).toHaveLength(4);
  });
});

describe('target list: sun safety (whole-phase review fix 2)', () => {
  const near = (state: Observability, altDeg: number, sep: number): ObservabilityInfo => ({ ...info(state, altDeg), sunAltDeg: -0.5, sunSeparationDeg: sep });

  test('a row too close to the Sun says so and sorts below every tooBright row and above the rows below the horizon', () => {
    plan = { [ids[1]]: info('good', 50), [ids[2]]: info('tooBright', 10), [ids[3]]: near('good', 70, 5), [ids[4]]: info('ok', 30) };
    list.open();
    const row = document.querySelector<HTMLElement>(`.tl-row[data-id="${ids[3]}"]`)!;
    expect(row.querySelector('.tl-state')!.textContent).toBe(SUN_CLOSE_ROW_TEXT);
    expect(row.textContent).not.toContain(STATE_TEXT.good);
    expect(rowIds().slice(0, 4)).toEqual([ids[1], ids[4], ids[2], ids[3]]);
  });

  test('a sun-close "good" target does not count as good: the no-good sentence shows', () => {
    plan = { [ids[3]]: near('good', 70, 5) };
    mocks.suggest = () => ({ kind: 'none' });
    list.open();
    expect(document.querySelector<HTMLElement>('.tl-none')!.hidden).toBe(false);
  });

  test('the row follows the equipment (eye 35°, 7x50 15°)', () => {
    plan = { [ids[3]]: near('good', 70, 25) };
    list.open();
    const state = () => document.querySelector(`.tl-row[data-id="${ids[3]}"] .tl-state`)!.textContent;
    expect(state()).toBe(SUN_CLOSE_ROW_TEXT);
    store.setEquipment({ kind: 'binocular', binocularId: 'cometron-7x50' });
    expect(state()).toBe(STATE_TEXT.good);
    expect(rowIds()[0]).toBe(ids[3]);
  });

  test('picking a sun-close row is still allowed (the eyepiece screen then shows only the warning)', () => {
    plan = { [ids[3]]: near('ok', 40, 5) };
    list.open();
    click(document.querySelector<HTMLElement>(`.tl-row[data-id="${ids[3]}"]`)!);
    expect(picked).toEqual([ids[3]]);
  });

  test('Seoul 2026-12-20 12:00 KST (real astronomy): Mercury, 7.09° from the Sun, says so and sits after the tooBright rows', () => {
    mocks.obs = null;
    store.setPlace(PLACES.find((p) => p.id === 'seoul')!);
    store.setInstant(new Date('2026-12-20T03:00:00Z'));
    list.open();
    const row = document.querySelector<HTMLElement>('.tl-row[data-id="mercury"]')!;
    expect(row.querySelector('.tl-state')!.textContent).toBe(SUN_CLOSE_ROW_TEXT);
    const order = rowIds();
    const states = order.map((id) => document.querySelector(`.tl-row[data-id="${id}"] .tl-state`)!.textContent);
    const i = order.indexOf('mercury');
    expect(states.slice(0, i).every((t) => t !== STATE_TEXT.below)).toBe(true);
    expect(states.slice(i + 1).every((t) => t === SUN_CLOSE_ROW_TEXT || t === STATE_TEXT.below)).toBe(true);
    expect(states.slice(0, i)).toContain(STATE_TEXT.tooBright);
  });
});

/** .tl-list 의 자식이 빠지고 들어간 횟수(옮긴 노드 수). */
function watchMoves(): { moved(): number; stop(): void } {
  let n = 0;
  const mo = new MutationObserver((recs) => {
    for (const r of recs) n += r.addedNodes.length;
  });
  mo.observe(document.querySelector('.tl-list')!, { childList: true });
  return {
    moved: () => {
      for (const r of mo.takeRecords()) n += r.addedNodes.length;
      return n;
    },
    stop: () => mo.disconnect(),
  };
}
/** 옮겨진 노드가 초점을 가졌으면 브라우저처럼 blur 한다. 그랬는지 돌려주는 함수를 준다. */
function blurWhenMoved(): () => boolean {
  let did = false;
  const el = listEl();
  const orig = el.insertBefore.bind(el);
  vi.spyOn(el, 'insertBefore').mockImplementation(((n: Node, ref: Node | null) => {
    const wasActive = document.activeElement === n;
    const r = orig(n, ref);
    if (wasActive) {
      (n as HTMLElement).blur();
      did = true;
    }
    return r;
  }) as never);
  return () => did;
}
let minute = 0;
/** 모든 대상을 good 으로 두고 고도로 순서를 정한다. */
function setOrder(order: string[]): void {
  plan = Object.fromEntries(order.map((id, i) => [id, info('good', 100 - i)]));
  clock += 1100;
  tick(++minute + 1000);
}
function lisLength(seq: number[]): number {
  const best = seq.map(() => 1);
  for (let i = 0; i < seq.length; i++) for (let j = 0; j < i; j++) if (seq[j] < seq[i]) best[i] = Math.max(best[i], best[j] + 1);
  return Math.max(...best);
}
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function setOrderBeforeOpen(order: string[]): void {
  plan = Object.fromEntries(order.map((id, i) => [id, info('good', 100 - i)]));
}
const tick = (min: number) => store.setInstant(new Date(T0.getTime() + min * 60_000));

describe('target list: playback stability', () => {
  test('state text updates in place on the same nodes; unchanged order means zero DOM moves', () => {
    plan = { [ids[0]]: info('ok', 50) };
    list.open();
    const before = rows();
    const stateEl = before[0].querySelector('.tl-state')!;
    expect(stateEl.textContent).toBe(STATE_TEXT.ok);
    const w = watchMoves();
    plan = { [ids[0]]: info('good', 55) };
    tick(1);
    tick(2);
    const after = rows();
    expect(after.every((r, i) => r === before[i])).toBe(true);
    expect(after[0].querySelector('.tl-state')).toBe(stateEl);
    expect(stateEl.textContent).toBe(STATE_TEXT.good);
    expect(w.moved()).toBe(0);
    expect(pending()).toHaveLength(0);
    w.stop();
  });

  test('observability is computed 29 times per tick', () => {
    list.open();
    mocks.obsCalls = 0;
    tick(1);
    expect(mocks.obsCalls).toBe(29);
    tick(2);
    expect(mocks.obsCalls).toBe(58);
  });

  test('swapping two rows moves only the one node, never recreates nodes, and keeps focus without scrolling', () => {
    plan = { [ids[0]]: info('good', 50), [ids[1]]: info('ok', 40) };
    list.open();
    const before = rows();
    before[0].focus();
    const focus = vi.spyOn(before[0], 'focus');
    const blurred = blurWhenMoved();
    const w = watchMoves();
    plan = { [ids[0]]: info('ok', 40), [ids[1]]: info('good', 60) };
    clock += 1100;
    tick(1);
    expect(rowIds().slice(0, 2)).toEqual([ids[1], ids[0]]);
    expect(w.moved()).toBeLessThanOrEqual(1); // 나머지 27 개는 떼었다 붙이지 않았다
    w.stop();
    const after = rows();
    expect(after).toHaveLength(29);
    expect(after[0]).toBe(before[1]);
    expect(after[1]).toBe(before[0]);
    for (let i = 2; i < 29; i++) expect(after[i]).toBe(before[i]);
    expect(document.activeElement).toBe(before[0]);
    // 초점이 있던 줄이 옮겨져 빠졌으면 preventScroll 로 되돌렸고, 안 옮겨졌으면 건드리지 않았다.
    expect(focus).toHaveBeenCalledTimes(blurred() ? 1 : 0);
    for (const c of focus.mock.calls) expect(c).toEqual([{ preventScroll: true }]);
  });

  test('focus is restored with preventScroll when moving a node drops it', () => {
    plan = { [ids[0]]: info('good', 50), [ids[1]]: info('ok', 40) };
    list.open();
    const before = rows();
    // 옮기면 초점이 빠지는 브라우저처럼: 옮겨진 줄(둘째)에 초점이 있고 insertBefore 가 blur 한다.
    before[1].focus();
    const orig = listEl().insertBefore.bind(listEl());
    vi.spyOn(listEl(), 'insertBefore').mockImplementation(((n: Node, ref: Node | null) => {
      const r = orig(n, ref);
      (document.activeElement as HTMLElement | null)?.blur();
      return r;
    }) as never);
    const focus = vi.spyOn(before[1], 'focus');
    plan = { [ids[0]]: info('ok', 40), [ids[1]]: info('good', 60) };
    clock += 1100;
    tick(1);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(document.activeElement).toBe(before[1]);
  });

  test('moving one row from index 3 to 20 moves exactly one node and keeps focus with preventScroll', () => {
    setOrderBeforeOpen(ids);
    list.open();
    const before = rows();
    expect(rowIds()).toEqual(ids);
    before[3].focus();
    const focus = vi.spyOn(before[3], 'focus');
    const blurred = blurWhenMoved();
    const w = watchMoves();
    const next = ids.filter((_, i) => i !== 3);
    next.splice(20, 0, ids[3]);
    setOrder(next);
    expect(rowIds()).toEqual(next);
    expect(w.moved()).toBe(1);
    w.stop();
    expect(new Set(rows())).toEqual(new Set(before));
    expect(rows()[20]).toBe(before[3]);
    expect(blurred()).toBe(true);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(document.activeElement).toBe(before[3]);
  });

  test('swapping rows 0 and 28 moves at most two nodes', () => {
    setOrderBeforeOpen(ids);
    list.open();
    const before = rows();
    before[0].focus();
    const blurred = blurWhenMoved();
    const focus = vi.spyOn(before[0], 'focus');
    const w = watchMoves();
    const next = [...ids];
    [next[0], next[28]] = [next[28], next[0]];
    setOrder(next);
    expect(rowIds()).toEqual(next);
    expect(w.moved()).toBeLessThanOrEqual(2);
    w.stop();
    expect(document.activeElement).toBe(before[0]);
    expect(focus).toHaveBeenCalledTimes(blurred() ? 1 : 0);
    for (const c of focus.mock.calls) expect(c).toEqual([{ preventScroll: true }]);
  });

  test('50 seeded random permutations end in the target order, move at most 29 - LIS nodes and lose or create none', () => {
    setOrderBeforeOpen(ids);
    list.open();
    const all = new Set(rows());
    const rnd = seeded(12345);
    for (let k = 0; k < 50; k++) {
      const order = [...ids];
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      const pos = new Map(order.map((id, i) => [id, i]));
      const seq = rowIds().map((id) => pos.get(id!)!);
      const focused = rows()[Math.floor(rnd() * 29)];
      focused.focus();
      const blurred = blurWhenMoved();
      const focus = vi.spyOn(focused, 'focus');
      const w = watchMoves();
      setOrder(order);
      expect(rowIds()).toEqual(order);
      expect(w.moved()).toBeLessThanOrEqual(29 - lisLength(seq));
      w.stop();
      expect(rows()).toHaveLength(29);
      expect(new Set(rows())).toEqual(all);
      expect(rows().every((r) => all.has(r))).toBe(true);
      expect(document.activeElement).toBe(focused);
      expect(focus).toHaveBeenCalledTimes(blurred() ? 1 : 0);
      for (const c of focus.mock.calls) expect(c).toEqual([{ preventScroll: true }]);
      vi.restoreAllMocks();
    }
  });

  test('120 ticks inside 0.9 s that would change the order re-order 0 times, then exactly once after the window', () => {
    plan = { [ids[0]]: info('good', 50), [ids[1]]: info('ok', 40) };
    list.open();
    const w = watchMoves();
    plan = { [ids[0]]: info('ok', 40), [ids[1]]: info('good', 60) };
    for (let i = 1; i <= 120; i++) {
      clock += 7.5; // 0.9 s
      tick(i);
    }
    expect(w.moved()).toBe(0);
    expect(rowIds().slice(0, 2)).toEqual([ids[0], ids[1]]);
    expect(pending()).toHaveLength(1);
    clock += 200;
    tick(121);
    expect(w.moved()).toBe(1);
    expect(rowIds().slice(0, 2)).toEqual([ids[1], ids[0]]);
    expect(pending()).toHaveLength(0);
    w.stop();
  });

  test('trailing re-order: a change inside the window with no further ticks is applied when the window ends', () => {
    plan = { [ids[0]]: info('good', 50), [ids[1]]: info('ok', 40) };
    list.open();
    plan = { [ids[0]]: info('ok', 40), [ids[1]]: info('good', 60) };
    clock += 300;
    tick(1);
    expect(rowIds().slice(0, 2)).toEqual([ids[0], ids[1]]);
    expect(pending()).toHaveLength(1);
    expect(pending()[0].ms).toBe(700);
    clock += 700;
    fire();
    expect(rowIds().slice(0, 2)).toEqual([ids[1], ids[0]]);
    expect(rowIds()).toEqual(sortByObservability(TARGETS.map((t) => ({ t, info: planned(t.id), id: t.id }))).map((x) => x.id));
    expect(pending()).toHaveLength(0);
  });

  test('nothing is scheduled when the order did not change; a scheduled one is dropped if the order comes back', () => {
    plan = { [ids[0]]: info('good', 50), [ids[1]]: info('ok', 40) };
    list.open();
    tick(1);
    expect(timers).toHaveLength(0);
    plan = { [ids[0]]: info('ok', 40), [ids[1]]: info('good', 60) };
    clock += 100;
    tick(2);
    expect(pending()).toHaveLength(1);
    plan = { [ids[0]]: info('good', 50), [ids[1]]: info('ok', 40) };
    clock += 100;
    tick(3);
    expect(pending()).toHaveLength(0);
  });

  test('the trailing timer is cleared on close and on destroy', () => {
    let minute = 0;
    const delayed = () => {
      plan = { [ids[0]]: info('good', 50), [ids[1]]: info('ok', 40) };
      list.open();
      plan = { [ids[0]]: info('ok', 40), [ids[1]]: info('good', 60) };
      clock += 100;
      tick(++minute);
      expect(pending()).toHaveLength(1);
    };
    delayed();
    list.close();
    expect(pending()).toHaveLength(0);
    timers.length = 0;
    delayed();
    list.destroy();
    expect(pending()).toHaveLength(0);
    build(); // afterEach 가 부술 목록
  });

  test('does nothing on store changes while closed and recomputes on open', () => {
    list.open();
    list.close();
    mocks.obsCalls = 0;
    tick(1);
    store.setPlace(PLACES[1]);
    expect(mocks.obsCalls).toBe(0);
    plan = { [ids[7]]: info('good', 70) };
    list.open();
    expect(rowIds()[0]).toBe(ids[7]);
  });
});

describe('target list: every suggestion kind in the no-good block', () => {
  const sentence = () => document.querySelector('.tl-scroll')!.textContent;
  test.each([
    ['null', null],
    ['neverRises', { kind: 'neverRises' } as Suggestion],
    ['noNight', { kind: 'noNight' } as Suggestion],
    ['none', { kind: 'none' } as Suggestion],
  ])('suggest -> %s shows the sentence and no button', (_n, result) => {
    mocks.suggest = () => result;
    list.open();
    expect(sentence()).toContain('지금은 보기 좋은 대상이 없어.');
    expect(document.querySelector<HTMLElement>('.tl-none')!.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>('.tl-goto')!.hidden).toBe(true);
    expect(goTos).toEqual([]);
  });

  test('goTo shows the button that calls onGoTo with that instant', () => {
    const instant = new Date('2026-11-20T13:00:00Z'); // within the day
    mocks.suggest = () => ({ kind: 'goTo', instant, quality: 'ok', withinDay: true });
    list.open();
    const go = document.querySelector<HTMLElement>('.tl-goto')!;
    expect(go.hidden).toBe(false);
    expect(go.textContent).toBe('볼 수 있는 시간으로 이동');
    click(go);
    expect(goTos).toEqual([instant]);
  });
});

describe('target list: the go-to suggestion does not go stale (whole-phase review fix 1)', () => {
  const seoul = PLACES.find((p) => p.id === 'seoul')!;
  const local = (y: number, mo: number, d: number, h: number, mi = 0) => localToInstant(seoul.timeZone, { year: y, month: mo, day: d, hour: h, minute: mi });
  const goBtn = () => document.querySelector<HTMLElement>('.tl-goto')!;

  test('Seoul, noon 21 Nov → noon 22 Nov with no good target: the button goes to 22 Nov, never back to 21 Nov 18:18', () => {
    mocks.obs = null;
    mocks.suggest = null;
    store.setPlace(seoul);
    store.setInstant(local(2026, 11, 21, 12));
    list.open();
    click(goBtn());
    expect(goTos.at(-1)).toEqual(local(2026, 11, 21, 18, 18));
    clock += 2000;
    const next = local(2026, 11, 22, 12);
    store.setInstant(next);
    expect(document.querySelector<HTMLElement>('.tl-none')!.hidden).toBe(false);
    click(goBtn());
    expect(goTos.at(-1)!.getTime()).toBeGreaterThan(next.getTime());
    expect(goTos.at(-1)!.getTime() - next.getTime()).toBeLessThan(86_400_000);
  });

  test('100 playback ticks with no good target and the same first row compute at most twice', () => {
    mocks.suggest = () => ({ kind: 'none' });
    list.open();
    for (let i = 1; i <= 100; i++) {
      clock += 16;
      store.setInstant(new Date(T0.getTime() + i * (4 * 86_400_000) / 60));
    }
    expect(mocks.suggestCalls.length).toBeLessThanOrEqual(2);
  });

  test('property: 200 random jumps, the shown button never moves the instant backwards', () => {
    const MIN = 60_000;
    // 모든 대상이 below 이고, 첫 줄의 대상은 순간마다 바뀐다. 가짜 suggest 는 지금 순간 뒤의 어떤 때를 돌려준다.
    mocks.obs = (id) => info('below', (ids.indexOf(id) * 37 + Math.floor(store.get().instant.getTime() / 3_600_000)) % 60 - 70);
    mocks.suggest = () => {
      const from = store.get().instant.getTime();
      return { kind: 'goTo', instant: new Date(from + (1 + (Math.floor(from / MIN) % 3000)) * MIN), quality: 'good', withinDay: true };
    };
    list.open();
    let seed = 11;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    let pressed = 0;
    for (let k = 0; k < 200; k++) {
      clock += k % 3 === 0 ? 100 : 1500; // 가끔은 1초 안에 다시 뛴다(기다리는 동안)
      store.setInstant(new Date(store.get().instant.getTime() + Math.round((rand() - 0.5) * 20 * 86_400_000)));
      if (goBtn().hidden) continue;
      const before = store.get().instant.getTime();
      goTos.length = 0;
      click(goBtn());
      pressed++;
      expect(goTos[0].getTime(), `#${k}`).toBeGreaterThan(before);
    }
    expect(pressed).toBeGreaterThan(100);
  });
});
