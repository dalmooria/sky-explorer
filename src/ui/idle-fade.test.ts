// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { IDLE_FADE_MS, startIdleFade } from './idle-fade';

let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  document.body.className = '';
  stop = startIdleFade(document.body);
});

afterEach(() => {
  stop();
  vi.useRealTimers();
});

const quiet = () => document.body.classList.contains('quiet');

describe('idle fade', () => {
  test('adds quiet to body after 3.5 s without input', () => {
    expect(IDLE_FADE_MS).toBe(3500);
    vi.advanceTimersByTime(3499);
    expect(quiet()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(quiet()).toBe(true);
  });

  test.each(['pointermove', 'pointerdown', 'keydown', 'touchstart', 'wheel'])('%s removes quiet and restarts the wait', (type) => {
    vi.advanceTimersByTime(3500);
    expect(quiet()).toBe(true);
    window.dispatchEvent(new Event(type));
    expect(quiet()).toBe(false);
    vi.advanceTimersByTime(3000);
    expect(quiet()).toBe(false);
    vi.advanceTimersByTime(500);
    expect(quiet()).toBe(true);
  });

  test('input keeps it awake', () => {
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(3000);
      window.dispatchEvent(new Event('pointermove'));
    }
    expect(quiet()).toBe(false);
  });

  test('the disposer removes the class, the timer and the listeners', () => {
    vi.advanceTimersByTime(3500);
    stop();
    expect(quiet()).toBe(false);
    vi.advanceTimersByTime(10_000);
    expect(quiet()).toBe(false);
    window.dispatchEvent(new Event('pointermove'));
    vi.advanceTimersByTime(10_000);
    expect(quiet()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});
