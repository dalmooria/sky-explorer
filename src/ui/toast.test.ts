// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createToast, type Toast } from './toast';

let toast: Toast;
beforeEach(() => {
  vi.useFakeTimers();
  toast = createToast({ container: document.body });
});
afterEach(() => {
  toast.destroy();
  vi.useRealTimers();
  document.body.replaceChildren();
});
const wrap = () => document.querySelector<HTMLElement>('.toast')!;
const el = () => wrap().querySelector<HTMLElement>('.toast-box')!;

describe('toast', () => {
  test('text() is the visible text, or empty when hidden or after the timer ends', () => {
    expect(toast.text()).toBe('');
    toast.show('하나');
    expect(toast.text()).toBe('하나');
    toast.append('둘');
    expect(toast.text()).toBe('하나 둘');
    toast.show('');
    expect(toast.text()).toBe('');
    toast.show('셋');
    vi.advanceTimersByTime(4000);
    expect(toast.text()).toBe('');
  });

  test('one status element in the container, hidden while idle', () => {
    expect(document.querySelectorAll('.toast')).toHaveLength(1);
    expect(wrap().parentElement).toBe(document.body);
    expect(wrap().getAttribute('role')).toBe('status');
    expect(wrap().getAttribute('aria-live')).toBe('polite');
    expect(wrap().hidden).toBe(false); // 늘 그려진다: 읽어 주는 장치가 새 글을 알 수 있게
    expect(el().hidden).toBe(true);
  });

  test('show displays the text, and it disappears after 4 seconds by default', () => {
    toast.show('아직 준비 중이야.');
    expect(el().hidden).toBe(false);
    expect(el().textContent).toBe('아직 준비 중이야.');
    vi.advanceTimersByTime(3999);
    expect(el().hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(el().hidden).toBe(true);
  });

  test('a second show replaces the text and restarts the timer; still one element', () => {
    toast.show('하나');
    vi.advanceTimersByTime(3000);
    toast.show('둘');
    expect(document.querySelectorAll('.toast')).toHaveLength(1);
    expect(el().textContent).toBe('둘');
    vi.advanceTimersByTime(3000);
    expect(el().hidden).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(el().hidden).toBe(true);
  });

  test('ms overrides the time', () => {
    toast.show('짧게', { ms: 1000 });
    vi.advanceTimersByTime(999);
    expect(el().hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(el().hidden).toBe(true);
  });

  test('markup in the text is shown as characters, never as elements', () => {
    toast.show('<b>굵게</b><img src=x onerror=alert(1)>');
    expect(el().textContent).toBe('<b>굵게</b><img src=x onerror=alert(1)>');
    expect(el().querySelector('b, img')).toBeNull();
    expect(el().children).toHaveLength(0);
    expect(wrap().querySelectorAll('*')).toHaveLength(1); // 안쪽 상자 하나뿐
  });

  test('an empty text hides it and clears the pending timer', () => {
    toast.show('보인다');
    toast.show('');
    expect(el().hidden).toBe(true);
    expect(el().textContent).toBe('');
    expect(vi.getTimerCount()).toBe(0);
  });

  test('append with nothing showing behaves like show (4 s)', () => {
    toast.append('혼자');
    expect(el().hidden).toBe(false);
    expect(el().textContent).toBe('혼자');
    vi.advanceTimersByTime(3999);
    expect(el().hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(el().hidden).toBe(true);
  });

  test('append joins a showing toast ("{current} {text}") and restarts the timer with at least 6000 ms', () => {
    toast.show('기록 1개를 가져왔어. 2개는 읽을 수 없었어.');
    vi.advanceTimersByTime(3000);
    toast.append('이 미션은 가져온 기록으로 이미 끝났어.');
    expect(el().textContent).toBe('기록 1개를 가져왔어. 2개는 읽을 수 없었어. 이 미션은 가져온 기록으로 이미 끝났어.');
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(5999);
    expect(el().hidden).toBe(false);
    vi.advanceTimersByTime(1);
    expect(el().hidden).toBe(true);
  });

  test('order does not matter: whichever of two appends comes first, both sentences stay visible', () => {
    toast.append('가');
    toast.append('나');
    expect(el().textContent).toBe('가 나');
    toast.show('');
    toast.append('나');
    toast.append('가');
    expect(el().textContent).toBe('나 가');
  });

  test('append keeps a longer ms when asked, after a hidden toast does nothing odd, and an empty text adds nothing', () => {
    toast.show('하나', { ms: 1000 });
    toast.append('둘', { ms: 9000 });
    vi.advanceTimersByTime(8999);
    expect(el().textContent).toBe('하나 둘');
    vi.advanceTimersByTime(1);
    expect(el().hidden).toBe(true);
    toast.append('');
    expect(el().hidden).toBe(true);
    toast.show('셋');
    toast.append('');
    expect(el().textContent).toBe('셋');
  });

  test('append does not repeat the sentence the toast already ends with (it only restarts the timer)', () => {
    toast.show('가져왔어.');
    toast.append('끝났어.');
    vi.advanceTimersByTime(5000);
    toast.append('끝났어.');
    expect(el().textContent).toBe('가져왔어. 끝났어.');
    vi.advanceTimersByTime(5999);
    expect(el().hidden).toBe(false);
    toast.show('끝났어.');
    toast.append('끝났어.');
    expect(el().textContent).toBe('끝났어.');
  });

  test('append is text only', () => {
    toast.show('<i>a</i>');
    toast.append('<b>b</b>');
    expect(el().children).toHaveLength(0);
    expect(el().textContent).toBe('<i>a</i> <b>b</b>');
  });

  test('destroy clears the timer and removes the element', () => {
    toast.show('곧 사라질 것');
    toast.destroy();
    expect(vi.getTimerCount()).toBe(0);
    expect(document.querySelector('.toast')).toBeNull();
    toast.destroy();
  });

  test('showing() is true only while a toast is visible', () => {
    expect(toast.showing()).toBe(false);
    toast.show('하나', { ms: 1000 });
    expect(toast.showing()).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(toast.showing()).toBe(false);
    toast.append('둘');
    expect(toast.showing()).toBe(true);
    toast.show('');
    expect(toast.showing()).toBe(false);
  });
});
