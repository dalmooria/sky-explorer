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

  test('destroy clears the timer and removes the element', () => {
    toast.show('곧 사라질 것');
    toast.destroy();
    expect(vi.getTimerCount()).toBe(0);
    expect(document.querySelector('.toast')).toBeNull();
    toast.destroy();
  });
});
