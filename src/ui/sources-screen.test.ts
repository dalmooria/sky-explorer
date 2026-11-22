// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { NOTES_KO, SOURCES } from '../attribution/sources';
import { createOverlays, type Overlays } from './overlays';
import { createSourcesScreen, type SourcesScreen } from './sources-screen';

let overlays: Overlays;
let screen: SourcesScreen;
let trigger: HTMLButtonElement;

function make(excluded: number, shipped = 76) {
  screen = createSourcesScreen({ container: document.body, overlays, artCounts: { shipped: excluded > 0 ? shipped : 0, excluded }, returnFocus: () => trigger.focus() });
}
beforeEach(() => {
  trigger = document.createElement('button');
  trigger.textContent = '메뉴';
  document.body.append(trigger);
  overlays = createOverlays({ container: document.body, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
});
afterEach(() => {
  screen?.destroy();
  overlays.destroy();
  document.body.replaceChildren();
});

const root = () => document.querySelector<HTMLElement>('.sources-screen')!;
const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
const items = () => [...root().querySelectorAll<HTMLElement>('.ss-item')];
const detailBtn = (i: HTMLElement) => i.querySelector<HTMLButtonElement>('button.ss-more')!;

describe('sources screen', () => {
  test('is hidden until opened; a dialog titled "자료 출처", registered as a screen', () => {
    make(9);
    expect(root().hidden).toBe(true);
    screen.open();
    expect(root().hidden).toBe(false);
    expect(screen.isOpen()).toBe(true);
    expect(root().getAttribute('role')).toBe('dialog');
    expect(root().getAttribute('aria-label')).toBe('자료 출처');
    expect(root().querySelector('h2')!.textContent).toBe('자료 출처');
    expect(overlays.isOpen('sources-screen')).toBe(true);
    expect(overlays.anyScreenOpen()).toBe(true);
  });

  test('like the journal screen it asks the bottom panel to compact while open', () => {
    make(9);
    expect(overlays.needsCompactBottom()).toBe(false);
    screen.open();
    expect(overlays.needsCompactBottom()).toBe(true);
    screen.close();
    expect(overlays.needsCompactBottom()).toBe(false);
  });

  test('the header with "닫기" is outside the scroll area', () => {
    make(9);
    screen.open();
    const close = [...root().querySelectorAll('button')].find((b) => b.textContent === '닫기')!;
    expect(close.classList.contains('ctl-btn')).toBe(true);
    expect(close.closest('.ss-scroll')).toBeNull();
    expect(root().querySelector('h2')!.closest('.ss-scroll')).toBeNull();
    expect(root().querySelector('.ss-scroll')).not.toBeNull();
  });

  test('one item per source; name, author and licence are always visible', () => {
    make(9);
    screen.open();
    expect(items()).toHaveLength(SOURCES.length);
    items().forEach((el, i) => {
      const s = SOURCES[i];
      expect(el.querySelector('.ss-name')!.textContent).toBe(s.nameKo);
      expect(el.querySelector('.ss-author')!.textContent).toContain(s.author);
      expect(el.querySelector('.ss-licence')!.textContent).toContain(s.licence);
      expect(el.querySelector<HTMLElement>('.ss-name, .ss-author, .ss-licence')!.closest('.ss-details')).toBeNull();
    });
  });

  test('urls, changes and the checked date are in the details, collapsed until "자세히" (aria-expanded) is pressed', () => {
    make(9);
    screen.open();
    for (const el of items()) {
      const s = SOURCES.find((x) => x.nameKo === el.querySelector('.ss-name')!.textContent)!;
      const b = detailBtn(el);
      const d = el.querySelector<HTMLElement>('.ss-details')!;
      expect(b.textContent).toBe('자세히');
      expect(b.classList.contains('ctl-btn')).toBe(true);
      expect(b.getAttribute('aria-expanded')).toBe('false');
      expect(b.getAttribute('aria-controls')).toBe(d.id);
      expect(d.hidden).toBe(true);
      click(b);
      expect(b.getAttribute('aria-expanded')).toBe('true');
      expect(d.hidden).toBe(false);
      expect([...d.querySelectorAll('.ss-url')].map((u) => u.textContent)).toEqual(s.urls);
      expect(d.textContent).toContain(s.checked);
      if (s.changesKo) expect(d.textContent).toContain(s.changesKo);
      else expect(d.querySelector('.ss-changes')).toBeNull();
      click(b);
      expect(b.getAttribute('aria-expanded')).toBe('false');
      expect(d.hidden).toBe(true);
    }
  });

  test('urls are plain text: no <a>, code/span element (CSS: tools/sources-screen-css.test.mjs)', () => {
    make(9);
    screen.open();
    expect(root().querySelector('a')).toBeNull();
    const url = root().querySelector('.ss-url')!;
    expect(['SPAN', 'CODE']).toContain(url.tagName);
  });

  test('the notes are shown', () => {
    make(9);
    screen.open();
    for (const n of NOTES_KO) expect(root().textContent).toContain(n);
  });

  test('the one-time dark-sky notice can be read again here (8-18)', () => {
    make(9);
    screen.open();
    const notes = [...root().querySelectorAll('.ss-note')].map((li) => li.textContent);
    expect(notes).toContain('여기는 불빛이 없는 아주 어두운 곳의 하늘이야. 도시에서는 별이 이만큼 많이 보이지 않아.');
  });

  test('the excluded-illustration sentence uses the count; with 0 it is absent', () => {
    make(9);
    screen.open();
    expect(root().textContent).toContain('원본의 별자리 그림 85장 가운데 9장은 넣지 않았어. 까닭은 저장소의 검토표에 적혀 있어.');
  });

  test('a count getter is read each time the screen opens (the alignment data can arrive later)', () => {
    let n = 0;
    screen = createSourcesScreen({ container: document.body, overlays, artCounts: () => ({ shipped: 76, excluded: n }), returnFocus: () => trigger.focus() });
    screen.open();
    expect(root().textContent).not.toContain('까닭은 저장소의 검토표');
    screen.close();
    n = 9;
    screen.open();
    expect(root().textContent).toContain('원본의 별자리 그림 85장 가운데 9장은 넣지 않았어. 까닭은 저장소의 검토표에 적혀 있어.');
    expect(root().querySelectorAll('.ss-excluded')).toHaveLength(1);
  });

  test('the sentence states only the two counts: total = shipped + excluded, and no reason', () => {
    make(2, 10);
    screen.open();
    expect(root().querySelector('.ss-excluded')!.textContent).toBe('원본의 별자리 그림 12장 가운데 2장은 넣지 않았어. 까닭은 저장소의 검토표에 적혀 있어.');
    expect(root().textContent).not.toContain('어린이');
  });

  test('the "자세히" buttons have unique accessible names "<item name> 자세히" and keep aria-expanded/aria-controls working', () => {
    make(9);
    screen.open();
    const labels = items().map((i) => detailBtn(i).getAttribute('aria-label'));
    expect(new Set(labels).size).toBe(SOURCES.length);
    items().forEach((i, k) => {
      const b = detailBtn(i);
      expect(b.getAttribute('aria-label')).toBe(`${SOURCES[k].nameKo} 자세히`);
      expect(b.textContent).toBe('자세히');
      click(b);
      expect(b.getAttribute('aria-expanded')).toBe('true');
      expect(document.getElementById(b.getAttribute('aria-controls')!)!.hidden).toBe(false);
    });
  });

  test('with 0 excluded the sentence is absent', () => {
    make(0);
    screen.open();
    expect(root().textContent).not.toContain('까닭은 저장소의 검토표');
  });

  test('"닫기" and Escape close it and focus returns to the trigger', () => {
    make(9);
    screen.open();
    click([...root().querySelectorAll('button')].find((b) => b.textContent === '닫기')!);
    expect(screen.isOpen()).toBe(false);
    expect(root().hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
    screen.open();
    expect(document.activeElement).not.toBe(trigger);
    escape();
    expect(screen.isOpen()).toBe(false);
    expect(overlays.isOpen('sources-screen')).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  test('closed by another screen replacing it, focus is not moved', () => {
    make(9);
    screen.open();
    const other = overlays.register('other', 'screen', () => {});
    const x = document.createElement('button');
    document.body.append(x);
    x.focus();
    other.opened();
    expect(screen.isOpen()).toBe(false);
    expect(document.activeElement).toBe(x);
  });

  test('destroy removes the element', () => {
    make(9);
    screen.open();
    screen.destroy();
    expect(document.querySelector('.sources-screen')).toBeNull();
    expect(overlays.isOpen('sources-screen')).toBe(false);
  });

  test('opening again collapses every item', () => {
    make(9);
    screen.open();
    click(detailBtn(items()[0]));
    screen.close();
    screen.open();
    expect(detailBtn(items()[0]).getAttribute('aria-expanded')).toBe('false');
  });
});
