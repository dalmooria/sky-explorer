// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { PLACES } from '../data/places';
import { createConditionStore, type ConditionStore } from '../state/conditions';
import { createEquipmentBag, type EquipmentBag } from './equipment-bag';
import { createOverlays, type Overlays } from './overlays';

let store: ConditionStore;
let overlays: Overlays;
let bag: EquipmentBag;
let anchor: HTMLButtonElement;

beforeEach(() => {
  store = createConditionStore({ place: PLACES[0], instant: new Date('2026-11-20T12:00:00Z') });
  overlays = createOverlays({ container: document.body, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
  anchor = document.createElement('button');
  anchor.className = 'ctl-equipment';
  document.body.append(anchor);
  bag = createEquipmentBag({ container: document.body, store, overlays, anchor: () => anchor });
});
afterEach(() => {
  bag.destroy();
  overlays.destroy();
  document.body.replaceChildren();
});

const root = () => document.querySelector<HTMLElement>('.equipment-bag')!;
const btn = (text: string) => [...root().querySelectorAll('button')].find((b) => (b.querySelector('.eb-name')?.textContent ?? b.textContent) === text)!;
const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
const eyepieceTexts = () => [...root().querySelectorAll('.eb-eyepieces button')].map((b) => b.textContent);

describe('equipment bag', () => {
  test('is hidden until opened, and registers as a sheet', () => {
    expect(root().hidden).toBe(true);
    expect(bag.isOpen()).toBe(false);
    bag.open();
    expect(root().hidden).toBe(false);
    expect(overlays.isOpen('equipment-bag')).toBe(true);
    expect(overlays.anyScreenOpen()).toBe(false);
  });

  test('lists six equipment buttons with one-line descriptions; the current one is pressed', () => {
    bag.open();
    const rows = [...root().querySelectorAll<HTMLButtonElement>('.eb-item')];
    expect(rows.map((r) => r.querySelector('.eb-name')!.textContent)).toEqual(['맨눈', '쌍안경', '70mm 굴절 망원경', '130mm 반사 망원경', '203mm 반사 망원경', '125mm 복합 망원경']);
    expect(rows.map((r) => r.querySelector('.eb-desc')!.textContent)).toEqual([
      '아무 장비 없이 눈으로 봐.',
      '렌즈 지름 50mm, 7배로 넓게 보여.',
      '렌즈 지름 70mm 굴절 망원경',
      '거울 지름 130mm 반사 망원경',
      '거울 지름 203mm 반사 망원경',
      '거울 지름 125mm 복합 망원경',
    ]);
    expect(rows.every((r) => r.classList.contains('ctl-btn'))).toBe(true);
    expect(rows.map((r) => r.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false', 'false', 'false']);
  });

  test('the list scrolls inside a region and the close button is outside it', () => {
    bag.open();
    const scroll = root().querySelector('.eb-scroll')!;
    expect(scroll.querySelectorAll('.eb-item').length).toBe(6);
    const close = btn('닫기');
    expect(scroll.contains(close)).toBe(false);
    expect(root().contains(close)).toBe(true);
    expect(close.classList.contains('ctl-btn')).toBe(true);
  });

  test('choosing a telescope sets its bundled lowest magnification and shows its eyepieces with magnification', () => {
    bag.open();
    expect(eyepieceTexts()).toEqual([]);
    click(btn('70mm 굴절 망원경'));
    expect(store.get().equipment).toEqual({ kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' });
    expect(eyepieceTexts()).toEqual(['20mm · 45배', '10mm · 90배', 'X-Cel LX 9mm · 100배']);
    expect(root().querySelector('.eb-eyepieces button[aria-pressed="true"]')!.textContent).toBe('20mm · 45배');
    expect(root().hidden).toBe(false); // 고른 뒤에도 열려 있다
  });

  test('choosing an eyepiece changes only the eyepiece', () => {
    bag.open();
    click(btn('70mm 굴절 망원경'));
    click(btn('X-Cel LX 9mm · 100배'));
    expect(store.get().equipment).toEqual({ kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'xcel-lx-9mm' });
    expect(btn('X-Cel LX 9mm · 100배').getAttribute('aria-pressed')).toBe('true');
    expect(btn('20mm · 45배').getAttribute('aria-pressed')).toBe('false');
  });

  test('choosing the naked eye or the binocular removes the eyepiece row', () => {
    bag.open();
    click(btn('70mm 굴절 망원경'));
    expect(eyepieceTexts().length).toBe(3);
    click(btn('쌍안경'));
    expect(store.get().equipment).toEqual({ kind: 'binocular', binocularId: 'cometron-7x50' });
    expect(eyepieceTexts()).toEqual([]);
    click(btn('70mm 굴절 망원경'));
    click(btn('맨눈'));
    expect(store.get().equipment).toEqual({ kind: 'eye' });
    expect(eyepieceTexts()).toEqual([]);
  });

  test('equipment buttons are stable nodes and follow the store', () => {
    bag.open();
    const before = [...root().querySelectorAll('.eb-item')];
    store.setEquipment({ kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-10mm' });
    expect([...root().querySelectorAll('.eb-item')]).toEqual(before);
    expect(before.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true', 'false', 'false', 'false']);
    expect(eyepieceTexts()).toEqual(['20mm · 45배', '10mm · 90배', 'X-Cel LX 9mm · 100배']);
    expect(btn('10mm · 90배').getAttribute('aria-pressed')).toBe('true');
    store.setEquipment({ kind: 'eye' });
    expect(eyepieceTexts()).toEqual([]);
  });

  test('the close button closes and returns focus to the anchor', () => {
    bag.open();
    click(btn('닫기'));
    expect(root().hidden).toBe(true);
    expect(bag.isOpen()).toBe(false);
    expect(overlays.isOpen('equipment-bag')).toBe(false);
    expect(document.activeElement).toBe(anchor);
  });

  test('Escape closes it (user) and returns focus; a parent close does not move focus', () => {
    bag.open();
    escape();
    expect(root().hidden).toBe(true);
    expect(document.activeElement).toBe(anchor);
    anchor.blur();
    bag.open();
    const other = document.createElement('button');
    document.body.append(other);
    other.focus();
    const handle = overlays.register('some-screen', 'screen', () => {});
    handle.opened(); // 열린 화면이 바뀌면 sheet 는 'parent' 로 닫힌다
    expect(root().hidden).toBe(true);
    expect(document.activeElement).toBe(other);
  });

  test.each([
    ['130mm 반사 망원경', ['25mm · 26배', '10mm · 65배', 'X-Cel LX 9mm · 72배']],
    ['203mm 반사 망원경', ['25mm · 48배', 'X-Cel LX 9mm · 133배']],
    ['125mm 복합 망원경', ['25mm · 50배', 'X-Cel LX 9mm · 139배']],
  ])('%s shows its eyepieces with magnification', (name, expected) => {
    bag.open();
    click(btn(name));
    expect(eyepieceTexts()).toEqual(expected);
  });

  test('every equipment row has a description', () => {
    bag.open();
    for (const d of root().querySelectorAll('.eb-desc')) expect(d.textContent).not.toBe('');
  });

  test('equipment changed while the bag is closed shows correctly when it opens', () => {
    store.setEquipment({ kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'starsense-130-10mm' });
    bag.open();
    expect([...root().querySelectorAll('.eb-item')].map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'false', 'true', 'false', 'false']);
    expect(eyepieceTexts()).toEqual(['25mm · 26배', '10mm · 65배', 'X-Cel LX 9mm · 72배']);
    expect(btn('10mm · 65배').getAttribute('aria-pressed')).toBe('true');
  });

  test('clicking telescope buttons keeps the six equipment nodes', () => {
    bag.open();
    const before = [...root().querySelectorAll('.eb-item')];
    click(btn('130mm 반사 망원경'));
    click(btn('203mm 반사 망원경'));
    click(btn('쌍안경'));
    expect([...root().querySelectorAll('.eb-item')]).toEqual(before);
    expect(before.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false', 'false', 'false', 'false']);
  });

  test('open can be called twice and destroy removes the sheet', () => {
    bag.open();
    bag.open();
    expect(bag.isOpen()).toBe(true);
    bag.destroy();
    expect(document.querySelector('.equipment-bag')).toBeNull();
  });
});
