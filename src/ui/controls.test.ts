// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi, type Mock } from 'vitest';
import { bodyState } from '../astro/bodies';
import { starVisibility } from '../astro/sky-light';
import { PLACES } from '../data/places';
import { createConditionStore, initialConditions, type ConditionStore } from '../state/conditions';
import { instantToLocal, localToInstant } from '../time/zoned';
import { cardinal, createControls, DAY_GUIDANCE, POLAR_DAY_GUIDANCE, type Controls } from './controls';
import { MAX_YEAR, MIN_YEAR } from './controls-date';
import { createMenuSheet, type MenuSheet } from './menu-sheet';
import { createOverlays, type Overlays } from './overlays';
import { NIGHT_SKY_MS_PER_REAL_SECOND } from './playback';
import { BINOCULARS, defaultEquipmentFor, equipmentLabel, NAKED_EYE, SCOPES, type Equipment } from '../optics/equipment';

const tromso = PLACES.find((p) => p.id === 'tromso')!;

let store: ConditionStore;
let controls: Controls;
let scene: { setOptions: Mock<(o: { lines: boolean; names: boolean }) => void>; setAdaptation: Mock<(v: number) => void> };
let frames: FrameRequestCallback[];
let mapIsOpen = false;
let onToggleMap: Mock<() => void>;
let onOpenEquipment: Mock<() => void>;
let equipmentOpen = false;

function setup(initial: Parameters<typeof createConditionStore>[0] = initialConditions(new Date('2026-11-20T03:00:00Z'))): void {
  store = createConditionStore(initial);
  scene = { setOptions: vi.fn<(o: { lines: boolean; names: boolean }) => void>(), setAdaptation: vi.fn<(v: number) => void>() };
  frames = [];
  mapIsOpen = false;
  onToggleMap = vi.fn<() => void>();
  onOpenEquipment = vi.fn<() => void>();
  equipmentOpen = false;
  controls = createControls({
    container: document.body,
    store,
    scene,
    initialView: { azDeg: 180, altDeg: 35, fovDeg: 70 },
    requestFrame: (cb) => frames.push(cb),
    cancelFrame: () => {},
    onToggleMap,
    onOpenEquipment,
    equipmentOpen: () => equipmentOpen,
    mapOpen: () => mapIsOpen,
    suppressGuidance: () => mapIsOpen,
  });
}
afterEach(() => {
  menu?.destroy();
  overlays?.destroy();
  menu = undefined;
  overlays = undefined;
  controls.destroy();
  document.body.replaceChildren();
});

// "별자리 선"·"별자리 이름" 은 메뉴로 옮겼다: 누르기 전에 메뉴를 연다(기대값은 그대로).
let menu: MenuSheet | undefined;
let overlays: Overlays | undefined;
function openMenu(): void {
  if (!menu) {
    overlays = createOverlays({ container: document.body, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
    menu = createMenuSheet({ container: document.body, overlays, controls, autoSkyView: { get: () => true, set: () => {} }, onJournal: () => {}, onSkyCompare: () => {}, onMission: () => {}, onSources: () => {} });
  }
  menu.open();
}

const byText = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(text))!;
const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const local = () => instantToLocal(store.get().place.timeZone, store.get().instant);

describe('controls', () => {
  beforeEach(() => setup());

  test('the equipment button sits next to the city button and shows the short label and the full aria-label', () => {
    const btn = document.querySelector<HTMLElement>('.ctl-equipment')!;
    expect(btn.parentElement).toBe(document.querySelector('.ctl-place')!.parentElement);
    expect(btn.parentElement!.classList.contains('ctl-placerow')).toBe(true);
    expect(document.querySelector('.ctl-place')!.getAttribute('title')).toBe(store.get().place.nameKo);
    expect(btn.classList.contains('ctl-btn')).toBe(true);
    expect(btn.textContent).toBe('맨눈');
    expect(btn.getAttribute('aria-label')).toBe('장비: 맨눈');
    expect(btn.getAttribute('aria-haspopup')).toBe('dialog');
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    store.setEquipment({ kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'starsense-130-10mm' });
    expect(btn.textContent).toBe('130mm');
    expect(btn.getAttribute('aria-label')).toBe('장비: 130mm 반사 망원경 · 10mm');
    store.setEquipment({ kind: 'binocular', binocularId: 'cometron-7x50' });
    expect(btn.textContent).toBe('쌍안경');
  });

  test('pressing the equipment button calls onOpenEquipment, and syncMap follows the open state', () => {
    const btn = document.querySelector<HTMLElement>('.ctl-equipment')!;
    click(btn);
    expect(onOpenEquipment).toHaveBeenCalledTimes(1);
    equipmentOpen = true;
    controls.syncMap();
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    equipmentOpen = false;
    controls.syncMap();
    expect(btn.getAttribute('aria-expanded')).toBe('false');
  });

  test('season-forward four times advances 12 months at the same local time', () => {
    const before = local();
    for (let i = 0; i < 4; i++) click(byText('계절 ▶'));
    const after = local();
    expect(after).toEqual({ ...before, year: before.year + 1 });
  });

  test('the city button toggles the map instead of opening a list, and shows its open state', () => {
    const btn = document.querySelector<HTMLElement>('.ctl-place')!;
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    click(btn);
    expect(onToggleMap).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('.ctl-item').length).toBe(1); // 날짜 고르기의 "닫기"만 있다
    mapIsOpen = true;
    controls.syncMap();
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    mapIsOpen = false;
    controls.syncMap();
    expect(btn.getAttribute('aria-expanded')).toBe('false');
  });

  test('Escape closing the date picker marks the event handled so the map stays open', () => {
    click(document.querySelector('.ctl-date')!);
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    const again = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.dispatchEvent(again);
    expect(again.defaultPrevented).toBe(false);
  });

  test('Escape already handled by another dialog leaves the date picker open', () => {
    click(document.querySelector('.ctl-date')!);
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    e.preventDefault();
    document.dispatchEvent(e);
    expect(document.querySelector<HTMLElement>('.ctl-date')!.getAttribute('aria-expanded')).toBe('true');
  });

  test('date picker only offers 1900..2100 and adapts day count to the month', () => {
    const year = document.querySelector<HTMLSelectElement>('select[data-unit="year"]')!;
    const opts = [...year.options].map((o) => Number(o.value));
    expect(Math.min(...opts)).toBe(MIN_YEAR);
    expect(Math.max(...opts)).toBe(MAX_YEAR);
    const month = document.querySelector<HTMLSelectElement>('select[data-unit="month"]')!;
    const day = document.querySelector<HTMLSelectElement>('select[data-unit="day"]')!;
    year.value = '2024';
    month.value = '2';
    month.dispatchEvent(new Event('change'));
    expect(day.options.length).toBe(29);
    year.value = '2100';
    year.dispatchEvent(new Event('change'));
    expect(day.options.length).toBe(28);
    expect(local()).toMatchObject({ year: 2100, month: 2, hour: 21, minute: 0 });
  });

  test('date picker selects reach both range edges and never produce an impossible day', () => {
    const sel = (unit: string) => document.querySelector<HTMLSelectElement>(`select[data-unit="${unit}"]`)!;
    const choose = (unit: string, value: number) => {
      sel(unit).value = String(value);
      sel(unit).dispatchEvent(new Event('change'));
    };
    choose('year', MIN_YEAR);
    choose('month', 1);
    choose('day', 1);
    expect(local()).toMatchObject({ year: 1900, month: 1, day: 1 });
    choose('year', MAX_YEAR);
    choose('month', 12);
    choose('day', 31);
    expect(local()).toMatchObject({ year: 2100, month: 12, day: 31 });
    // 31일에서 2월로 바꾸면 없는 날(2월 30일 등)이 아니라 2월 마지막 날이 된다.
    choose('month', 2);
    expect(local()).toMatchObject({ year: 2100, month: 2, day: 28 });
    expect(Number(sel('day').value)).toBe(28);
    choose('year', 2096);
    choose('month', 1);
    choose('day', 30);
    choose('month', 2);
    expect(local()).toMatchObject({ year: 2096, month: 2, day: 29 });
  });

  test('an instant beyond the range is clamped into it', () => {
    store.setInstant(new Date('2200-01-01T00:00:00Z'));
    expect(local().year).toBe(2100);
    expect(Number(document.querySelector<HTMLSelectElement>('select[data-unit="year"]')!.value)).toBe(2100);
  });

  test('the store does not notify when setInstant/setPlace get the current value', () => {
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.setInstant(new Date(store.get().instant.getTime()));
    store.setPlace(store.get().place);
    expect(listener).not.toHaveBeenCalled();
    store.setPlace(PLACES[1]);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  test('toggles call setOptions and reflect aria-pressed', () => {
    openMenu();
    const names = byText('별자리 이름');
    expect(names.getAttribute('aria-pressed')).toBe('true');
    click(names);
    expect(scene.setOptions).toHaveBeenLastCalledWith({ lines: true, names: false, art: false });
    expect(names.getAttribute('aria-pressed')).toBe('false');
    click(byText('별자리 선'));
    expect(scene.setOptions).toHaveBeenLastCalledWith({ lines: false, names: false, art: false });
  });

  test('time slider sets the local time of the current local date', () => {
    const slider = document.querySelector<HTMLInputElement>('input[type="range"]')!;
    expect(slider.step).toBe('1');
    slider.value = String(5 * 60 + 31);
    slider.dispatchEvent(new Event('input'));
    expect(local()).toMatchObject({ year: 2026, month: 11, day: 20, hour: 5, minute: 31 });
  });

  test('slider reaches 23:59 and the thumb always equals the label after "지금"', () => {
    const slider = document.querySelector<HTMLInputElement>('input[type="range"]')!;
    expect(Number(slider.max)).toBe(24 * 60 - 1);
    expect((Number(slider.max) - Number(slider.min)) % Number(slider.step)).toBe(0);
    store.setInstant(new Date('2027-03-04T05:07:00Z')); // 서울 14:07
    const label = document.querySelector('.ctl-timelabel')!.textContent;
    expect(label).toBe('14:07');
    expect(Number(slider.value)).toBe(14 * 60 + 7);
  });

  test('slider follows the instant when it changes by other means', () => {
    click(byText('하루 ▶'));
    store.setInstant(new Date('2026-11-21T01:00:00Z')); // 서울 10:00
    expect(document.querySelector<HTMLInputElement>('input[type="range"]')!.value).toBe(String(10 * 60));
  });

  test('"지금" jumps to the real current time', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2027-03-04T05:06:00Z'));
      controls.destroy();
      document.body.replaceChildren();
      store = createConditionStore(initialConditions(new Date('2026-11-20T03:00:00Z')));
      controls = createControls({ container: document.body, store, scene, initialView: { azDeg: 0, altDeg: 0, fovDeg: 70 }, now: () => new Date(), onToggleMap });
      click(byText('지금'));
      expect(store.get().instant.toISOString()).toBe('2027-03-04T05:06:00.000Z');
    } finally {
      vi.useRealTimers();
    }
  });

  test('every button has non-empty accessible text', () => {
    openMenu();
    const buttons = [...document.querySelectorAll('button')];
    expect(buttons.length).toBeGreaterThanOrEqual(15);
    for (const b of buttons) {
      expect(((b.getAttribute('aria-label') ?? b.textContent) || '').trim().length, b.outerHTML).toBeGreaterThan(0);
    }
  });

  test('compass names the cardinal direction', () => {
    expect(cardinal(0)).toBe('북');
    expect(cardinal(359)).toBe('북');
    expect(cardinal(135)).toBe('남동');
    expect(document.querySelector('.ctl-compass')!.textContent).toContain('남');
    controls.setView({ azDeg: 92, altDeg: 10, fovDeg: 70 });
    expect(document.querySelector('.ctl-compass')!.textContent).toContain('동');
  });

  test('the compass is a button with a needle drawing, the text and a label that says what pressing does', () => {
    const compass = document.querySelector<HTMLElement>('.ctl-compass')!;
    expect(compass.tagName).toBe('BUTTON');
    expect(compass.getAttribute('type')).toBe('button');
    expect(compass.hasAttribute('role')).toBe(false);
    expect(compass.classList.contains('ctl-btn')).toBe(true);
    expect(compass.textContent).toBe('남 180°');
    expect(compass.getAttribute('aria-label')).toBe('보는 방향: 남쪽. 누르면 북쪽을 봐.');
    const dial = compass.querySelector<HTMLElement>('.ctl-compass-dial')!;
    expect(dial.getAttribute('aria-hidden')).toBe('true');
    const svg = dial.querySelector('svg')!;
    expect(svg.querySelector('circle')).not.toBeNull(); // 둥근 테
    expect(svg.querySelector('.ctl-needle-n')).not.toBeNull(); // 붉은 북쪽 끝(뾰족한 화살)
    expect(svg.querySelector('.ctl-needle-s')).not.toBeNull(); // 밝은 회색 남쪽 끝
    expect(svg.querySelector('text, title')).toBeNull(); // 글자는 svg 밖(읽어 주는 글과 textContent 를 바꾸지 않는다)
    expect(dial.querySelector('.ctl-compass-north')).not.toBeNull(); // "북" 글자는 CSS 로 그린다
    // 남을 보면 바늘을 −180° 돌린다(북쪽 끝이 아래).
    expect(dial.style.transform).toBe('rotate(-180deg)');
    controls.setView({ azDeg: 90, altDeg: 10, fovDeg: 70 });
    expect(dial.style.transform).toBe('rotate(-90deg)');
    expect(compass.getAttribute('aria-label')).toBe('보는 방향: 동쪽. 누르면 북쪽을 봐.');
    expect(compass.textContent).toBe('동 90°');
    controls.setView({ azDeg: 0, altDeg: 10, fovDeg: 70 });
    expect(dial.style.transform).toBe('rotate(0deg)');
  });

  test('pressing the compass asks the app to face north', () => {
    const faceNorth = vi.fn<() => void>();
    controls.destroy();
    document.body.replaceChildren();
    controls = createControls({
      container: document.body,
      store,
      scene,
      initialView: { azDeg: 180, altDeg: 35, fovDeg: 70 },
      onToggleMap,
      faceNorth,
    });
    click(document.querySelector('.ctl-compass')!);
    expect(faceNorth).toHaveBeenCalledTimes(1);
  });
});

describe('tool icons', () => {
  beforeEach(() => setup());
  const group = () => document.querySelector<HTMLElement>('.ctl-tools')!;
  const tool = (label: string) => [...group().querySelectorAll<HTMLButtonElement>('button')].find((b) => b.getAttribute('aria-label')!.split(':')[0] === label)!;
  const pressed = () => [...group().querySelectorAll('button')].map((b) => [b.getAttribute('aria-label'), b.getAttribute('aria-pressed')]);

  test('three icon buttons in a "도구" group inside the top left panel', () => {
    const g = group();
    expect(g.getAttribute('role')).toBe('group');
    expect(g.getAttribute('aria-label')).toBe('도구');
    expect(g.closest('.ctl-top-left')).not.toBeNull();
    const buttons = [...g.querySelectorAll<HTMLButtonElement>('button')];
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['맨눈', '쌍안경', '망원경']);
    for (const b of buttons) {
      expect(b.type).toBe('button');
      expect(b.classList.contains('ctl-btn')).toBe(true); // 44px 이상, 초점 표시
      expect(b.textContent).toBe(''); // 그림뿐: 글자는 aria-label
      const svg = b.querySelector('svg')!;
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.querySelector('text, title')).toBeNull();
    }
    expect(pressed()).toEqual([['맨눈', 'true'], ['쌍안경', 'false'], ['망원경', 'false']]);
    // 기존 장비 단추는 그대로 있다
    expect(document.querySelector('.ctl-equipment')!.getAttribute('aria-label')).toBe('장비: 맨눈');
  });

  test('the tools follow the city and equipment buttons, before the date (DOM, tab and wrap order)', () => {
    // 568×320 측정(2026-11-27): 도시+장비(118px) 다음에 도구(140px)가 오면 한 줄에 들고, 날짜(207px)는 둘째 줄로 접힌다.
    const row = document.querySelector('.ctl-top-left .ctl-row')!;
    expect([...row.children].map((c) => c.className.split(' ')[0])).toEqual(['ctl-placerow', 'ctl-tools', 'ctl-btn']);
    expect(row.children[2].classList.contains('ctl-date')).toBe(true);
  });

  test('low screens: the top left panel leaves room for the two-column top right panel (216px + 8px gap)', async () => {
    // Vitest 는 CSS 를 빈 글로 바꾸므로 파일을 직접 읽는다.
    const fs = (await import(/* @vite-ignore */ 'node:fs' as string)) as { readFileSync(p: string, enc: string): string };
    const css = fs.readFileSync('src/ui/controls.css', 'utf8');
    const i = css.indexOf('@media (max-height: 480px)');
    expect(i).toBeGreaterThanOrEqual(0);
    let depth = 0;
    let j = css.indexOf('{', i);
    const start = j;
    for (; j < css.length; j++) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}' && --depth === 0) break;
    }
    const media = css.slice(start, j);
    expect(/\.ctl-top-right\s*\{[^}]*width\s*:\s*216px/.exec(media)).not.toBeNull();
    const left = /\.ctl-top-left\s*\{([^}]*)\}/.exec(media);
    expect(left, 'a .ctl-top-left rule inside @media (max-height: 480px)').not.toBeNull();
    expect(left![1]).toMatch(/max-width\s*:\s*calc\(100vw - 16px - env\(safe-area-inset-left\) - env\(safe-area-inset-right\) - 224px\)/);
  });

  test('binoculars and naked eye set the equipment and the pressed icon follows', () => {
    click(tool('쌍안경'));
    expect(store.get().equipment).toEqual({ kind: 'binocular', binocularId: BINOCULARS[0].id });
    expect(pressed()).toEqual([['맨눈', 'false'], ['쌍안경', 'true'], ['망원경', 'false']]);
    click(tool('맨눈'));
    expect(store.get().equipment).toEqual(NAKED_EYE);
    expect(pressed()[0]).toEqual(['맨눈', 'true']);
    expect(onOpenEquipment).not.toHaveBeenCalled();
  });

  test('the telescope without one used before: the first scope with its first eyepiece', () => {
    click(tool('망원경'));
    const want = defaultEquipmentFor(SCOPES[0].id);
    expect(store.get().equipment).toEqual(want);
    expect(pressed()[2]).toEqual([`망원경: ${equipmentLabel(want)}`, 'true']);
  });

  test('the telescope comes back as the last one used while the app is open', () => {
    const used: Equipment = { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'xcel-lx-9mm' };
    store.setEquipment(used); // 가방에서 골랐다
    expect(tool('망원경').getAttribute('aria-label')).toBe(`망원경: ${equipmentLabel(used)}`);
    click(tool('맨눈'));
    expect(tool('망원경').getAttribute('aria-label')).toBe(`망원경: ${equipmentLabel(used)}`);
    expect(tool('망원경').getAttribute('aria-pressed')).toBe('false');
    click(tool('망원경'));
    expect(store.get().equipment).toEqual(used);
  });

  test('a saved telescope is the one the icon starts with', () => {
    controls.destroy();
    document.body.replaceChildren();
    const saved: Equipment = { kind: 'scope', scopeId: 'nexstar-5se', eyepieceId: 'nexstar-5se-25mm' };
    setup({ ...initialConditions(new Date('2026-11-20T03:00:00Z')), equipment: saved });
    expect(tool('망원경').getAttribute('aria-label')).toBe(`망원경: ${equipmentLabel(saved)}`);
    expect(tool('망원경').getAttribute('aria-pressed')).toBe('true');
    click(tool('쌍안경'));
    click(tool('망원경'));
    expect(store.get().equipment).toEqual(saved);
  });

  test('pressing the tool already chosen opens the equipment bag (the equipment button\'s path) and changes nothing', () => {
    click(tool('쌍안경'));
    const before = store.get().equipment;
    click(tool('쌍안경'));
    expect(onOpenEquipment).toHaveBeenCalledTimes(1);
    expect(store.get().equipment).toEqual(before);
    click(tool('맨눈'));
    click(tool('맨눈'));
    expect(onOpenEquipment).toHaveBeenCalledTimes(2);
  });

  test('pressing the chosen tool closes an open date picker first, like the equipment button', () => {
    click(byText('년'));
    expect(controls.datePickerOpen()).toBe(true);
    click(tool('맨눈'));
    expect(controls.datePickerOpen()).toBe(false);
    expect(onOpenEquipment).toHaveBeenCalledTimes(1);
  });
});

describe('intended wall time across a DST gap (New York)', () => {
  const ny = PLACES.find((p) => p.id === 'newyork')!;
  test('day steps return to 02:30 after the gap day', () => {
    setup({ place: ny, instant: localToInstant(ny.timeZone, { year: 2026, month: 3, day: 7, hour: 2, minute: 30 }) });
    click(byText('하루 ▶'));
    expect(local()).toEqual({ year: 2026, month: 3, day: 8, hour: 3, minute: 30 });
    click(byText('하루 ▶'));
    expect(local()).toEqual({ year: 2026, month: 3, day: 9, hour: 2, minute: 30 });
  });
  test('a slider time inside the gap is kept for the next day and for the date picker', () => {
    setup({ place: ny, instant: localToInstant(ny.timeZone, { year: 2026, month: 3, day: 8, hour: 12, minute: 0 }) });
    const slider = document.querySelector<HTMLInputElement>('input[type="range"]')!;
    slider.value = String(2 * 60 + 30);
    slider.dispatchEvent(new Event('input'));
    expect(local()).toEqual({ year: 2026, month: 3, day: 8, hour: 3, minute: 30 });
    click(byText('하루 ▶'));
    expect(local()).toEqual({ year: 2026, month: 3, day: 9, hour: 2, minute: 30 });
    click(byText('◀ 하루'));
    click(byText('◀ 하루'));
    expect(local()).toEqual({ year: 2026, month: 3, day: 7, hour: 2, minute: 30 });
    const day = document.querySelector<HTMLSelectElement>('select[data-unit="day"]')!;
    day.value = '8';
    day.dispatchEvent(new Event('change'));
    day.value = '10';
    day.dispatchEvent(new Event('change'));
    expect(local()).toEqual({ year: 2026, month: 3, day: 10, hour: 2, minute: 30 });
  });
  test('year playback across the gap keeps the wall time for later day steps', () => {
    setup({ place: ny, instant: localToInstant(ny.timeZone, { year: 2026, month: 3, day: 7, hour: 2, minute: 30 }) });
    click(byText('한 해 넘겨 보기'));
    frames.shift()!(0);
    frames.shift()!(250); // 하루: 03-08, 02:30 이 없어 03:30
    expect(local()).toEqual({ year: 2026, month: 3, day: 8, hour: 3, minute: 30 });
    click(byText('한 해 넘겨 보기')); // 멈춤
    click(byText('하루 ▶'));
    expect(local()).toEqual({ year: 2026, month: 3, day: 9, hour: 2, minute: 30 });
  });

  test('year playback started on the gap day uses the remembered wall time', () => {
    setup({ place: ny, instant: localToInstant(ny.timeZone, { year: 2026, month: 3, day: 7, hour: 2, minute: 30 }) });
    click(byText('하루 ▶')); // 03-08 03:30, 뜻한 시각은 02:30
    click(byText('한 해 넘겨 보기'));
    frames.shift()!(0);
    frames.shift()!(250);
    expect(local()).toEqual({ year: 2026, month: 3, day: 9, hour: 2, minute: 30 });
  });

  test('a time set by other means replaces the remembered wall time', () => {
    setup({ place: ny, instant: localToInstant(ny.timeZone, { year: 2026, month: 3, day: 7, hour: 2, minute: 30 }) });
    click(byText('하루 ▶')); // 03-08 03:30
    store.setInstant(localToInstant(ny.timeZone, { year: 2026, month: 3, day: 8, hour: 20, minute: 15 }));
    click(byText('하루 ▶'));
    expect(local()).toEqual({ year: 2026, month: 3, day: 9, hour: 20, minute: 15 });
  });
});

describe('daytime guidance', () => {
  test('appears when the Sun is up, and "밤으로 가기" moves to a dark instant and restarts adaptation', () => {
    setup();
    const guidance = document.querySelector<HTMLElement>('.ctl-guidance')!;
    expect(guidance.hidden).toBe(true); // 서울 21:00
    store.setInstant(new Date('2026-11-20T03:00:00Z')); // 서울 12:00
    expect(guidance.hidden).toBe(false);
    expect(guidance.textContent).toContain(DAY_GUIDANCE);
    click(byText('밤으로 가기'));
    const c = store.get();
    const alt = bodyState('sun', c.place, c.instant).horizontal.altDeg;
    expect(starVisibility(alt)).toBe(1);
    expect(scene.setAdaptation).toHaveBeenCalledWith(0);
    expect(guidance.hidden).toBe(true);
  });

  test('shows the polar-day copy and no button where the night never comes', () => {
    setup({ place: tromso, instant: new Date('2026-06-21T10:00:00Z') });
    const guidance = document.querySelector<HTMLElement>('.ctl-guidance')!;
    expect(guidance.hidden).toBe(false);
    expect(guidance.textContent).toContain(POLAR_DAY_GUIDANCE);
    expect(byText('밤으로 가기').hidden).toBe(true);
  });

  test('a partly dark night (Tromso 2026-04-20, Sun down to about -8.6 deg) offers the darkest instant', () => {
    setup({ place: tromso, instant: new Date('2026-04-20T10:00:00Z') }); // 현지 정오
    const guidance = document.querySelector<HTMLElement>('.ctl-guidance')!;
    expect(guidance.hidden).toBe(false);
    expect(guidance.textContent).toContain(DAY_GUIDANCE);
    expect(guidance.textContent).not.toContain(POLAR_DAY_GUIDANCE);
    const toNight = byText('밤으로 가기');
    expect(toNight.hidden).toBe(false);
    click(toNight);
    const c = store.get();
    expect(c.instant.getTime()).toBeGreaterThan(new Date('2026-04-20T10:00:00Z').getTime());
    const v = starVisibility(bodyState('sun', c.place, c.instant).horizontal.altDeg);
    expect(v).toBeGreaterThan(0.5);
    expect(v).toBeLessThan(1);
    expect(scene.setAdaptation).toHaveBeenCalledWith(0);
    expect(guidance.hidden).toBe(true);
  });

  test('a dark interval shorter than ten minutes is reached by "밤으로 가기" (Tromso 1933-09-06)', () => {
    setup({ place: tromso, instant: new Date('1933-09-06T10:49:00Z') });
    expect(byText('밤으로 가기').hidden).toBe(false);
    click(byText('밤으로 가기'));
    const c = store.get();
    expect(starVisibility(bodyState('sun', c.place, c.instant).horizontal.altDeg)).toBe(1);
  });

  test('stays outside every fading (.idle-fade) container so it is never dimmed', () => {
    setup({ place: PLACES[0], instant: new Date('2026-11-20T03:00:00Z') });
    const guidance = document.querySelector<HTMLElement>('.ctl-guidance')!;
    expect(guidance.hidden).toBe(false);
    expect(guidance.closest('.idle-fade')).toBeNull();
    expect(guidance.classList.contains('idle-fade')).toBe(false);
    expect(document.querySelector('.ctl-bottom')!.classList.contains('idle-fade')).toBe(true);
  });

  test('hidden while the map or the date picker is open, back when it closes', () => {
    setup({ place: PLACES[0], instant: new Date('2026-11-20T03:00:00Z') });
    const guidance = document.querySelector<HTMLElement>('.ctl-guidance')!;
    expect(guidance.hidden).toBe(false);
    mapIsOpen = true; // 지도 열기
    controls.syncMap();
    expect(guidance.hidden).toBe(true);
    mapIsOpen = false; // 닫기
    controls.syncMap();
    expect(guidance.hidden).toBe(false);
    click(document.querySelector('.ctl-date')!);
    expect(guidance.hidden).toBe(true);
    // 열린 채로 날짜가 바뀌어도(다시 그려도) 숨은 채로 있다.
    store.setInstant(new Date('2026-11-21T03:00:00Z'));
    expect(guidance.hidden).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(guidance.hidden).toBe(false);
  });

  test('sits in the same non-fading dock as the bottom panel, directly above it', () => {
    setup({ place: PLACES[0], instant: new Date('2026-11-20T03:00:00Z') });
    const guidance = document.querySelector<HTMLElement>('.ctl-guidance')!;
    const bottom = document.querySelector<HTMLElement>('.ctl-bottom')!;
    // 낮 안내는 받침의 위 칸에 "망원경 보기" 줄과 함께 있고, 위 칸 바로 아래가 아래 판이다(비어 있으면 CSS 가 숨긴다)
    const upper = guidance.parentElement!;
    expect(upper.classList.contains('ctl-dock-upper')).toBe(true);
    const dock = upper.parentElement!;
    expect(dock.classList.contains('ctl-dock')).toBe(true);
    expect(bottom.parentElement).toBe(dock);
    expect(guidance.nextElementSibling!.classList.contains('ctl-dock-row')).toBe(true);
    expect(upper.nextElementSibling).toBe(bottom);
    for (const el of document.querySelectorAll('.idle-fade')) expect(el.contains(guidance)).toBe(false);
    expect(dock.closest('.idle-fade')).toBeNull();
  });

  test('re-rendering does not rewrite an unchanged message', () => {
    setup({ place: PLACES[0], instant: new Date('2026-11-20T03:00:00Z') });
    const text = document.querySelector('.ctl-guidance-text')!;
    const node = text.firstChild;
    store.setInstant(new Date('2026-11-20T03:05:00Z'));
    expect(text.firstChild).toBe(node);
    expect(text.textContent).toBe(DAY_GUIDANCE);
  });

  test('hidden while playback runs', () => {
    setup({ place: PLACES[0], instant: new Date('2026-11-20T03:00:00Z') });
    const guidance = document.querySelector<HTMLElement>('.ctl-guidance')!;
    expect(guidance.hidden).toBe(false);
    click(byText('하룻밤 흘려보내기'));
    expect(guidance.hidden).toBe(true);
  });
});

describe('playback buttons', () => {
  beforeEach(() => setup());

  test('start, run on frames, stop by pressing again; other mode replaces', () => {
    const night = byText('하룻밤 흘려보내기');
    const year = byText('한 해 넘겨 보기');
    click(night);
    expect(night.getAttribute('aria-pressed')).toBe('true');
    const t0 = store.get().instant.getTime();
    frames.shift()!(1000);
    frames.shift()!(2000);
    expect(store.get().instant.getTime()).toBeGreaterThan(t0);
    click(year);
    expect(night.getAttribute('aria-pressed')).toBe('false');
    expect(year.getAttribute('aria-pressed')).toBe('true');
    click(year);
    expect(year.getAttribute('aria-pressed')).toBe('false');
    expect(document.querySelector('.ctl-bottom')!.classList.contains('is-playing')).toBe(false);
  });

  test('manual changes stop playback', () => {
    const night = byText('하룻밤 흘려보내기');
    click(night);
    click(byText('하루 ▶'));
    expect(night.getAttribute('aria-pressed')).toBe('false');
  });

  test('year playback stops at the very end of the range (2100-12-31 23:59)', () => {
    store.setInstant(new Date('2100-12-30T12:00:00Z'));
    expect(local().hour).toBe(21);
    click(byText('한 해 넘겨 보기'));
    let last = 0;
    for (let i = 0; i < 40 && frames.length; i++) frames.shift()!((last += 250));
    expect(byText('한 해 넘겨 보기').getAttribute('aria-pressed')).toBe('false');
    expect(local()).toMatchObject({ year: 2100, month: 12, day: 31, hour: 23, minute: 59 });
  });

  test('year playback keeps the local hour and minute while the date moves forward', () => {
    store.setInstant(new Date('2026-11-20T12:34:00Z')); // 서울 21:34
    const before = local();
    click(byText('한 해 넘겨 보기'));
    frames.shift()!(0);
    frames.shift()!(250);
    frames.shift()!(500);
    frames.shift()!(750);
    frames.shift()!(1000); // 합쳐 1초 = 4일
    const after = local();
    expect(after.hour).toBe(before.hour);
    expect(after.minute).toBe(before.minute);
    expect(Date.UTC(after.year, after.month - 1, after.day)).toBeGreaterThan(Date.UTC(before.year, before.month - 1, before.day));
  });

  test('a huge frame gap advances no more than the 250 ms cap', () => {
    click(byText('하룻밤 흘려보내기'));
    const t0 = store.get().instant.getTime();
    frames.shift()!(1000); // 첫 프레임은 기준만 잡는다
    expect(store.get().instant.getTime()).toBe(t0);
    frames.shift()!(61_000); // 60초 틈
    const advanced = store.get().instant.getTime() - t0;
    expect(advanced).toBeGreaterThan(0);
    expect(advanced).toBeLessThanOrEqual(Math.round((250 * NIGHT_SKY_MS_PER_REAL_SECOND) / 1000));
  });

  test('moving the slider and choosing a date each stop playback', () => {
    const night = byText('하룻밤 흘려보내기');
    click(night);
    const slider = document.querySelector<HTMLInputElement>('input[type="range"]')!;
    slider.value = '600';
    slider.dispatchEvent(new Event('input'));
    expect(night.getAttribute('aria-pressed')).toBe('false');
    click(night);
    expect(night.getAttribute('aria-pressed')).toBe('true');
    const day = document.querySelector<HTMLSelectElement>('select[data-unit="day"]')!;
    day.value = '3';
    day.dispatchEvent(new Event('change'));
    expect(night.getAttribute('aria-pressed')).toBe('false');
  });
});

describe('controls: compact bottom panel', () => {
  beforeEach(() => setup());
  const STEP_TEXTS = ['◀ 하루', '하루 ▶', '◀ 한 달', '한 달 ▶', '◀ 계절', '계절 ▶'];
  const bottom = () => document.querySelector<HTMLElement>('.ctl-bottom')!;

  test('setCompact(true) hides the six date-step buttons and keeps the slider, "지금" and the playback buttons', () => {
    controls.setCompact(true);
    expect(bottom().classList.contains('is-compact')).toBe(true);
    const steps = document.querySelector<HTMLElement>('.ctl-steps')!;
    expect(steps.hidden).toBe(true);
    for (const t of STEP_TEXTS) expect(steps.contains(byText(t))).toBe(true);
    expect(steps.querySelectorAll('button')).toHaveLength(6);
    for (const t of ['지금', '하룻밤 흘려보내기', '한 해 넘겨 보기']) expect(steps.contains(byText(t))).toBe(false);
    expect(bottom().querySelector<HTMLElement>('.ctl-slider')).not.toBeNull();
    expect(byText('지금').closest('[hidden]')).toBeNull();
    expect(byText('하룻밤 흘려보내기').closest('[hidden]')).toBeNull();
    expect(bottom().querySelector('.ctl-slider')!.closest('[hidden]')).toBeNull();
  });

  test('setCompact(false) shows them again', () => {
    controls.setCompact(true);
    controls.setCompact(false);
    expect(bottom().classList.contains('is-compact')).toBe(false);
    expect(document.querySelector<HTMLElement>('.ctl-steps')!.hidden).toBe(false);
  });
});

describe('controls hooks (options, playback lock)', () => {
  beforeEach(() => setup());

  test('options() returns the current options as a copy', () => {
    openMenu();
    expect(controls.options()).toEqual({ lines: true, names: true, art: false });
    click(byText('별자리 이름'));
    expect(controls.options()).toEqual({ lines: true, names: false, art: false });
    controls.options().lines = false;
    expect(controls.options().lines).toBe(true);
  });
  test('setOptions updates the scene and every aria-pressed, and the next click toggles from the new value', () => {
    controls.setOptions({ lines: false, names: true, art: false });
    openMenu(); // 메뉴는 열릴 때 options() 를 읽어 눌림을 맞춘다
    const lines = byText('별자리 선');
    const names = byText('별자리 이름');
    expect(scene.setOptions).toHaveBeenLastCalledWith({ lines: false, names: true, art: false });
    expect(lines.getAttribute('aria-pressed')).toBe('false');
    expect(names.getAttribute('aria-pressed')).toBe('true');
    expect(controls.options()).toEqual({ lines: false, names: true, art: false });
    click(names);
    expect(scene.setOptions).toHaveBeenLastCalledWith({ lines: false, names: false, art: false });
    expect(names.getAttribute('aria-pressed')).toBe('false');
    click(lines);
    expect(scene.setOptions).toHaveBeenLastCalledWith({ lines: true, names: false, art: false });
  });
  test('setPlaybackLocked stops running playback and disables both buttons; clicks do nothing', () => {
    const night = byText('하룻밤 흘려보내기');
    const year = byText('한 해 넘겨 보기');
    click(night);
    expect(night.getAttribute('aria-pressed')).toBe('true');
    controls.setPlaybackLocked(true);
    expect(night.getAttribute('aria-pressed')).toBe('false');
    expect(night.getAttribute('aria-disabled')).toBe('true');
    expect(year.getAttribute('aria-disabled')).toBe('true');
    click(night);
    click(year);
    expect(night.getAttribute('aria-pressed')).toBe('false');
    expect(year.getAttribute('aria-pressed')).toBe('false');
  });
  test('Space and Enter on a locked playback button do nothing', () => {
    const night = byText('하룻밤 흘려보내기');
    controls.setPlaybackLocked(true);
    for (const key of [' ', 'Enter']) {
      night.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      night.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));
      click(night); // 브라우저는 키보드 활성화를 click 으로 바꿔 보낸다
    }
    expect(night.getAttribute('aria-pressed')).toBe('false');
  });
  test('unlock removes aria-disabled and does not resume playback; locking again works; other controls keep working', () => {
    const night = byText('하룻밤 흘려보내기');
    click(night);
    controls.setPlaybackLocked(true);
    controls.setPlaybackLocked(false);
    expect(night.hasAttribute('aria-disabled')).toBe(false);
    expect(byText('한 해 넘겨 보기').hasAttribute('aria-disabled')).toBe(false);
    expect(night.getAttribute('aria-pressed')).toBe('false');
    click(night);
    expect(night.getAttribute('aria-pressed')).toBe('true');
    controls.setPlaybackLocked(true);
    expect(night.getAttribute('aria-pressed')).toBe('false');
    expect(night.getAttribute('aria-disabled')).toBe('true');
    const before = store.get().instant.getTime();
    click(byText('하루 ▶'));
    expect(store.get().instant.getTime()).toBeGreaterThan(before);
    store.setInstant(new Date('2026-01-01T00:00:00Z'));
    click(byText('지금'));
    expect(store.get().instant.getTime()).not.toBe(new Date('2026-01-01T00:00:00Z').getTime());
  });
});

describe('controls options: 그림(art)', () => {
  beforeEach(() => setup());

  test('처음에는 기본값(선 켬, 이름 켬, 그림 끔)', () => {
    expect(controls.options()).toStrictEqual({ lines: true, names: true, art: false });
  });
  test('setOptions 의 art 가 options() 와 장면에 닿고, 다음 art: false 가 끈다', () => {
    controls.setOptions({ lines: true, names: true, art: true });
    expect(controls.options()).toStrictEqual({ lines: true, names: true, art: true });
    expect(scene.setOptions).toHaveBeenLastCalledWith({ lines: true, names: true, art: true });
    controls.setOptions({ lines: false, names: true, art: false });
    expect(controls.options()).toStrictEqual({ lines: false, names: true, art: false });
    expect(scene.setOptions).toHaveBeenLastCalledWith({ lines: false, names: true, art: false });
  });
});
