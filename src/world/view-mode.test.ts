import { describe, expect, test } from 'vitest';
import {
  AUTO_SKY_ALT_DEG,
  clampAlt,
  RETURN_ALT_DEG,
  returnAlt,
  VIEW_BLEND_MS,
  viewModeReducer,
  type ViewModeEvent,
  type ViewModeState,
} from './view-mode';

const walk: ViewModeState = { mode: 'walk', blend: 0 };
const sky: ViewModeState = { mode: 'sky', blend: 1 };
const look = (fromAltDeg: number, toAltDeg: number, over: Partial<Extract<ViewModeEvent, { type: 'look' }>> = {}): ViewModeEvent => ({
  type: 'look',
  fromAltDeg,
  toAltDeg,
  autoSwitch: true,
  moving: false,
  ...over,
});

describe('viewModeReducer', () => {
  test('상수', () => {
    expect([AUTO_SKY_ALT_DEG, RETURN_ALT_DEG, VIEW_BLEND_MS]).toEqual([30, 20, 600]);
  });

  test('버튼: toggle 로 오가기', () => {
    const a = viewModeReducer(walk, { type: 'toggle' });
    expect(a.mode).toBe('sky');
    expect(viewModeReducer(a, { type: 'toggle' }).mode).toBe('walk');
  });

  test('올려다보기', () => {
    expect(viewModeReducer(walk, look(29, 30)).mode).toBe('sky');
    expect(viewModeReducer(walk, look(29, 29.9)).mode).toBe('walk');
    expect(viewModeReducer(walk, look(31, 35)).mode).toBe('walk');
    expect(viewModeReducer(walk, look(29, 30, { moving: true })).mode).toBe('walk');
    expect(viewModeReducer(walk, look(29, 30, { autoSwitch: false })).mode).toBe('walk');
  });

  test('걷기 시작하면 걷기로', () => {
    expect(viewModeReducer(sky, { type: 'move' }).mode).toBe('walk');
    expect(viewModeReducer(walk, { type: 'move' }).mode).toBe('walk');
  });

  test('떨지 않음', () => {
    const alt = returnAlt(60);
    let s = viewModeReducer(sky, { type: 'move' });
    s = viewModeReducer(s, look(alt, alt, { moving: true }));
    expect(s.mode).toBe('walk');
    s = viewModeReducer(s, look(alt, alt, { moving: false }));
    expect(s.mode).toBe('walk');
  });

  test('dtMs 가 NaN/Infinity 여도 blend 는 숫자로 남는다', () => {
    const s0 = viewModeReducer(walk, { type: 'toggle' });
    for (const dtMs of [NaN, Infinity, -Infinity]) {
      const s = viewModeReducer(s0, { type: 'tick', dtMs, reducedMotion: false });
      expect(s.blend).toBe(0);
    }
    const next = viewModeReducer(
      viewModeReducer(s0, { type: 'tick', dtMs: NaN, reducedMotion: false }),
      { type: 'tick', dtMs: 300, reducedMotion: false },
    );
    expect(next.blend).toBeCloseTo(0.5, 9);
  });

  test('섞임', () => {
    let s = viewModeReducer(walk, { type: 'toggle' });
    s = viewModeReducer(s, { type: 'tick', dtMs: 300, reducedMotion: false });
    expect(s.blend).toBeCloseTo(0.5, 9);
    s = viewModeReducer(s, { type: 'tick', dtMs: 300, reducedMotion: false });
    expect(s.blend).toBeCloseTo(1, 9);
    s = viewModeReducer(s, { type: 'tick', dtMs: 300, reducedMotion: false });
    expect(s.blend).toBe(1);
    s = viewModeReducer(s, { type: 'toggle' });
    s = viewModeReducer(s, { type: 'tick', dtMs: 300, reducedMotion: false });
    expect(s.blend).toBeCloseTo(0.5, 9);
    s = viewModeReducer(s, { type: 'tick', dtMs: 900, reducedMotion: false });
    expect(s.blend).toBe(0);
    const r = viewModeReducer(viewModeReducer(walk, { type: 'toggle' }), { type: 'tick', dtMs: 16, reducedMotion: true });
    expect(r.blend).toBe(1);
  });
});

describe('고도 범위', () => {
  test('clampAlt, returnAlt', () => {
    expect(clampAlt('walk', 60)).toBe(40);
    expect(clampAlt('walk', -30)).toBe(-20);
    expect(clampAlt('sky', 95)).toBe(90);
    expect(clampAlt('sky', -30)).toBe(-10);
    expect(returnAlt(60)).toBe(20);
    expect(returnAlt(5)).toBe(5);
    expect(returnAlt(-10)).toBe(-10);
  });
});
