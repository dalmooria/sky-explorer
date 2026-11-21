// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Place } from '../astro/types';
import { myPlace, type requestMyLocation } from '../location/my-location';
import { createMyLocationSession } from './my-location-session';
import { createOverlays, type Overlays } from './overlays';

type Result = Awaited<ReturnType<typeof requestMyLocation>>;

function setup() {
  document.body.innerHTML =
    '<div class="ctl-top-left"><button>도시</button></div><div class="ctl-top-right" inert><button>켜기</button></div><div class="ctl-dock"><button>지금</button></div>' +
    '<div id="host"><button id="mine">내 위치</button></div>';
  const host = document.getElementById('host')!;
  const overlays: Overlays = createOverlays({
    container: document.body,
    setSceneActive: () => {},
    setInputActive: () => {},
    coveredByScreen: () => [],
    coveredByModal: () => [...document.querySelectorAll<HTMLElement>('.ctl-top-left, .ctl-dock')],
  });
  allOverlays.push(overlays);
  let resolve!: (r: Result) => void;
  const request = vi.fn(() => new Promise<Result>((res) => (resolve = res)));
  const onPlace = vi.fn<(p: Place) => void>();
  const session = createMyLocationSession({
    host: () => host,
    returnFocus: () => document.getElementById('mine'),
    request,
    onPlace,
    onChooseCity: () => {},
    overlays,
  });
  sessions.push(session);
  return { host, overlays, request, onPlace, session, resolve: (r: Result) => resolve(r) };
}
const sessions: { close(): void }[] = [];
const allOverlays: Overlays[] = [];
const flush = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => {
  for (const x of sessions.splice(0)) x.close();
  for (const o of allOverlays.splice(0)) o.destroy();
  document.body.innerHTML = '';
});

describe('my location session', () => {
  test('opening twice shows one dialog', () => {
    const s = setup();
    s.session.open();
    s.session.open();
    expect(s.host.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(s.session.isOpen()).toBe(true);
  });

  test('closing (the map closing) removes the dialog and ignores a late answer', async () => {
    const s = setup();
    s.session.open();
    [...s.host.querySelectorAll('button')].find((b) => b.textContent === '위치 알려 주기')!.click();
    s.session.close();
    expect(s.session.isOpen()).toBe(false);
    expect(s.host.querySelector('[role="dialog"]')).toBeNull();
    s.resolve({ ok: true, place: myPlace(37.6, 127, 'Asia/Seoul'), timeZoneFallback: false });
    await flush();
    expect(s.onPlace).not.toHaveBeenCalled();
  });

  test('registers as a modal and ends together with the coordinator closing it', () => {
    const s = setup();
    s.session.open();
    expect(s.overlays.isOpen('my-location')).toBe(true);
    s.session.close();
    expect(s.overlays.isOpen('my-location')).toBe(false);
    s.session.open();
    expect(s.overlays.closeTop()).toBe(true);
    expect(s.session.isOpen()).toBe(false);
    expect(s.host.querySelector('[role="dialog"]')).toBeNull();
  });

  test('Escape during the time zone notice accepts the place; the coordinator closing it from outside only discards', async () => {
    const accept = async (end: (s: ReturnType<typeof setup>) => void) => {
      const s = setup();
      s.session.open();
      [...s.host.querySelectorAll('button')].find((b) => b.textContent === '위치 알려 주기')!.click();
      s.resolve({ ok: true, place: myPlace(37.6, 127, 'UTC'), timeZoneFallback: true });
      await flush();
      end(s);
      return s;
    };
    const viaEscape = await accept((s) => void s.overlays.closeTop());
    expect(viaEscape.onPlace).toHaveBeenCalledTimes(1);
    const viaMapClosing = await accept((s) => s.session.close());
    expect(viaMapClosing.onPlace).not.toHaveBeenCalled();
  });

  test('Tab is no longer intercepted afterwards, and the session itself never listens for Escape', () => {
    const s = setup();
    s.session.open();
    s.session.close();
    for (const key of ['Tab', 'Escape']) {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      document.body.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(false);
    }
  });

  test('can open again after it ended by itself', () => {
    const s = setup();
    s.session.open();
    [...s.host.querySelectorAll('button')].find((b) => b.textContent === '도시에서 고를래')!.click();
    expect(s.session.isOpen()).toBe(false);
    s.session.open();
    expect(s.host.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  });

  describe('the dialog is a true modal', () => {
    const blocked = () => [...document.querySelectorAll('.ctl-top-left, .ctl-dock')].map((e) => e.hasAttribute('inert'));
    const topRightInert = () => document.querySelector('.ctl-top-right')!.hasAttribute('inert');
    const press = (s: ReturnType<typeof setup>, text: string) => [...s.host.querySelectorAll('button')].find((b) => b.textContent === text)!.click();

    test('opening makes the top-left panel and the dock inert; foreign inert is left alone', () => {
      const s = setup();
      expect(blocked()).toEqual([false, false]);
      s.session.open();
      expect(blocked()).toEqual([true, true]);
      expect(topRightInert()).toBe(true);
      s.session.close();
      expect(blocked()).toEqual([false, false]);
      expect(topRightInert()).toBe(true);
    });

    test('the choose-city button, Escape, session.close() and success each lift it', async () => {
      const s = setup();
      s.session.open();
      expect(blocked()).toEqual([true, true]);
      press(s, '도시에서 고를래');
      expect(blocked()).toEqual([false, false]);
      s.session.open();
      expect(blocked()).toEqual([true, true]);
      s.overlays.closeTop(); // Escape
      expect(blocked()).toEqual([false, false]);
      s.session.open();
      expect(blocked()).toEqual([true, true]);
      s.session.close();
      expect(blocked()).toEqual([false, false]);
      s.session.open();
      expect(blocked()).toEqual([true, true]);
      press(s, '위치 알려 주기');
      s.resolve({ ok: true, place: myPlace(37.6, 127, 'Asia/Seoul'), timeZoneFallback: false });
      await flush();
      expect(s.onPlace).toHaveBeenCalled();
      expect(blocked()).toEqual([false, false]);
    });

    test('an element that was already inert for another reason stays inert after closing', () => {
      const s = setup();
      document.querySelector('.ctl-dock')!.setAttribute('inert', '');
      s.session.open();
      s.session.close();
      expect(blocked()).toEqual([false, true]);
    });
  });
});
