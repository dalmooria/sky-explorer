// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { starHorizontal } from '../astro/stars';
import type { Constellation, SkyData, Star } from '../data/load';
import { PLACES } from '../data/places';
import { constellationSky, positionSentence } from '../sky/constellation-geometry';
import { createConditionStore, type ConditionStore } from '../state/conditions';
import { createInfoSheet, type InfoSheet } from './info-sheet';
import { createOverlays, type Overlays } from './overlays';

const star = (id: number, hip: number | null, raHours: number, decDeg: number, mag: number): Star => ({ id, hip, raHours, decDeg, mag, ci: 0.5, pmRaMasYr: 0, pmDecMasYr: 0 });
// 별 1·2: 서울에서 늘 떠 있는 별(북극 가까이). 별 3: 적도 위, 하루의 반만 떠 있다.
const STARS = [star(1, 101, 3, 85, 1.234), star(2, 102, 5, 80, 4.5), star(3, 103, 0, 0, 2.05), star(4, null, 10, 10, 0.5)];
const CONS: Constellation[] = [
  { iau: 'Aaa', nameKo: '가나자리', lines: [[101, 102]] },
  { iau: 'Bbb', nameKo: '다라자리', lines: [[103]] },
];
const data: SkyData = {
  stars: STARS,
  byHip: new Map(STARS.filter((s) => s.hip !== null).map((s) => [s.hip!, s])),
  names: new Map([
    [1, 'Polaris'],
    [3, 'Equator <b>One</b>'],
    [4, 'Loner'],
  ]),
  constellations: CONS,
};

const seoul = PLACES[0];
const T0 = new Date('2026-11-20T12:00:00Z');
const T12 = new Date(T0.getTime() + 12 * 3600_000);
// 별 3이 떠 있는 순간과 땅 아래인 순간
const [UP, DOWN] = starHorizontal(STARS[2], seoul, T0).altDeg >= 0 ? [T0, T12] : [T12, T0];

let store: ConditionStore;
let overlays: Overlays;
let sheet: InfoSheet;
let records: string[];
let compares: unknown[];
let canvasEl: HTMLElement;

beforeEach(() => {
  store = createConditionStore({ place: seoul, instant: UP });
  overlays = createOverlays({ container: document.body, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
  records = [];
  compares = [];
  canvasEl = document.createElement('canvas');
  canvasEl.tabIndex = -1;
  document.body.append(canvasEl);
  sheet = createInfoSheet({
    container: document.body,
    store,
    overlays,
    sky: data,
    onRecordFound: (iau) => records.push(iau),
    onSkyCompare: (s) => compares.push(s),
    returnFocus: () => canvasEl,
  });
});
afterEach(() => {
  sheet.destroy();
  overlays.destroy();
  document.body.replaceChildren();
});

const root = () => document.querySelector<HTMLElement>('.info-sheet')!;
const shown = (el: Element) => el.closest('[hidden]') === null;
const visibleBtn = (text: string) => [...root().querySelectorAll('button')].find((b) => b.textContent === text && shown(b));
const visibleText = () =>
  [...root().querySelectorAll('h2, p')]
    .filter(shown)
    .map((e) => e.textContent)
    .join('\n');
const click = (el: Element | undefined) => el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

describe('info sheet: star', () => {
  test('shows the proper name, magnitude to one decimal with the basis label, and the constellation it is in', () => {
    sheet.show([{ type: 'star', id: 1 }]);
    expect(sheet.isOpen()).toBe(true);
    expect(root().querySelector('.is-name')!.textContent).toBe('Polaris');
    expect(visibleText()).toContain('밝기 1.2등급');
    expect(root().querySelector('.is-basis')!.textContent).toBe('출처 있음');
    expect(visibleText()).toContain('가나자리의 선에 들어 있는 별이야.');
  });

  test('has no "관측" and no "도감에 기록"; a star outside every line has no constellation sentence', () => {
    sheet.show([{ type: 'star', id: 4 }]);
    expect(visibleBtn('관측')).toBeUndefined();
    expect(visibleBtn('도감에 기록')).toBeUndefined();
    expect(visibleBtn('이것으로 하늘 비교')).toBeUndefined();
    expect(visibleBtn('닫기')).toBeDefined();
    expect(visibleText()).not.toContain('선에 들어');
  });

  test('a <b> in the name creates no element', () => {
    sheet.show([{ type: 'star', id: 3 }]);
    expect(root().querySelector('b')).toBeNull();
    expect(root().querySelector('.is-name')!.textContent).toBe('Equator <b>One</b>');
  });
});

describe('info sheet: constellation', () => {
  test('shows the Korean name, the position sentence and both action buttons', () => {
    sheet.show([{ type: 'constellation', iau: 'Aaa' }]);
    expect(root().querySelector('.is-name')!.textContent).toBe('가나자리');
    expect(visibleText()).toContain(positionSentence(constellationSky(CONS[0], data, seoul, UP)));
    expect(visibleBtn('도감에 기록')).toBeDefined();
    expect(visibleBtn('이것으로 하늘 비교')).toBeDefined();
  });

  test('the action buttons close the sheet first and call back once, even when clicked twice', () => {
    sheet.show([{ type: 'constellation', iau: 'Aaa' }]);
    const rec = visibleBtn('도감에 기록')!;
    click(rec);
    click(rec);
    expect(records).toEqual(['Aaa']);
    expect(sheet.isOpen()).toBe(false);
    sheet.show([{ type: 'constellation', iau: 'Aaa' }]);
    const cmp = visibleBtn('이것으로 하늘 비교')!;
    click(cmp);
    click(cmp);
    expect(compares).toEqual([{ type: 'constellation', iau: 'Aaa' }]);
    expect(sheet.isOpen()).toBe(false);
  });

  test('below the horizon there is no "도감에 기록", only the comparison and close', () => {
    store.setInstant(DOWN);
    sheet.show([{ type: 'constellation', iau: 'Bbb' }]);
    expect(visibleText()).toContain('지금은 땅 아래에 있어.');
    expect(visibleBtn('도감에 기록')).toBeUndefined();
    expect(visibleBtn('이것으로 하늘 비교')).toBeDefined();
  });

  test('re-renders when the instant changes while open: the record button comes and goes with the sky', () => {
    sheet.show([{ type: 'constellation', iau: 'Bbb' }]);
    expect(visibleBtn('도감에 기록')).toBeDefined();
    const before = visibleText();
    store.setInstant(DOWN);
    expect(visibleBtn('도감에 기록')).toBeUndefined();
    expect(visibleText()).not.toBe(before);
    expect(visibleText()).toContain('지금은 땅 아래에 있어.');
    store.setInstant(UP);
    expect(visibleBtn('도감에 기록')).toBeDefined();
  });

  test('re-renders when the place changes while open: a constellation that is below at the new place loses "도감에 기록"', () => {
    sheet.show([{ type: 'constellation', iau: 'Aaa' }]); // 북극 가까운 별자리: 서울에서는 늘 떠 있다
    expect(visibleBtn('도감에 기록')).toBeDefined();
    const south = PLACES.find((p) => p.id === 'sydney')!;
    store.setPlace(south);
    expect(visibleText()).toContain('지금은 땅 아래에 있어.');
    expect(visibleBtn('도감에 기록')).toBeUndefined();
    expect(visibleBtn('이것으로 하늘 비교')).toBeDefined();
  });

  test('a <b> in a constellation name creates no element', () => {
    const evil: SkyData = { ...data, constellations: [{ iau: 'Aaa', nameKo: '<b>x</b>자리', lines: [[101, 102]] }] };
    const s2 = createInfoSheet({ container: document.body, store, overlays: { register: (id, k, c, o) => overlays.register(id + '2', k, c, o) }, sky: evil, onRecordFound: () => {}, onSkyCompare: () => {} });
    s2.show([{ type: 'constellation', iau: 'Aaa' }]);
    expect(document.querySelectorAll('.info-sheet b')).toHaveLength(0);
    s2.destroy();
  });
});

describe('info sheet: from a line star to its constellation (ruling)', () => {
  test('the star sheet has a "{별자리} 보기" button that turns the same sheet into the constellation view', () => {
    sheet.show([{ type: 'star', id: 1 }]);
    const see = visibleBtn('가나자리 보기');
    expect(see).toBeDefined();
    click(see);
    click(see); // 두 번 눌러도 안전하다
    expect(sheet.isOpen()).toBe(true);
    expect(root().querySelector('.is-name')!.textContent).toBe('가나자리');
    expect(visibleBtn('가나자리 보기')).toBeUndefined();
    expect(document.activeElement).toBe(root().querySelector('.is-name'));
    const rec = visibleBtn('도감에 기록')!;
    click(rec);
    click(rec);
    expect(records).toEqual(['Aaa']);
    expect(sheet.isOpen()).toBe(false);
  });

  test('a star that is on no line has no such button', () => {
    sheet.show([{ type: 'star', id: 4 }]);
    expect([...root().querySelectorAll('button')].filter((b) => shown(b) && b.textContent!.endsWith(' 보기'))).toHaveLength(0);
  });

  test('the comparison button works from the switched view', () => {
    sheet.show([{ type: 'star', id: 1 }]);
    click(visibleBtn('가나자리 보기'));
    click(visibleBtn('이것으로 하늘 비교'));
    expect(compares).toEqual([{ type: 'constellation', iau: 'Aaa' }]);
  });
});

describe('info sheet: several candidates', () => {
  test('shows the heading and one button per candidate; choosing one turns it into that single view', () => {
    sheet.show([
      { type: 'star', id: 1 },
      { type: 'constellation', iau: 'Aaa' },
    ]);
    expect(visibleText()).toContain('어느 것을 볼까?');
    expect(visibleBtn('Polaris')).toBeDefined();
    expect(visibleBtn('가나자리')).toBeDefined();
    click(visibleBtn('가나자리'));
    expect(visibleText()).not.toContain('어느 것을 볼까?');
    expect(root().querySelector('.is-name')!.textContent).toBe('가나자리');
    expect(visibleBtn('도감에 기록')).toBeDefined();
  });
});

describe('info sheet: overlays and focus', () => {
  test('registers as a sheet: Escape closes it and focus goes back to the canvas; destroy removes it', () => {
    sheet.show([{ type: 'star', id: 1 }]);
    expect(overlays.isOpen('info-sheet')).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(sheet.isOpen()).toBe(false);
    expect(document.activeElement).toBe(canvasEl);
    sheet.destroy();
    expect(document.querySelector('.info-sheet')).toBeNull();
  });

  test('showing nothing known closes it; the close button closes and returns focus', () => {
    sheet.show([{ type: 'star', id: 999 }]);
    expect(sheet.isOpen()).toBe(false);
    sheet.show([{ type: 'star', id: 1 }]);
    click(visibleBtn('닫기'));
    expect(sheet.isOpen()).toBe(false);
    expect(overlays.isOpen('info-sheet')).toBe(false);
    expect(document.activeElement).toBe(canvasEl);
    vi.restoreAllMocks();
  });
});
