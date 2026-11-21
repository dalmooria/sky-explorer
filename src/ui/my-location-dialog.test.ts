// @vitest-environment jsdom
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { Place } from '../astro/types';
import { myPlace, type requestMyLocation } from '../location/my-location';
import { LOCATION_REASON, openMyLocationDialog } from './my-location-dialog';

type Result = Awaited<ReturnType<typeof requestMyLocation>>;

function setup() {
  document.body.innerHTML = '<div id="host"><button id="mine">내 위치</button></div>';
  const container = document.getElementById('host')!;
  const mine = document.getElementById('mine') as HTMLButtonElement;
  mine.focus();
  let resolve!: (r: Result) => void;
  const request = vi.fn(() => new Promise<Result>((res) => (resolve = res)));
  const onPlace = vi.fn<(p: Place) => void>();
  const onChooseCity = vi.fn();
  const onClosed = vi.fn();
  const handle = openMyLocationDialog({ container, request, onPlace, onChooseCity, onClosed, returnFocus: mine });
  const dialog = () => container.querySelector<HTMLElement>('[role="dialog"]');
  const btn = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement | undefined;
  return { container, mine, onClosed, request, onPlace, onChooseCity, handle, dialog, btn, resolve: (r: Result) => resolve(r) };
}
const flush = () => new Promise((r) => setTimeout(r, 0));
const ok = (fallback = false): Result => ({ ok: true, place: myPlace(37.6, 127, fallback ? 'UTC' : 'Asia/Seoul'), timeZoneFallback: fallback });

afterEach(() => {
  document.body.innerHTML = '';
});

describe('my location dialog', () => {
  test('opening asks nothing; the button does', () => {
    const s = setup();
    expect(s.request).not.toHaveBeenCalled();
    const d = s.dialog()!;
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(d.textContent).toContain(LOCATION_REASON);
    expect(s.btn('위치 알려 주기')).toBeTruthy();
    expect(s.btn('도시에서 고를래')).toBeTruthy();
    expect(d.contains(document.activeElement)).toBe(true);
    s.btn('위치 알려 주기')!.click();
    expect(s.request).toHaveBeenCalledTimes(1);
  });

  test('pressing twice sends one request and shows waiting text', () => {
    const s = setup();
    const ask = s.btn('위치 알려 주기')!;
    ask.click();
    ask.click();
    s.btn('위치 알려 주기')?.click();
    expect(s.request).toHaveBeenCalledTimes(1);
    expect(s.dialog()!.textContent).toContain('위치를 찾는 중이야…');
  });

  test('choosing a city while waiting ignores the late answer', async () => {
    const s = setup();
    s.btn('위치 알려 주기')!.click();
    const choose = s.btn('도시에서 고를래')!;
    expect(choose.disabled).toBe(false);
    choose.click();
    expect(s.onChooseCity).toHaveBeenCalledTimes(1);
    expect(s.dialog()).toBeNull();
    s.resolve(ok());
    await flush();
    expect(s.onPlace).not.toHaveBeenCalled();
  });

  test('success reports the place and closes', async () => {
    const s = setup();
    s.btn('위치 알려 주기')!.click();
    s.resolve(ok());
    await flush();
    expect(s.onPlace).toHaveBeenCalledTimes(1);
    expect(s.onPlace.mock.calls[0][0].latDeg).toBe(37.6);
    expect(s.dialog()).toBeNull();
    expect(document.activeElement).toBe(s.mine);
  });

  test('time zone fallback is told first, then the place is used', async () => {
    const s = setup();
    s.btn('위치 알려 주기')!.click();
    s.resolve(ok(true));
    await flush();
    expect(s.dialog()!.textContent).toContain('이 기기의 시간대를 알 수 없어서 세계 표준시로 보여줄게.');
    expect(s.onPlace).not.toHaveBeenCalled();
    s.btn('알겠어')!.click();
    expect(s.onPlace).toHaveBeenCalledTimes(1);
    expect(s.dialog()).toBeNull();
  });

  test.each([
    ['denied', '위치를 알려 주지 않아도 괜찮아. 지도에서 도시를 골라 보자.'],
    ['timeout', '지금은 위치를 찾지 못했어. 지도에서 도시를 골라 보자.'],
    ['unavailable', '지금은 위치를 찾지 못했어. 지도에서 도시를 골라 보자.'],
    ['unsupported', '이 브라우저에서는 위치를 받을 수 없어. 지도에서 도시를 골라 보자.'],
    ['insecure', '이 브라우저에서는 위치를 받을 수 없어. 지도에서 도시를 골라 보자.'],
  ] as const)('failure %s shows one sentence and a way out', async (reason, text) => {
    const s = setup();
    s.btn('위치 알려 주기')!.click();
    s.resolve({ ok: false, reason });
    await flush();
    expect(s.dialog()!.textContent).toContain(text);
    expect(s.onPlace).not.toHaveBeenCalled();
    s.btn('도시에서 고를래')!.click();
    expect(s.onChooseCity).toHaveBeenCalledTimes(1);
    expect(s.dialog()).toBeNull();
  });

  test('Escape closes the dialog and marks the key handled', () => {
    const s = setup();
    const seen: boolean[] = [];
    document.addEventListener('keydown', (e) => seen.push(e.defaultPrevented));
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(s.dialog()).toBeNull();
    expect(seen).toEqual([true]);
    expect(document.activeElement).toBe(s.mine);
    expect(s.onPlace).not.toHaveBeenCalled();
  });

  test('Escape during the time zone notice behaves like the OK button', async () => {
    const s = setup();
    s.btn('위치 알려 주기')!.click();
    s.resolve(ok(true));
    await flush();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(s.onPlace).toHaveBeenCalledTimes(1);
    expect(s.dialog()).toBeNull();
  });

  test('onClosed fires once however the dialog ends', () => {
    const s = setup();
    s.handle.close();
    s.handle.close();
    expect(s.onClosed).toHaveBeenCalledTimes(1);
  });

  test('close() is safe to repeat and ignores later answers', async () => {
    const s = setup();
    s.btn('위치 알려 주기')!.click();
    s.handle.close();
    s.handle.close();
    s.resolve(ok());
    await flush();
    expect(s.onPlace).not.toHaveBeenCalled();
  });
});
