import { describe, expect, test } from 'vitest';
import { compareLayout } from './compare-layout';

describe('compareLayout', () => {
  test('1280×720 (avail 1264×572, fixed rows 120) is side by side with side = floor(min((1264 − 16) / 2, 572 − 120))', () => {
    const expected = Math.floor(Math.min((1264 - 16) / 2, 572 - 120));
    expect(expected).toBe(452);
    expect(compareLayout({ viewportW: 1280, viewportH: 720, availW: 1264, availH: 572, fixedRowsH: 120 })).toEqual({ mode: 'side', side: expected, scroll: false });
  });

  test('360×640 (avail 344×340, fixed rows 120) flips with side = floor(min(344, 340 − 120))', () => {
    const expected = Math.floor(Math.min(344, 340 - 120));
    expect(expected).toBe(220);
    expect(compareLayout({ viewportW: 360, viewportH: 640, availW: 344, availH: 340, fixedRowsH: 120 })).toEqual({ mode: 'flip', side: expected, scroll: false });
  });

  test.each([
    [932, 430],
    [640, 360],
    [568, 320],
    [360, 640],
    [899, 700],
    [1000, 599],
    [900, 900],
  ])('%i×%i flips', (w, h) => {
    expect(compareLayout({ viewportW: w, viewportH: h, availW: w - 16, availH: h - 100, fixedRowsH: 120 }).mode).toBe('flip');
  });

  test.each([
    [900, 600],
    [1280, 720],
    [1920, 1080],
  ])('%i×%i is side by side', (w, h) => {
    expect(compareLayout({ viewportW: w, viewportH: h, availW: w - 16, availH: h - 148, fixedRowsH: 120 }).mode).toBe('side');
  });

  test('mode follows the viewport only, never the available box', () => {
    expect(compareLayout({ viewportW: 1280, viewportH: 720, availW: 100, availH: 100, fixedRowsH: 120 }).mode).toBe('side');
    expect(compareLayout({ viewportW: 360, viewportH: 640, availW: 5000, availH: 5000, fixedRowsH: 0 }).mode).toBe('flip');
  });

  test('when 200 does not fit the side is 200 and the screen scrolls', () => {
    expect(compareLayout({ viewportW: 568, viewportH: 320, availW: 552, availH: 180, fixedRowsH: 120 })).toEqual({ mode: 'flip', side: 200, scroll: true });
    expect(compareLayout({ viewportW: 1280, viewportH: 720, availW: 400, availH: 572, fixedRowsH: 120 })).toEqual({ mode: 'side', side: 200, scroll: true });
    // 꼭 200 이면 스크롤하지 않는다
    expect(compareLayout({ viewportW: 360, viewportH: 640, availW: 200, availH: 400, fixedRowsH: 120 })).toEqual({ mode: 'flip', side: 200, scroll: false });
  });

  test('a grid sweep (including NaN, Infinity and negatives) never gives NaN, a negative, a non-integer or a side under 200', () => {
    const vals = [Number.NaN, -500, -1, 0, 1, 199, 200, 201, 343.5, 600, 899, 900, 1264, 1920, Number.POSITIVE_INFINITY];
    const fixed = [Number.NaN, -10, 0, 120, 400];
    // Plain booleans per case, one assertion at the end: thousands of matcher calls were slow under load.
    let cases = 0;
    const failures: string[] = [];
    for (const vw of vals) for (const vh of vals) for (const aw of vals) for (const ah of vals) for (const f of fixed) {
      const r = compareLayout({ viewportW: vw, viewportH: vh, availW: aw, availH: ah, fixedRowsH: f });
      cases += 1;
      // Each predicate is as strict as the per-case expect of d752a39: isInteger, >= 200 (false for NaN), the two modes, and scroll exactly false when side > 200.
      const ok = Number.isInteger(r.side)
        && r.side >= 200
        && (r.mode === 'side' || r.mode === 'flip')
        && (r.side <= 200 || r.scroll === false);
      if (!ok && failures.length < 10) failures.push(`${JSON.stringify([vw, vh, aw, ah, f])} -> ${JSON.stringify(r)}`);
    }
    expect(cases).toBe(vals.length ** 4 * fixed.length);
    expect(failures).toEqual([]);
  });
});
