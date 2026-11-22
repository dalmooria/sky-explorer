// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { SkyOptions } from '../sky/sky-options';
import { createMenuSheet, type MenuSheet } from './menu-sheet';
import { createOverlays, type Overlays } from './overlays';

let overlays: Overlays;
let menu: MenuSheet;
let opts: SkyOptions;
let auto: boolean;
let trigger: HTMLButtonElement;
const cb = { onJournal: vi.fn(), onSkyCompare: vi.fn(), onMission: vi.fn(), onSources: vi.fn() };
const controls = { options: () => ({ ...opts }), setOptions: vi.fn((o: SkyOptions) => void (opts = { ...o })) };
const autoSkyView = { get: () => auto, set: vi.fn((on: boolean) => void (auto = on)) };

beforeEach(() => {
  opts = { lines: true, names: false, art: false };
  auto = true;
  vi.clearAllMocks();
  trigger = document.createElement('button');
  trigger.textContent = '메뉴';
  document.body.append(trigger);
  overlays = createOverlays({ container: document.body, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
  menu = createMenuSheet({ container: document.body, overlays, controls, autoSkyView, ...cb, returnFocus: () => trigger.focus() });
});
afterEach(() => {
  menu.destroy();
  overlays.destroy();
  document.body.replaceChildren();
});

const root = () => document.querySelector<HTMLElement>('.menu-sheet')!;
const btn = (text: string) => [...root().querySelectorAll('button')].find((b) => b.textContent === text)!;
const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

describe('menu sheet', () => {
  test('is hidden until opened, is a dialog titled "메뉴", and registers as a sheet', () => {
    expect(root().hidden).toBe(true);
    expect(menu.isOpen()).toBe(false);
    menu.open();
    expect(root().hidden).toBe(false);
    expect(menu.isOpen()).toBe(true);
    expect(root().getAttribute('role')).toBe('dialog');
    expect(root().getAttribute('aria-label')).toBe('메뉴');
    expect(root().querySelector('h2')!.textContent).toBe('메뉴');
    expect(overlays.isOpen('menu-sheet')).toBe(true);
    expect(overlays.anyScreenOpen()).toBe(false);
  });

  test('items from top to bottom: 도감, 하늘 비교, 미션, 자료 출처, separator, four toggles, 닫기; every button is a ctl-btn', () => {
    menu.open();
    const kids = [...root().querySelectorAll('.ms-scroll > *, .ms-actions > *')];
    expect(kids.map((k) => (k.tagName === 'BUTTON' ? k.textContent : k.tagName === 'HR' ? '---' : k.tagName))).toEqual(['도감', '하늘 비교', '미션', '자료 출처', '---', '별자리 선', '별자리 이름', '별자리 그림', '올려다보면 하늘 보기', '닫기']);
    for (const b of root().querySelectorAll('button')) expect(b.classList.contains('ctl-btn')).toBe(true);
    expect(btn('닫기').closest('.ms-scroll')).toBeNull(); // 닫기는 스크롤 바깥
  });

  test('toggles reflect the current options and the auto setting, also after they changed elsewhere', () => {
    menu.open();
    expect(btn('별자리 선').getAttribute('aria-pressed')).toBe('true');
    expect(btn('별자리 이름').getAttribute('aria-pressed')).toBe('false');
    expect(btn('올려다보면 하늘 보기').getAttribute('aria-pressed')).toBe('true');
    menu.close();
    opts = { lines: false, names: true, art: false }; // 다른 곳에서 setOptions
    auto = false;
    menu.open();
    expect(btn('별자리 선').getAttribute('aria-pressed')).toBe('false');
    expect(btn('별자리 이름').getAttribute('aria-pressed')).toBe('true');
    expect(btn('올려다보면 하늘 보기').getAttribute('aria-pressed')).toBe('false');
  });

  test('the toggles 별자리 이름, 별자리 선 and 올려다보면 하늘 보기 act like before (별자리 그림 is tested below), update their pressed state and do not close the menu', () => {
    menu.open();
    click(btn('별자리 이름'));
    expect(controls.setOptions).toHaveBeenLastCalledWith({ lines: true, names: true, art: false });
    expect(btn('별자리 이름').getAttribute('aria-pressed')).toBe('true');
    click(btn('별자리 선'));
    expect(controls.setOptions).toHaveBeenLastCalledWith({ lines: false, names: true, art: false });
    expect(btn('별자리 선').getAttribute('aria-pressed')).toBe('false');
    click(btn('올려다보면 하늘 보기'));
    expect(autoSkyView.set).toHaveBeenLastCalledWith(false);
    expect(btn('올려다보면 하늘 보기').getAttribute('aria-pressed')).toBe('false');
    click(btn('올려다보면 하늘 보기'));
    expect(autoSkyView.set).toHaveBeenLastCalledWith(true);
    expect(menu.isOpen()).toBe(true);
  });

  test.each([
    ['도감', 'onJournal'],
    ['하늘 비교', 'onSkyCompare'],
    ['미션', 'onMission'],
    ['자료 출처', 'onSources'],
  ] as const)('"%s" closes the menu first, then calls %s once', (text, name) => {
    menu.open();
    let openWhenCalled: boolean | null = null;
    cb[name].mockImplementationOnce(() => void (openWhenCalled = menu.isOpen() || overlays.isOpen('menu-sheet')));
    click(btn(text));
    expect(cb[name]).toHaveBeenCalledTimes(1);
    expect(openWhenCalled).toBe(false);
    expect(menu.isOpen()).toBe(false);
    expect(root().hidden).toBe(true);
    for (const other of ['onJournal', 'onSkyCompare', 'onMission', 'onSources'] as const) if (other !== name) expect(cb[other]).not.toHaveBeenCalled();
  });

  test('a second click on the same item after the menu closed does not call the callback again', () => {
    menu.open();
    const b = btn('도감');
    click(b);
    click(b);
    expect(cb.onJournal).toHaveBeenCalledTimes(1);
  });

  test('"닫기" and Escape close it and focus returns to the trigger', () => {
    menu.open();
    click(btn('닫기'));
    expect(menu.isOpen()).toBe(false);
    expect(document.activeElement).toBe(trigger);
    menu.open();
    expect(document.activeElement).not.toBe(trigger);
    escape();
    expect(menu.isOpen()).toBe(false);
    expect(root().hidden).toBe(true);
    expect(overlays.isOpen('menu-sheet')).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  test('closed by a parent change (a screen opens) it does not move focus', () => {
    const screen = overlays.register('s', 'screen', () => {});
    menu.open();
    const other = document.createElement('button');
    document.body.append(other);
    other.focus();
    screen.opened();
    expect(menu.isOpen()).toBe(false);
    expect(document.activeElement).toBe(other);
  });

  test('open twice keeps one open state; close while closed does nothing', () => {
    menu.close();
    expect(cb.onJournal).not.toHaveBeenCalled();
    menu.open();
    menu.open();
    menu.close();
    expect(overlays.isOpen('menu-sheet')).toBe(false);
  });

  test('buttons keep their nodes when the menu reopens', () => {
    menu.open();
    const a = btn('별자리 선');
    menu.close();
    menu.open();
    expect(btn('별자리 선')).toBe(a);
  });

  test('destroy removes the element', () => {
    menu.open();
    menu.destroy();
    expect(document.querySelector('.menu-sheet')).toBeNull();
    expect(overlays.isOpen('menu-sheet')).toBe(false);
  });
});

describe('menu sheet: 별자리 그림', () => {
  test('"별자리 이름" 바로 다음에 있는 눌림 버튼이다', () => {
    menu.open();
    const texts = [...root().querySelectorAll('.ms-scroll > button')].map((b) => b.textContent);
    expect(texts.indexOf('별자리 그림')).toBe(texts.indexOf('별자리 이름') + 1);
    const b = btn('별자리 그림');
    expect(b.classList.contains('ctl-btn')).toBe(true);
    expect(b.classList.contains('ctl-toggle')).toBe(true);
    expect(b.getAttribute('aria-pressed')).toBe('false');
  });
  test('누르면 art 만 바뀌고 aria-pressed 가 따르며 메뉴는 닫히지 않는다', () => {
    opts = { lines: false, names: true, art: false };
    menu.open();
    click(btn('별자리 그림'));
    expect(controls.setOptions).toHaveBeenLastCalledWith({ lines: false, names: true, art: true });
    expect(btn('별자리 그림').getAttribute('aria-pressed')).toBe('true');
    expect(menu.isOpen()).toBe(true);
    click(btn('별자리 그림'));
    expect(controls.setOptions).toHaveBeenLastCalledWith({ lines: false, names: true, art: false });
    expect(btn('별자리 그림').getAttribute('aria-pressed')).toBe('false');
    expect(controls.setOptions).toHaveBeenCalledTimes(2);
    expect(autoSkyView.set).not.toHaveBeenCalled();
  });
  test('다른 곳에서 켠 그림을 열 때 맞춘다', () => {
    opts = { lines: true, names: true, art: true };
    menu.open();
    expect(btn('별자리 그림').getAttribute('aria-pressed')).toBe('true');
  });
});
