// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PLACES } from '../data/places';
import type { Equipment } from '../optics/equipment';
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

describe('equipment bag: pick mode (task 15A)', () => {
  const SCOPE_70: Equipment = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' };
  const SCOPE_203: Equipment = { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'starsense-8-25mm' };
  let onPick: ReturnType<typeof vi.fn<(e: Equipment) => string | void>>;
  let onCancel: ReturnType<typeof vi.fn<() => void>>;
  let setSpy: ReturnType<typeof vi.spyOn>;
  const startPick = (initial: Equipment = SCOPE_70): void => {
    bag.pick({ initial, title: '비교할 장비를 골라 봐.', confirmText: '이 장비와 비교', onPick, onCancel });
  };
  const confirmBtn = () => root().querySelector<HTMLButtonElement>('.eb-confirm')!;
  const pressed = () => [...root().querySelectorAll('.eb-item')].map((b) => b.getAttribute('aria-pressed'));
  const notice = () => root().querySelector('.eb-notice')!;
  beforeEach(() => {
    onPick = vi.fn<(e: Equipment) => string | void>();
    onCancel = vi.fn<() => void>();
    store.setEquipment(SCOPE_70);
    setSpy = vi.spyOn(store, 'setEquipment');
  });

  test('opens with the title, the confirm button and the initial selection', () => {
    startPick();
    expect(bag.isOpen()).toBe(true);
    expect(root().hidden).toBe(false);
    expect(root().textContent).toContain('비교할 장비를 골라 봐.');
    expect(root().getAttribute('aria-label')).toBe('비교할 장비를 골라 봐.');
    expect(confirmBtn().hidden).toBe(false);
    expect(confirmBtn().classList.contains('ctl-btn')).toBe(true);
    expect(root().querySelector('.eb-scroll')!.contains(confirmBtn())).toBe(false);
    expect(pressed()).toEqual(['false', 'false', 'true', 'false', 'false', 'false']);
    expect(btn('20mm · 45배').getAttribute('aria-pressed')).toBe('true');
    expect(overlays.isOpen('equipment-bag')).toBe(true);
  });

  test('normal mode has no title, no confirm button and no notice text', () => {
    bag.open();
    expect(root().getAttribute('aria-label')).toBe('장비 가방');
    expect(confirmBtn().hidden).toBe(true);
    expect(root().querySelector<HTMLElement>('.eb-title')!.hidden).toBe(true);
    expect(notice().textContent).toBe('');
  });

  test('pressing a scope selects it and shows its eyepieces; it does not confirm and does not touch the store', () => {
    startPick({ kind: 'eye' });
    click(btn('203mm 반사 망원경'));
    expect(onPick).not.toHaveBeenCalled();
    expect(setSpy).not.toHaveBeenCalled();
    expect(store.get().equipment).toEqual(SCOPE_70);
    expect(eyepieceTexts()).toEqual(['25mm · 48배', 'X-Cel LX 9mm · 133배']);
    expect(pressed()).toEqual(['false', 'false', 'false', 'false', 'true', 'false']);
    expect(root().hidden).toBe(false);
  });

  test('scope, then eyepiece, then confirm gives that scope and eyepiece, once, and closes', () => {
    startPick();
    click(btn('203mm 반사 망원경'));
    click(btn('X-Cel LX 9mm · 133배'));
    click(confirmBtn());
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith({ kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'xcel-lx-9mm' });
    expect(onCancel).not.toHaveBeenCalled();
    expect(setSpy).not.toHaveBeenCalled();
    expect(store.get().equipment).toEqual(SCOPE_70);
    expect(bag.isOpen()).toBe(false);
    expect(overlays.isOpen('equipment-bag')).toBe(false);
  });

  test('pressing the naked eye or the binocular selects it and removes the eyepiece row', () => {
    startPick();
    click(btn('쌍안경'));
    expect(eyepieceTexts()).toEqual([]);
    click(confirmBtn());
    expect(onPick).toHaveBeenLastCalledWith({ kind: 'binocular', binocularId: 'cometron-7x50' });
    startPick();
    click(btn('맨눈'));
    click(confirmBtn());
    expect(onPick).toHaveBeenLastCalledWith({ kind: 'eye' });
    expect(setSpy).not.toHaveBeenCalled();
  });

  test('pressing the already selected scope keeps its eyepiece', () => {
    startPick({ kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-10mm' });
    click(btn('70mm 굴절 망원경'));
    click(confirmBtn());
    expect(onPick).toHaveBeenCalledWith({ kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-10mm' });
  });

  test('the store changing while picking does not change the selection', () => {
    startPick();
    store.setEquipment({ kind: 'eye' });
    expect(pressed()).toEqual(['false', 'false', 'true', 'false', 'false', 'false']);
    click(confirmBtn());
    expect(onPick).toHaveBeenCalledWith(SCOPE_70);
  });

  test('"닫기" cancels once and returns focus to the anchor; onPick is not called', () => {
    startPick();
    click(btn('닫기'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onPick).not.toHaveBeenCalled();
    expect(bag.isOpen()).toBe(false);
    expect(document.activeElement).toBe(anchor);
  });

  test('returnFocus, when given, receives the focus after a user close', () => {
    const other = document.createElement('button');
    document.body.append(other);
    bag.pick({ initial: SCOPE_70, title: 't', confirmText: 'c', onPick, onCancel, returnFocus: () => other });
    escape();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(other);
  });

  test('Escape cancels once', () => {
    startPick();
    escape();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onPick).not.toHaveBeenCalled();
    escape();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  test('being replaced by a screen cancels once and does not move focus', () => {
    startPick();
    const other = document.createElement('button');
    document.body.append(other);
    other.focus();
    overlays.register('some-screen', 'screen', () => {}).opened();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onPick).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(other);
  });

  test('a modal opening cancels once', () => {
    startPick();
    overlays.register('some-modal', 'modal', () => {}).opened();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onPick).not.toHaveBeenCalled();
  });

  test('closing by the coordinator while onPick runs (a screen opens) is not a cancel', () => {
    const screen = overlays.register('cmp-screen', 'screen', () => {});
    onPick.mockImplementation(() => void screen.opened());
    startPick();
    click(confirmBtn());
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
    expect(bag.isOpen()).toBe(false);
  });

  test('onPick returning a string shows it in a status line, keeps the sheet open and the session alive', () => {
    onPick.mockReturnValueOnce('다른 장비를 골라야 비교할 수 있어.');
    startPick();
    click(confirmBtn());
    expect(notice().textContent).toBe('다른 장비를 골라야 비교할 수 있어.');
    expect(notice().closest('[role="status"]')).not.toBeNull();
    expect(bag.isOpen()).toBe(true);
    expect(onCancel).not.toHaveBeenCalled();
    click(btn('203mm 반사 망원경')); // 다시 고르면 알림은 사라진다
    expect(notice().textContent).toBe('');
    click(confirmBtn());
    expect(onPick).toHaveBeenCalledTimes(2);
    expect(onPick).toHaveBeenLastCalledWith(SCOPE_203);
    expect(bag.isOpen()).toBe(false);
    expect(onCancel).not.toHaveBeenCalled();
  });

  test('after a refusal, closing still cancels exactly once', () => {
    onPick.mockReturnValueOnce('안 돼.');
    startPick();
    click(confirmBtn());
    escape();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  test('a second pick while one is open cancels the first, then opens the second', () => {
    const onPick2 = vi.fn<(e: Equipment) => string | void>();
    const onCancel2 = vi.fn<() => void>();
    startPick();
    click(btn('203mm 반사 망원경'));
    bag.pick({ initial: { kind: 'eye' }, title: '둘째', confirmText: '둘째 확인', onPick: onPick2, onCancel: onCancel2 });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCancel2).not.toHaveBeenCalled();
    expect(bag.isOpen()).toBe(true);
    expect(root().textContent).toContain('둘째');
    expect(pressed()).toEqual(['true', 'false', 'false', 'false', 'false', 'false']);
    click(confirmBtn());
    expect(onPick2).toHaveBeenCalledWith({ kind: 'eye' });
    expect(onPick).not.toHaveBeenCalled();
    expect(onCancel2).not.toHaveBeenCalled();
  });

  test('normal mode after a pick session sets the store again and has no pick leftovers', () => {
    startPick();
    click(btn('203mm 반사 망원경'));
    click(confirmBtn());
    expect(setSpy).not.toHaveBeenCalled();
    bag.open();
    expect(confirmBtn().hidden).toBe(true);
    expect(root().querySelector<HTMLElement>('.eb-title')!.hidden).toBe(true);
    expect(pressed()).toEqual(['false', 'false', 'true', 'false', 'false', 'false']); // 저장된 장비(70mm)
    click(btn('203mm 반사 망원경'));
    expect(setSpy).toHaveBeenCalledTimes(1);
    expect(store.get().equipment).toEqual(SCOPE_203);
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  test('after cancelling, the normal mode also works', () => {
    startPick();
    escape();
    bag.open();
    click(btn('쌍안경'));
    expect(store.get().equipment).toEqual({ kind: 'binocular', binocularId: 'cometron-7x50' });
  });

  test('open() while a pick session is running ends it as a cancel and shows the normal mode', () => {
    startPick();
    bag.open();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(confirmBtn().hidden).toBe(true);
    click(btn('쌍안경'));
    expect(store.get().equipment).toEqual({ kind: 'binocular', binocularId: 'cometron-7x50' });
  });

  test('a pick started inside onPick is a proper new session: the confirmed one gets only onPick', () => {
    const onPick2 = vi.fn<(e: Equipment) => string | void>();
    const onCancel2 = vi.fn<() => void>();
    onPick.mockImplementation(() => {
      bag.pick({ initial: { kind: 'eye' }, title: '둘째', confirmText: '둘째 확인', onPick: onPick2, onCancel: onCancel2 });
    });
    startPick();
    click(confirmBtn());
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
    expect(bag.isOpen()).toBe(true);
    expect(root().textContent).toContain('둘째');
    expect(confirmBtn().hidden).toBe(false);
    expect(onCancel2).not.toHaveBeenCalled();
    click(confirmBtn());
    expect(onPick2).toHaveBeenCalledWith({ kind: 'eye' });
    expect(onCancel2).not.toHaveBeenCalled();
    expect(bag.isOpen()).toBe(false);
  });

  test('the pick sheet has the is-pick class only while picking', () => {
    bag.open();
    expect(root().classList.contains('is-pick')).toBe(false);
    startPick();
    expect(root().classList.contains('is-pick')).toBe(true);
    escape();
    bag.open();
    expect(root().classList.contains('is-pick')).toBe(false);
  });

  test('destroy while picking cancels once', () => {
    startPick();
    bag.destroy();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
