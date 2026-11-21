import { describe, expect, test } from 'vitest';
import { pickTargets, TAP_RADIUS_PX, TAP_TIE_PX } from './pick-target';

describe('pickTargets (R8)', () => {
  test('constants', () => {
    expect(TAP_RADIUS_PX).toBe(22);
    expect(TAP_TIE_PX).toBe(8);
  });
  test('one point inside 22 px gives its id; outside gives nothing', () => {
    const pts = [{ id: 'a', x: 100, y: 100 }];
    expect(pickTargets(pts, 115, 100)).toEqual(['a']);
    expect(pickTargets(pts, 122, 100)).toEqual(['a']);
    expect(pickTargets(pts, 123, 100)).toEqual([]);
    expect(pickTargets([], 0, 0)).toEqual([]);
  });
  test('tapping between two points 10 px apart gives both, nearest first', () => {
    const pts = [{ id: 'a', x: 100, y: 100 }, { id: 'b', x: 110, y: 100 }];
    expect(pickTargets(pts, 105, 100)).toEqual(['a', 'b']);
    expect(pickTargets(pts, 107, 100)).toEqual(['b', 'a']);
  });
  test('on one point with another 12 px away only the first', () => {
    const pts = [{ id: 'a', x: 100, y: 100 }, { id: 'b', x: 112, y: 100 }];
    expect(pickTargets(pts, 100, 100)).toEqual(['a']);
  });
  test('exactly 8 px farther still counts; beyond does not', () => {
    const pts = [{ id: 'a', x: 100, y: 100 }, { id: 'b', x: 108, y: 100 }, { id: 'c', x: 108.5, y: 100 }];
    expect(pickTargets(pts, 100, 100)).toEqual(['a', 'b']);
  });
});
