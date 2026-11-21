// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi, type Mock } from 'vitest';
import type { Place } from '../astro/types';
import { PLACES } from '../data/places';
import { fitMap, toMap } from '../map/projection';
import { createConditionStore, type ConditionStore } from '../state/conditions';
import { createMapScreen, MAP_REDRAW_MS, type MapScreen } from './map-screen';

const drawMapMock = vi.hoisted(() => vi.fn());
vi.mock('../map/map-render', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../map/map-render')>();
  return { ...actual, drawMap: drawMapMock };
});

const place = (id: string) => PLACES.find((p) => p.id === id)!;
/** 캔버스의 화면 위치. 0 이 아니어서 클릭 좌표에서 이 값을 빼는지 시험한다. */
const ORIGIN = { x: 40, y: 30 };
const NOON = new Date('2026-11-20T12:00:00Z');

let store: ConditionStore;
let screen: MapScreen;
let onTravel: Mock<(place: Place) => void>;
let onMyLocation: Mock<() => void>;
let onOpenChange: Mock<(open: boolean) => void>;
let area = { width: 360, height: 180 };

function setup(current: Place = place('seoul'), instant: Date = NOON): void {
  store = createConditionStore({ place: current, instant });
  onTravel = vi.fn<(place: Place) => void>();
  onMyLocation = vi.fn<() => void>();
  onOpenChange = vi.fn<(open: boolean) => void>();
  area = { width: 360, height: 180 };
  drawMapMock.mockClear();
  screen = createMapScreen({
    container: document.body,
    store,
    places: PLACES,
    onMyLocation,
    onTravel,
    onOpenChange,
    mapArea: () => area,
    createContext: () => ({ setTransform: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn() }) as unknown as CanvasRenderingContext2D,
  });
  canvas().getBoundingClientRect = () => ({ left: ORIGIN.x, top: ORIGIN.y, right: ORIGIN.x + area.width, bottom: ORIGIN.y + area.height, width: area.width, height: area.height, x: ORIGIN.x, y: ORIGIN.y, toJSON: () => ({}) });
}
afterEach(() => {
  screen.destroy();
  document.body.replaceChildren();
});

const root = () => document.querySelector<HTMLElement>('.map-screen')!;
const canvas = () => document.querySelector<HTMLCanvasElement>('.map-screen canvas')!;
const byText = (text: string, within: ParentNode = document) => [...within.querySelectorAll('button')].find((b) => b.textContent === text)!;
const inList = (name: string) => byText(name, document.querySelector('.map-list')!);
const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const card = () => document.querySelector<HTMLElement>('.map-card')!;
const light = () => card().querySelector('.map-card-light')?.textContent;
const listButtons = () => [...document.querySelectorAll<HTMLButtonElement>('.map-list button')];
const pointer = (type: string, x: number, y: number) => canvas().dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x + ORIGIN.x, clientY: y + ORIGIN.y }));
const tap = (x: number, y: number) => {
  pointer('pointerdown', x, y);
  pointer('pointerup', x, y);
};
const spot = (p: Place) => toMap(fitMap(area.width, area.height), p.latDeg, p.lonDeg);
const lastMarkers = () => drawMapMock.mock.calls.at(-1)![3] as Array<{ place: Place; selected: boolean; current: boolean; mine: boolean }>;

describe('map screen', () => {
  beforeEach(() => setup());

  test('open and close', () => {
    expect(root().hidden).toBe(true);
    expect(screen.isOpen()).toBe(false);
    screen.open();
    expect(root().hidden).toBe(false);
    expect(screen.isOpen()).toBe(true);
    expect(document.activeElement).toBe(byText('닫기'));
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(root().hidden).toBe(true);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    screen.open();
    click(byText('닫기'));
    expect(root().hidden).toBe(true);
    expect(onOpenChange).toHaveBeenCalledTimes(4);
  });

  test('Escape already handled (date picker) does not close the map', () => {
    screen.open();
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    e.preventDefault();
    document.dispatchEvent(e);
    expect(screen.isOpen()).toBe(true);
  });

  test('the card and candidates sit in a non-scrolling area apart from the scrolling city list', () => {
    screen.open();
    const pickArea = document.querySelector('.map-pick')!;
    const list = document.querySelector('.map-list')!;
    expect(pickArea.contains(card())).toBe(true);
    expect(pickArea.contains(document.querySelector('.map-candidates'))).toBe(true);
    expect(list.contains(card())).toBe(false);
    expect(pickArea.contains(list)).toBe(false);
    click(inList('시드니'));
    expect(pickArea.contains(card())).toBe(true);
    expect(pickArea.contains(byText('여기로 이동'))).toBe(true);
    expect(list.contains(byText('여기로 이동'))).toBe(false);
    const seoul = spot(place('seoul'));
    tap(seoul.x + 5, seoul.y);
    for (const b of document.querySelectorAll('.map-candidates button')) expect(list.contains(b)).toBe(false);
  });

  test('canvas has its label and the screen never fades', () => {
    expect(canvas().getAttribute('aria-label')).toBe('세계 지도. 아래 목록에서도 도시를 고를 수 있어.');
    expect(root().classList.contains('idle-fade')).toBe(false);
    expect(root().classList.contains('ctl-panel')).toBe(false);
    expect(root().querySelector('.idle-fade')).toBeNull();
  });

  test('city card shows name, local time, light and latitude', () => {
    screen.open();
    click(inList('시드니'));
    expect(card().textContent).toContain('시드니');
    expect(card().textContent).toContain('11월 20일 23:00');
    expect(light()).toBe('밤');
    expect(card().textContent).toContain('남위 33.9°');
    expect(card().textContent).toContain('여기로 이동');
  });

  test('light label: Seoul night, London day, New Delhi twilight', () => {
    screen.open();
    click(inList('서울'));
    expect(light()).toBe('밤');
    click(inList('런던'));
    expect(light()).toBe('낮');
    click(inList('뉴델리'));
    expect(light()).toBe('해 질 녘이나 새벽');
    expect(card().textContent).toContain('북위 28.6°');
  });

  test('travel calls onTravel and closes; the current city shows "지금 여기 있어"', () => {
    screen.open();
    click(inList('시드니'));
    click(byText('여기로 이동'));
    expect(onTravel).toHaveBeenCalledWith(place('sydney'));
    expect(screen.isOpen()).toBe(false);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);

    screen.open();
    click(inList('서울'));
    expect(card().textContent).toContain('지금 여기 있어');
    expect(byText('여기로 이동', card())).toBeUndefined();
  });

  test('picking on the map: one city, a candidate list, and the sea', () => {
    screen.open();
    const seoul = spot(place('seoul'));
    tap(seoul.x, seoul.y);
    expect(card().textContent).toContain('서울');
    expect(lastMarkers().find((m) => m.place.id === 'seoul')!.selected).toBe(true);

    tap(seoul.x + 5, seoul.y);
    const cands = [...document.querySelectorAll<HTMLButtonElement>('.map-candidates button')];
    expect(cands.map((b) => b.textContent)).toEqual(['서울', '도쿄']);
    click(cands[1]);
    expect(card().textContent).toContain('도쿄');
    expect(document.querySelectorAll('.map-candidates button').length).toBe(0);

    tap(seoul.x + 5, seoul.y); // 후보 목록이 다시 뜬 채로
    expect(document.querySelectorAll('.map-candidates button').length).toBe(2);
    tap(2, 2); // 북극 근처 바다
    expect(light()).toBeUndefined();
    expect(document.querySelectorAll('.map-candidates button').length).toBe(0);
  });

  test('a drag is not a tap', () => {
    screen.open();
    const seoul = spot(place('seoul'));
    pointer('pointerdown', seoul.x + 30, seoul.y);
    pointer('pointerup', seoul.x, seoul.y);
    expect(light()).toBeUndefined();
  });

  test('follows the instant: redraw only after more than 60 s', () => {
    screen.open();
    click(inList('시드니'));
    drawMapMock.mockClear();
    expect(MAP_REDRAW_MS).toBe(60_000);
    const before = card().textContent;
    store.setInstant(new Date(NOON.getTime() + 30_000));
    expect(drawMapMock).not.toHaveBeenCalled();
    store.setInstant(new Date(NOON.getTime() + 30 * 60_000 + 30_000));
    expect(drawMapMock).toHaveBeenCalledTimes(1);
    expect(card().textContent).not.toBe(before);
    expect(card().textContent).toContain('23:30');
    // 마지막으로 그린 순간에서 60초를 넘을 때만 다시 그린다.
    drawMapMock.mockClear();
    const base = store.get().instant.getTime();
    store.setInstant(new Date(base + 40_000));
    expect(drawMapMock).not.toHaveBeenCalled();
    store.setInstant(new Date(base + 80_000));
    expect(drawMapMock).toHaveBeenCalledTimes(1);
  });

  test('a minute boundary under 60 s updates the card text but does not redraw', () => {
    screen.destroy();
    setup(place('seoul'), new Date('2026-11-20T12:00:30Z'));
    screen.open();
    click(inList('서울'));
    const before = card().querySelector('.map-card-time')!.textContent;
    drawMapMock.mockClear();
    store.setInstant(new Date('2026-11-20T12:01:15Z'));
    expect(card().querySelector('.map-card-time')!.textContent).not.toBe(before);
    expect(drawMapMock).not.toHaveBeenCalled();
  });

  test('a place change while open redraws', () => {
    screen.open();
    drawMapMock.mockClear();
    store.setPlace(place('sydney'));
    expect(drawMapMock).toHaveBeenCalledTimes(1);
    expect(lastMarkers().find((m) => m.current)!.place.id).toBe('sydney');
  });

  test('instant ticks keep the same buttons, focus and card nodes; only the time text changes', () => {
    screen.open();
    click(inList('시드니'));
    const go = byText('여기로 이동');
    const items = listButtons();
    const cardNode = card();
    items[3].focus();
    const timeBefore = card().querySelector('.map-card-time')!.textContent;
    for (let i = 1; i <= 5; i++) store.setInstant(new Date(NOON.getTime() + i * 20_000));
    store.setInstant(new Date(NOON.getTime() + 5 * 60_000));
    expect(byText('여기로 이동')).toBe(go);
    expect(go.isConnected).toBe(true);
    listButtons().forEach((b, i) => expect(b).toBe(items[i]));
    expect(card()).toBe(cardNode);
    expect(document.activeElement).toBe(items[3]);
    expect(card().querySelector('.map-card-time')!.textContent).not.toBe(timeBefore);
  });

  test('card light label changes with the instant', () => {
    screen.open();
    click(inList('런던'));
    expect(light()).toBe('낮');
    store.setInstant(new Date('2026-11-21T00:00:00Z'));
    expect(light()).toBe('밤');
  });

  test('closed: no drawing; reopening draws once', () => {
    store.setInstant(new Date(NOON.getTime() + 3_600_000));
    expect(drawMapMock).not.toHaveBeenCalled();
    screen.open();
    expect(drawMapMock).toHaveBeenCalledTimes(1);
    screen.close();
    store.setInstant(new Date(NOON.getTime() + 7_200_000));
    expect(drawMapMock).toHaveBeenCalledTimes(1);
    screen.open();
    expect(drawMapMock).toHaveBeenCalledTimes(2);
    expect(drawMapMock.mock.calls[1][2]).toEqual(store.get().instant);
  });

  test('city list has all 30 buttons and marks the current city', () => {
    const buttons = listButtons();
    expect(buttons.length).toBe(30);
    for (const b of buttons) expect(b.classList.contains('ctl-btn')).toBe(true);
    expect(buttons.filter((b) => b.getAttribute('aria-current') === 'true').map((b) => b.textContent)).toEqual(['서울']);
  });

  test('my location button, marker and list entry', () => {
    screen.open();
    click(byText('내 위치', document.querySelector('.map-head')!));
    expect(onMyLocation).toHaveBeenCalledTimes(1);
    const mine: Place = { id: 'my-location', nameKo: '내 위치', latDeg: 36.5, lonDeg: 127.5, elevationM: 0, timeZone: 'Asia/Seoul' };
    screen.setMyPlace(mine);
    expect(lastMarkers().filter((m) => m.mine).map((m) => m.place)).toEqual([mine]);
    const items = listButtons();
    expect(items.length).toBe(31);
    expect(items[0].textContent).toBe('내 위치');
    expect(items[0].getAttribute('aria-current')).toBeNull();
    store.setPlace(mine);
    expect(listButtons()[0].getAttribute('aria-current')).toBe('true');
    expect(listButtons().filter((b) => b.getAttribute('aria-current') === 'true').length).toBe(1);
    screen.setMyPlace(null);
    expect(listButtons().length).toBe(30);
    expect(lastMarkers().some((m) => m.mine)).toBe(false);
  });

  test('refreshing my location while it is selected rebinds the card to the new place', () => {
    screen.open();
    const first: Place = { id: 'my-location', nameKo: '내 위치', latDeg: 36.5, lonDeg: 127.5, elevationM: 0, timeZone: 'Asia/Seoul' };
    screen.setMyPlace(first);
    click(inList('내 위치'));
    expect(card().querySelector('.map-card-lat')?.textContent).toBe('북위 36.5°');
    const second: Place = { id: 'my-location', nameKo: '내 위치', latDeg: -33.9, lonDeg: 151.2, elevationM: 0, timeZone: 'Australia/Sydney' };
    screen.setMyPlace(second);
    expect(card().querySelector('.map-card-lat')?.textContent).toBe('남위 33.9°');
    click(byText('여기로 이동', card()));
    expect(onTravel).toHaveBeenCalledWith(second);
    expect(lastMarkers().filter((m) => m.selected).map((m) => m.place)).toEqual([second]);
  });

  test('refreshing my location replaces it among the shown candidates', () => {
    screen.open();
    const first: Place = { id: 'my-location', nameKo: '내 위치', latDeg: 51.5, lonDeg: 0, elevationM: 0, timeZone: 'Europe/London' };
    screen.setMyPlace(first);
    const at = spot(first);
    tap(at.x, at.y);
    const candidates = () => [...document.querySelectorAll<HTMLButtonElement>('.map-candidate')];
    expect(candidates().length).toBeGreaterThan(1);
    const second: Place = { ...first, latDeg: 51.6, timeZone: 'Europe/Dublin' };
    screen.setMyPlace(second);
    click(candidates().find((b) => b.textContent === '내 위치')!);
    expect(card().querySelector('.map-card-lat')?.textContent).toBe('북위 51.6°');
  });

  test('only the selection announces: ticking the instant changes no text inside an aria-live element', () => {
    screen.open();
    const live = () => [...document.querySelectorAll('.map-screen [aria-live]')];
    expect(live().some((el) => el.contains(card()) || card().contains(el))).toBe(false);
    click(inList('런던'));
    const snapshot = () => live().map((el) => el.textContent);
    const before = snapshot();
    expect(before).toContain('런던');
    store.setInstant(new Date(NOON.getTime() + 61_000));
    store.setInstant(new Date(NOON.getTime() + 5 * 3_600_000));
    expect(snapshot()).toEqual(before);
    click(inList('서울'));
    expect(snapshot()).toContain('서울');
    expect(snapshot()).not.toContain('런던');
  });

  test('resize rereads the area and redraws', () => {
    screen.open();
    drawMapMock.mockClear();
    area = { width: 200, height: 300 };
    window.dispatchEvent(new Event('resize'));
    expect(drawMapMock).toHaveBeenCalledTimes(1);
    expect(drawMapMock.mock.calls[0][1]).toEqual(fitMap(200, 300));
  });

  test('canvas pixel size follows the injected ratio, capped at 2', () => {
    screen.destroy();
    document.body.replaceChildren();
    for (const [ratio, expected] of [[1.5, 540], [3, 720]] as const) {
      const s = createMapScreen({ container: document.body, store, places: PLACES, onMyLocation: () => {}, onTravel: () => {}, mapArea: () => area, pixelRatio: () => ratio, createContext: () => null });
      s.open();
      expect(document.querySelector<HTMLCanvasElement>('.map-screen canvas')!.width).toBe(expected);
      expect(document.querySelector<HTMLCanvasElement>('.map-screen canvas')!.height).toBe(expected / 2);
      s.destroy();
    }
    screen = createMapScreen({ container: document.body, store, places: PLACES, onMyLocation: () => {}, onTravel: () => {}, createContext: () => null });
  });

  test('opening draws once even if the area is re-measured; the covered panels are inert while open', () => {
    screen.destroy();
    document.body.replaceChildren();
    const tr = document.createElement('div');
    tr.className = 'ctl-top-right';
    const hint = document.createElement('div');
    hint.className = 'explore-hint';
    const tl = document.createElement('div');
    tl.className = 'ctl-top-left';
    document.body.append(tr, hint, tl);
    screen = createMapScreen({ container: document.body, store, places: PLACES, onMyLocation: () => {}, onTravel: () => {}, mapArea: () => area, createContext: () => ({ setTransform() {}, fillRect() {} }) as unknown as CanvasRenderingContext2D });
    drawMapMock.mockClear();
    screen.open();
    window.dispatchEvent(new Event('resize')); // 같은 크기: 다시 그리지 않는다
    expect(drawMapMock).toHaveBeenCalledTimes(1);
    expect(tr.hasAttribute('inert')).toBe(true);
    expect(hint.hasAttribute('inert')).toBe(true);
    expect(tl.hasAttribute('inert')).toBe(false);
    screen.close();
    expect(tr.hasAttribute('inert')).toBe(false);
    expect(hint.hasAttribute('inert')).toBe(false);
  });

  test('draw receives the fitted rect for the default 360x180 area', () => {
    screen.open();
    expect(drawMapMock.mock.calls[0][1]).toEqual(fitMap(360, 180));
    expect(lastMarkers().filter((m) => m.current).length).toBe(1);
  });
});

describe('map screen stylesheet (layout itself is checked in a real browser)', () => {
  const css = readFileSync('src/ui/map-screen.css', 'utf8');
  const rule = (selector: string) => {
    const m = css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`));
    return m ? m[1] : '';
  };
  test('the candidate area is bounded and scrolls; the card never shrinks; the pick area may shrink', () => {
    expect(rule('.map-candidates')).toMatch(/max-height:/);
    expect(rule('.map-candidates')).toMatch(/overflow-y:\s*auto/);
    expect(rule('.map-candidates')).toMatch(/min-height:\s*44px/);
    expect(rule('.map-card')).toMatch(/flex:\s*0 0 auto/);
    expect(rule('.map-pick')).toMatch(/flex:\s*0 1 auto/);
    expect(rule('.map-pick')).toMatch(/min-height:\s*0/);
  });
});
