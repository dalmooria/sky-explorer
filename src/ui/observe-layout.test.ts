import { describe, expect, test } from 'vitest';
import { GAP_PX, observeLayout, SCROLL_MIN_NUMBERS_PX, SCROLL_MIN_PX, type LayoutInput } from './observe-layout';
import { MIN_CIRCLE_PX } from '../observe/frame';

const HEAD = 44;
const LABEL = 18;
const BUTTONS = 44;
const FIXED = HEAD + LABEL + BUTTONS;

/** 브라우저에서 잰 본문 상자(위 판 아래 ~ 아래 판 위)와 안내 칸 높이. 한 줄이 측정표의 한 줄이다. */
const ROWS: Array<[string, { availW: number; availH: number; landscape: boolean; guidanceH: number }]> = [
  ['360x640 good', { availW: 344, availH: 408, landscape: false, guidanceH: 0 }],
  ['360x640 below', { availW: 344, availH: 408, landscape: false, guidanceH: 68 }],
  ['360x640 close', { availW: 344, availH: 408, landscape: false, guidanceH: 89 }],
  ['360x568 good', { availW: 344, availH: 336, landscape: false, guidanceH: 0 }],
  ['360x568 below', { availW: 344, availH: 336, landscape: false, guidanceH: 68 }],
  ['360x568 close', { availW: 344, availH: 336, landscape: false, guidanceH: 89 }],
  ['320x568 good', { availW: 304, availH: 317, landscape: false, guidanceH: 0 }],
  ['320x568 below', { availW: 304, availH: 317, landscape: false, guidanceH: 68 }],
  ['320x568 close', { availW: 304, availH: 317, landscape: false, guidanceH: 89 }],
  ['640x360 good', { availW: 624, availH: 228, landscape: true, guidanceH: 0 }],
  ['640x360 below', { availW: 624, availH: 228, landscape: true, guidanceH: 68 }],
  ['640x360 close', { availW: 624, availH: 228, landscape: true, guidanceH: 89 }],
  ['1280x720 good', { availW: 1264, availH: 588, landscape: false, guidanceH: 0 }],
  ['1280x720 below', { availW: 1264, availH: 588, landscape: false, guidanceH: 68 }],
  ['1280x720 close', { availW: 1264, availH: 588, landscape: false, guidanceH: 89 }],
];

/** 닫힌 글 칸의 높이(고정이 아닌 곳). 세로: 본문 − 고정 줄 − 안내 − 관측창 − 틈. 가로: 본문 − 고정 줄 − 안내 − 틈. */
function scrollHeight(i: LayoutInput, side: number): number {
  if (i.landscape) return i.availH - FIXED - i.guidanceH - 4 * GAP_PX;
  return i.availH - FIXED - i.guidanceH - side - (i.guidanceH ? 5 : 4) * GAP_PX;
}

describe('observeLayout: 측정표의 모든 줄 × 수치 닫힘/열림', () => {
  for (const [name, r] of ROWS) {
    for (const numbersOpen of [false, true]) {
      test(`${name}, 수치 ${numbersOpen ? '열림' : '닫힘'}: 관측창 ≥ 200 이고 (스크롤 전체이거나 글 칸이 최소 높이 이상)`, () => {
        const input: LayoutInput = { ...r, fixedRowsH: FIXED, numbersOpen };
        const { side, tight } = observeLayout(input);
        const reserve = numbersOpen ? SCROLL_MIN_NUMBERS_PX : SCROLL_MIN_PX;
        expect(side).toBeGreaterThanOrEqual(MIN_CIRCLE_PX);
        if (!tight) expect(scrollHeight(input, side)).toBeGreaterThanOrEqual(reserve);
        if (!r.landscape) expect(side).toBeLessThanOrEqual(Math.max(MIN_CIRCLE_PX, r.availW));
        if (tight && !r.landscape) expect(side).toBe(MIN_CIRCLE_PX);
      });
    }
  }
});

describe('observeLayout: 규칙', () => {
  test('상수: 글 칸 최소 88, 수치가 열리면 160', () => {
    expect(SCROLL_MIN_PX).toBe(88);
    expect(SCROLL_MIN_NUMBERS_PX).toBe(160);
  });
  test('넉넉한 세로 화면: 관측창은 너비까지, 스크롤 전체가 아니다', () => {
    const r = observeLayout({ availW: 344, availH: 900, fixedRowsH: FIXED, guidanceH: 0, landscape: false, numbersOpen: false });
    expect(r).toEqual({ side: 344, tight: false });
  });
  test('수치를 열면 관측창이 줄거나 스크롤 전체로 바뀐다(글 칸을 더 남긴다)', () => {
    const base = { availW: 344, availH: 500, fixedRowsH: FIXED, guidanceH: 0, landscape: false };
    const closed = observeLayout({ ...base, numbersOpen: false });
    const open = observeLayout({ ...base, numbersOpen: true });
    expect(closed.tight).toBe(false);
    expect(open.side).toBeLessThan(closed.side);
    expect(closed.side - open.side).toBe(SCROLL_MIN_NUMBERS_PX - SCROLL_MIN_PX);
  });
  test('안내가 있어도 글 칸을 최소 높이만큼 남긴다(예전에는 0 까지 줄었다)', () => {
    const input = { availW: 344, availH: 500, fixedRowsH: FIXED, guidanceH: 68, landscape: false, numbersOpen: false };
    const { side, tight } = observeLayout(input);
    expect(tight).toBe(false);
    expect(scrollHeight(input, side)).toBeGreaterThanOrEqual(SCROLL_MIN_PX);
  });
  test('200px 관측창과 고정 줄, 최소 글 칸이 들어가지 않으면 tight', () => {
    expect(observeLayout({ availW: 344, availH: 300, fixedRowsH: FIXED, guidanceH: 0, landscape: false, numbersOpen: false })).toEqual({ side: MIN_CIRCLE_PX, tight: true });
  });
  test('가로 화면: 관측창은 높이에 맞추고, 오른쪽 열이 모자라면 tight(안내가 글 칸으로 들어간다)', () => {
    expect(observeLayout({ availW: 624, availH: 228, fixedRowsH: FIXED, guidanceH: 0, landscape: true, numbersOpen: false })).toEqual({ side: 228, tight: false });
    expect(observeLayout({ availW: 624, availH: 228, fixedRowsH: FIXED, guidanceH: 89, landscape: true, numbersOpen: false }).tight).toBe(true);
    expect(observeLayout({ availW: 500, availH: 400, fixedRowsH: FIXED, guidanceH: 0, landscape: true, numbersOpen: false }).side).toBe(260); // 너비 − 오른쪽 열 최소
  });
});
