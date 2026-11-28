// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PHOTO_FAILED, PHOTO_INTRO, PHOTO_LOADING, PHOTOS, photoFor, photoUrl } from '../photos/photos';
import { targetById } from '../targets/targets';
import { createOverlays, type Overlays } from './overlays';
import { createPhotoViewer, type PhotoViewer } from './photo-viewer';

let overlays: Overlays;
let viewer: PhotoViewer;
let trigger: HTMLButtonElement;
let other: HTMLButtonElement;
const back = vi.fn();
const setSceneActive = vi.fn();

beforeEach(() => {
  back.mockReset();
  setSceneActive.mockReset();
  trigger = document.createElement('button');
  trigger.textContent = '실제 사진 보기';
  other = document.createElement('button');
  other.textContent = '다른 것';
  document.body.append(trigger, other);
  overlays = createOverlays({ container: document.body, setSceneActive, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
  viewer = createPhotoViewer({ container: document.body, overlays });
});
afterEach(() => {
  viewer.destroy();
  overlays.destroy();
  document.body.replaceChildren();
});

const root = () => document.querySelector<HTMLElement>('.photo-viewer')!;
const dialog = () => root().querySelector<HTMLElement>('[role="dialog"]')!;
const img = () => root().querySelector<HTMLImageElement>('img');
const status = () => root().querySelector<HTMLElement>('.pv-status')!;
const closeBtn = () => [...root().querySelectorAll('button')].find((b) => b.textContent === '닫기')!;
const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const key = (k: string, init: KeyboardEventInit = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
const openFrom = (id: string) => {
  trigger.focus();
  return viewer.open(id, { returnFocus: back });
};

describe('photo viewer', () => {
  test('nothing is shown and no <img> exists until it is opened (the photo is not fetched on load)', () => {
    expect(root().hidden).toBe(true);
    expect(img()).toBeNull();
    expect(viewer.isOpen()).toBe(false);
  });

  test('a target without a photo does not open', () => {
    expect(viewer.open('saturn')).toBe(false);
    expect(root().hidden).toBe(true);
    expect(overlays.isOpen()).toBe(false);
  });

  test('opens as a modal dialog over everything, named after the target', () => {
    expect(openFrom('orion-nebula')).toBe(true);
    expect(root().hidden).toBe(false);
    expect(viewer.isOpen()).toBe(true);
    expect(overlays.isOpen('photo-viewer')).toBe(true);
    expect(overlays.anyModalOpen()).toBe(true);
    expect(dialog().getAttribute('aria-modal')).toBe('true');
    const title = root().querySelector('h2')!;
    expect(title.textContent).toBe('오리온 대성운');
    expect(dialog().getAttribute('aria-labelledby')).toBe(title.id);
    expect(document.activeElement).toBe(title);
  });

  test.each(PHOTOS.map((p) => [p.targetId, p] as const))('%s: title, the one line, the photo, its line, credit, licence and change, all visible together', (id, p) => {
    openFrom(id);
    const name = targetById(id)!.nameKo;
    const text = (sel: string) => root().querySelector<HTMLElement>(sel)!;
    expect(text('h2').textContent).toBe(name);
    expect(text('.pv-intro').textContent).toBe(PHOTO_INTRO);
    expect(img()!.alt).toBe(`${name}의 실제 사진`);
    expect(img()!.getAttribute('src')).toBe(photoUrl(p));
    expect(img()!.getAttribute('width')).toBe(String(p.width));
    expect(img()!.getAttribute('height')).toBe(String(p.height));
    expect(text('.pv-desc').textContent).toBe(p.descKo);
    expect(text('.pv-credit').textContent).toBe(`크레딧: ${p.credit}`);
    expect(text('.pv-licence').textContent).toBe(`조건: ${p.licence}`);
    expect(text('.pv-change').textContent).toBe(`바꾼 것: ${p.changeKo}`);
    for (const sel of ['.pv-desc', '.pv-credit', '.pv-licence', '.pv-change']) {
      for (let e: HTMLElement | null = text(sel); e && e !== document.body; e = e.parentElement) expect(e.hidden, sel).toBe(false);
    }
    // 크레딧과 조건은 사진 바로 다음에 온다(접어 두지 않는다)
    const order = [...root().querySelectorAll('.pv-intro, img, .pv-desc, .pv-credit, .pv-licence, .pv-change')].map((e) => e.className || e.tagName);
    expect(order).toEqual(['pv-intro', 'pv-img', 'pv-desc', 'pv-credit', 'pv-licence', 'pv-change']);
  });

  test('addresses are plain text, like the sources screen (no <a>): the page, the licence and the site terms when there are any', () => {
    openFrom('m13');
    const p = photoFor('m13')!;
    expect(root().querySelector('a')).toBeNull();
    const urls = [...root().querySelectorAll('.pv-url')].map((u) => u.textContent);
    expect(urls).toEqual([p.pageUrl, p.licenceUrl, p.termsUrl]);
    expect(['SPAN', 'CODE']).toContain(root().querySelector('.pv-url')!.tagName);
    viewer.close();
    openFrom('pleiades');
    expect([...root().querySelectorAll('.pv-url')].map((u) => u.textContent)).toEqual([photoFor('pleiades')!.pageUrl, photoFor('pleiades')!.licenceUrl]);
  });

  test('says it is fetching until the photo has loaded, then the line goes away', () => {
    openFrom('m13');
    expect(status().textContent).toBe(PHOTO_LOADING);
    expect(status().hidden).toBe(false);
    expect(status().getAttribute('role')).toBe('status');
    img()!.dispatchEvent(new Event('load'));
    expect(status().textContent).toBe('');
    expect(status().hidden).toBe(true);
    expect(img()!.hidden).toBe(false);
  });

  test('on a failed fetch it says so and hides the broken picture', () => {
    openFrom('m13');
    img()!.dispatchEvent(new Event('error'));
    expect(status().textContent).toBe(PHOTO_FAILED);
    expect(status().hidden).toBe(false);
    expect(img()!.hidden).toBe(true);
  });

  test('closing removes the picture; reopening makes a new one; a late event of the old one changes nothing', () => {
    openFrom('m13');
    const first = img()!;
    viewer.close();
    expect(img()).toBeNull();
    expect(first.hasAttribute('src')).toBe(false);
    openFrom('m13');
    expect(img()).not.toBe(first);
    first.dispatchEvent(new Event('error'));
    expect(status().textContent).toBe(PHOTO_LOADING);
  });

  test('"닫기" closes and gives the focus back', () => {
    openFrom('m13');
    click(closeBtn());
    expect(viewer.isOpen()).toBe(false);
    expect(root().hidden).toBe(true);
    expect(overlays.isOpen()).toBe(false);
    expect(back).toHaveBeenCalledTimes(1);
  });

  test('Escape closes it (through the coordinator) and gives the focus back', () => {
    openFrom('m13');
    key('Escape');
    expect(viewer.isOpen()).toBe(false);
    expect(overlays.isOpen()).toBe(false);
    expect(back).toHaveBeenCalledTimes(1);
  });

  test('closed by the coordinator for another reason: no focus move', () => {
    openFrom('m13');
    overlays.destroy();
    expect(viewer.isOpen()).toBe(false);
    expect(root().hidden).toBe(true);
    expect(back).not.toHaveBeenCalled();
  });

  test('Tab stays inside the dialog', () => {
    openFrom('m13');
    other.focus();
    key('Tab');
    expect(dialog().contains(document.activeElement)).toBe(true);
    closeBtn().focus();
    key('Tab');
    expect(document.activeElement).toBe(closeBtn());
    key('Tab', { shiftKey: true });
    expect(document.activeElement).toBe(closeBtn());
    viewer.close();
    other.focus();
    key('Tab'); // 닫힌 뒤에는 가두지 않는다
    expect(document.activeElement).toBe(other);
  });

  test('a modal does not stop the 3D drawing by itself (only screens do), like the location dialog', () => {
    openFrom('m13');
    expect(setSceneActive).not.toHaveBeenCalled();
    expect(overlays.inputPaused()).toBe(true);
  });

  test('all text goes in as text, never as markup', () => {
    const fake = { ...photoFor('m13')!, credit: '<b>x</b>', descKo: '<i>y</i>' };
    viewer.destroy();
    overlays.destroy();
    document.body.replaceChildren();
    overlays = createOverlays({ container: document.body, setSceneActive, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
    viewer = createPhotoViewer({ container: document.body, overlays, photoFor: () => fake });
    viewer.open('m13');
    expect(root().querySelector('b, i')).toBeNull();
    expect(root().querySelector('.pv-credit')!.textContent).toBe('크레딧: <b>x</b>');
  });
});
