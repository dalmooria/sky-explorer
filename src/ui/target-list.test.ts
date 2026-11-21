// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { sortByObservability, type Observability, type ObservabilityInfo } from '../astro/observability';
import type { Suggestion } from '../astro/suggest';
import { PLACES } from '../data/places';
import { createConditionStore, type ConditionStore } from '../state/conditions';
import { TARGETS } from '../targets/targets';
import { createOverlays, type Overlays } from './overlays';
import { createTargetList, type TargetList } from './target-list';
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
  build();
});
afterEach(() => {
  list.destroy();
  overlays.destroy();
  document.body.replaceChildren();
});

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
    const instant = new Date('2026-11-21T14:00:00Z');
    mocks.suggest = () => ({ kind: 'goTo', instant, quality: 'good', withinDay: true });
    list.open();
    expect(document.querySelector('.tl-scroll')!.textContent).toContain('지금은 보기 좋은 대상이 없어.');
    expect(mocks.suggestCalls).toEqual([ids[4]]);
    click(byText('보기 좋은 시간으로 이동')!);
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

  test('suggest is computed on open, place change and when the condition newly becomes true, never per tick', () => {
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
    // 좋은 대상이 생겼다가 다시 없어지면 새로 계산한다.
    plan = { [ids[0]]: info('good', 50) };
    store.setInstant(new Date(T0.getTime() + 31 * 60_000));
    expect(mocks.suggestCalls).toHaveLength(2);
    plan = {};
    store.setInstant(new Date(T0.getTime() + 32 * 60_000));
    expect(mocks.suggestCalls).toHaveLength(3);
    list.close();
    list.open();
    expect(mocks.suggestCalls).toHaveLength(4);
  });
});

describe('target list: playback stability', () => {
  test('state text updates in place on the same nodes; order is kept when it did not change', () => {
    plan = { [ids[0]]: info('ok', 50) };
    list.open();
    const before = rows();
    const stateOf = (r: HTMLElement) => r.querySelector('.tl-state')!;
    const stateEl = stateOf(before[0]);
    expect(stateEl.textContent).toBe(STATE_TEXT.ok);
    plan = { [ids[0]]: info('good', 55) };
    store.setInstant(new Date(T0.getTime() + 60_000));
    expect(rows()).toEqual(before);
    expect(stateOf(rows()[0])).toBe(stateEl);
    expect(stateEl.textContent).toBe(STATE_TEXT.good);
  });

  test('re-orders at most once per second, moves the same nodes and keeps focus', () => {
    plan = { [ids[0]]: info('good', 50), [ids[1]]: info('ok', 40) };
    list.open();
    const before = rows();
    expect(rowIds().slice(0, 2)).toEqual([ids[0], ids[1]]);
    before[0].focus();
    expect(document.activeElement).toBe(before[0]);
    plan = { [ids[0]]: info('ok', 40), [ids[1]]: info('good', 60) };
    clock += 500;
    store.setInstant(new Date(T0.getTime() + 60_000));
    expect(rowIds().slice(0, 2)).toEqual([ids[0], ids[1]]); // 아직 1초가 안 됐다
    expect(before[0].querySelector('.tl-state')!.textContent).toBe(STATE_TEXT.ok); // 글자는 바로 바뀐다
    clock += 600;
    store.setInstant(new Date(T0.getTime() + 120_000));
    expect(rowIds().slice(0, 2)).toEqual([ids[1], ids[0]]);
    expect(rows()).toHaveLength(29);
    expect(new Set(rows())).toEqual(new Set(before)); // 새로 만들지 않았다
    expect(document.activeElement).toBe(before[0]);
    // 곧이어 또 바뀌어도 1초 안에는 다시 놓지 않는다.
    plan = { [ids[0]]: info('good', 60), [ids[1]]: info('ok', 40) };
    clock += 100;
    store.setInstant(new Date(T0.getTime() + 180_000));
    expect(rowIds().slice(0, 2)).toEqual([ids[1], ids[0]]);
  });

  test('does nothing on store changes while closed and recomputes on open', () => {
    list.open();
    list.close();
    mocks.obsCalls = 0;
    store.setInstant(new Date(T0.getTime() + 60_000));
    store.setPlace(PLACES[1]);
    expect(mocks.obsCalls).toBe(0);
    plan = { [ids[7]]: info('good', 70) };
    list.open();
    expect(rowIds()[0]).toBe(ids[7]);
  });
});
