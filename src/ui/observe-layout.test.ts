import { describe, expect, test } from 'vitest';
import { COLUMN_GAP_PX, GAP_PX, isWideViewport, RIGHT_COLUMN_MIN_PX, shortFallback, observeLayout, SCROLL_MIN_NUMBERS_PX, SCROLL_MIN_PX, type LayoutInput, type LayoutResult } from './observe-layout';
import { MIN_CIRCLE_PX } from '../observe/frame';

const HEAD = 44;
const BUTTONS = 44;
/** 이름 줄 + 근사 표시 + 단추 줄. 세로 배치의 근사 표시는 22px, 나란히 놓을 때는 18px 로 쟀다. */
const fixedRows = (wide: boolean) => HEAD + (wide ? 18 : 22) + BUTTONS;

interface Box { w: number; h: number; availW: number; availH: number; warn: { close: number } }
/** 브라우저에서 잰 본문 상자(위 왼쪽 판 아래 ~ 아래 판 위)와, 해 경고 문장의 높이(해 가까이 상태). 안내 칸: below 68, close 44(이동 단추만). */
const BOXES: Box[] = [
  { w: 360, h: 640, availW: 344, availH: 408, warn: { close: 45 } },
  { w: 360, h: 568, availW: 344, availH: 336, warn: { close: 45 } },
  { w: 320, h: 568, availW: 304, availH: 317, warn: { close: 45 } },
  { w: 640, h: 360, availW: 624, availH: 228, warn: { close: 41 } },
  { w: 568, h: 320, availW: 552, availH: 138, warn: { close: 24 } },
  { w: 1024, h: 768, availW: 1008, availH: 620, warn: { close: 41 } },
  { w: 1280, h: 720, availW: 1264, availH: 572, warn: { close: 20 } },
];
const GUIDANCE = { good: { warnH: 0, guidanceH: 0 }, below: { warnH: 0, guidanceH: 68 }, close: { warnH: -1, guidanceH: 44 } } as const;

type Expect = [side: number, tight: boolean, sideBySide: boolean];
const TIGHT_COLUMN: Expect = [200, true, false];
/** 한 줄 = 한 칸의 [수치 닫힘, 수치 열림] 기대값. 손으로 계산했다(주석의 식). */
const EXPECT: Record<string, Record<'good' | 'below' | 'close', [Expect, Expect]>> = {
  // 세로: free = availH − 110 − 안내 − 틈(4 + 경고 1 + 안내 1)×4, side = free − 88(열림 160) → 모두 200 미만이라 tight
  '360x640': { good: [TIGHT_COLUMN, TIGHT_COLUMN], below: [TIGHT_COLUMN, TIGHT_COLUMN], close: [TIGHT_COLUMN, TIGHT_COLUMN] },
  '360x568': { good: [TIGHT_COLUMN, TIGHT_COLUMN], below: [TIGHT_COLUMN, TIGHT_COLUMN], close: [TIGHT_COLUMN, TIGHT_COLUMN] },
  '320x568': { good: [TIGHT_COLUMN, TIGHT_COLUMN], below: [TIGHT_COLUMN, TIGHT_COLUMN], close: [TIGHT_COLUMN, TIGHT_COLUMN] },
  // 나란히: side = min(228, 0.6×624, 624−240) = 228. need = 106 + 경고 + 안내 + 5×4 + 글 칸 최소(88/160) > 228 이면 tight(안내가 글 칸 안으로)
  '640x360': { good: [[228, false, true], [228, true, true]], below: [[228, true, true], [228, true, true]], close: [[228, true, true], [228, true, true]] },
  // 높이 138 < 200: 나란히 못 한다 → 세로 배치로 물러나 전체가 스크롤
  '568x320': { good: [TIGHT_COLUMN, TIGHT_COLUMN], below: [TIGHT_COLUMN, TIGHT_COLUMN], close: [TIGHT_COLUMN, TIGHT_COLUMN] },
  // side = min(620, 0.6×1008 = 604.8) = 604
  '1024x768': { good: [[604, false, true], [604, false, true]], below: [[604, false, true], [604, false, true]], close: [[604, false, true], [604, false, true]] },
  // side = min(572, 758.4) = 572
  '1280x720': { good: [[572, false, true], [572, false, true]], below: [[572, false, true], [572, false, true]], close: [[572, false, true], [572, false, true]] },
};

function input(b: Box, state: keyof typeof GUIDANCE, numbersOpen: boolean): LayoutInput {
  const wide = isWideViewport(b.w, b.h);
  const g = GUIDANCE[state];
  return {
    availW: b.availW, availH: b.availH, fixedRowsH: fixedRows(wide),
    warnH: g.warnH === -1 ? b.warn.close : g.warnH, guidanceH: g.guidanceH, wide, numbersOpen,
  };
}
const asTuple = (r: LayoutResult): Expect => [r.side, r.tight, r.sideBySide];

describe('observeLayout: 측정한 칸마다 정확한 값을 고정한다', () => {
  for (const b of BOXES) {
    for (const state of ['good', 'below', 'close'] as const) {
      for (const [k, numbersOpen] of [[0, false], [1, true]] as const) {
        test(`${b.w}x${b.h} ${state}, 수치 ${numbersOpen ? '열림' : '닫힘'}`, () => {
          const i = input(b, state, numbersOpen);
          const r = observeLayout(i);
          expect(asTuple(r)).toEqual(EXPECT[`${b.w}x${b.h}`][state][k]);
          // 불변식: 관측창 ≥ 200, 그리고 (tight 이거나 글 칸이 최소 높이 이상)
          expect(r.side).toBeGreaterThanOrEqual(MIN_CIRCLE_PX);
          if (!r.tight) {
            const reserve = numbersOpen ? SCROLL_MIN_NUMBERS_PX : SCROLL_MIN_PX;
            const scrollH = r.sideBySide
              ? i.availH - i.fixedRowsH - i.warnH - i.guidanceH - 5 * GAP_PX
              : i.availH - i.fixedRowsH - i.warnH - i.guidanceH - r.side - (4 + (i.warnH ? 1 : 0) + (i.guidanceH ? 1 : 0)) * GAP_PX;
            expect(scrollH).toBeGreaterThanOrEqual(reserve);
          }
        });
      }
    }
  }
});

describe('observeLayout: 넓은 화면(나란히)', () => {
  const base = { fixedRowsH: fixedRows(true), warnH: 0, guidanceH: 0, wide: true, numbersOpen: false };
  test.each([
    ['1920x1080', 1904, 932, 932], // 높이에 맞춤: min(932, 0.6×1904 = 1142)
    ['1280x720', 1264, 572, 572],
    ['1024x768', 1008, 620, 604], // 너비의 60%
    ['900x600', 884, 452, 452], // min(452, 530)
  ])('%s: 관측창 %i×%i 칸에서 한 변 %i', (_n, availW, availH, side) => {
    const r = observeLayout({ ...base, availW, availH });
    expect(r).toEqual({ side, tight: false, sideBySide: true });
    expect(availW - side).toBeGreaterThanOrEqual(0.4 * availW - 1);
  });
  test('글 열이 40% 보다 좁아지지 않는다', () => {
    const r = observeLayout({ ...base, availW: 1000, availH: 900 });
    expect(r.side).toBe(600);
  });
  test('해 경고의 높이도 고정 줄이다: 경고가 있으면 같은 칸이 tight 로 바뀐다', () => {
    const closed = { ...base, availW: 624, availH: 228 };
    expect(observeLayout(closed).tight).toBe(false);
    expect(observeLayout({ ...closed, warnH: 41 }).tight).toBe(true); // 106 + 41 + 20 + 88 = 255 > 228
  });
  test('높이가 200 에 못 미치면 나란히 하지 않고 세로 배치로 물러난다(전체 스크롤, 관측창 200)', () => {
    expect(observeLayout({ ...base, availW: 552, availH: 199 })).toEqual({ side: 200, tight: true, sideBySide: false });
    expect(observeLayout({ ...base, availW: 552, availH: 200 }).sideBySide).toBe(true);
  });
  test('좁은 가로 화면에서도 글 열이 240 이상 남는다(관측창과 글 열 사이 틈 10px 를 빼고)', () => {
    // side = min(400, 300, 500 − 240 − 10 = 250) = 250, 글 열 = 500 − 250 − 10 = 240
    expect(observeLayout({ ...base, availW: 500, availH: 400 }).side).toBe(250);
  });
  test.each([
    // [availW, 나란히?, 관측창 한 변]: 나란히 놓을 수 있는 가장 좁은 너비는 200 + 10 + 240 = 450
    [430, false, 200],
    [449, false, 200],
    [450, true, 200],
    [451, true, 201],
    [700, true, 340],
  ])('글 열이 240 보다 좁아질 너비(%i)에서는 세로 배치로 물러난다 → 나란히 %s', (availW, sideBySide, side) => {
    const i = { ...base, availW, availH: 340 };
    const r = observeLayout(i);
    expect(r.sideBySide).toBe(sideBySide);
    expect(r.side).toBe(side);
    if (r.sideBySide) expect(availW - r.side - COLUMN_GAP_PX).toBeGreaterThanOrEqual(RIGHT_COLUMN_MIN_PX);
  });
});

describe('isWideViewport', () => {
  test.each([
    [1920, 1080, true], [1280, 720, true], [1024, 768, true], [900, 600, true],
    [640, 360, true], [568, 320, true], [740, 480, true],
    [768, 1024, false], // 태블릿 세로
    [360, 640, false], [600, 500, false], [800, 700, false], [480, 480, false], [899, 600, false],
  ])('%i×%i → %s', (w, h, want) => {
    expect(isWideViewport(w, h)).toBe(want);
  });
  test('768×1024 태블릿 세로는 세로 배치(나란히 아님)로, 관측창은 너비까지', () => {
    const r = observeLayout({ availW: 752, availH: 876, fixedRowsH: fixedRows(false), warnH: 0, guidanceH: 0, wide: false, numbersOpen: false });
    expect(r).toEqual({ side: 662, tight: false, sideBySide: false }); // free = 876 − 110 − 16 = 750, 750 − 88
  });
});

describe('observeLayout: 규칙(세로)', () => {
  const col = (o: Partial<LayoutInput>): LayoutInput => ({ availW: 344, availH: 900, fixedRowsH: fixedRows(false), warnH: 0, guidanceH: 0, wide: false, numbersOpen: false, ...o });
  test('상수: 글 칸 최소 88, 수치가 열리면 160', () => {
    expect(SCROLL_MIN_PX).toBe(88);
    expect(SCROLL_MIN_NUMBERS_PX).toBe(160);
  });
  test('넉넉한 세로 화면: 관측창은 너비까지, 스크롤 전체가 아니다', () => {
    expect(observeLayout(col({}))).toEqual({ side: 344, tight: false, sideBySide: false });
  });
  test('수치를 열면 관측창이 줄어 글 칸을 더 남긴다', () => {
    const closed = observeLayout(col({ availH: 500 }));
    const open = observeLayout(col({ availH: 500, numbersOpen: true }));
    expect(closed.side - open.side).toBe(SCROLL_MIN_NUMBERS_PX - SCROLL_MIN_PX);
  });
  test('200px 관측창과 고정 줄, 최소 글 칸이 들어가지 않으면 tight', () => {
    expect(observeLayout(col({ availH: 300 }))).toEqual({ side: MIN_CIRCLE_PX, tight: true, sideBySide: false });
  });
  test('경고와 안내의 높이는 줄 수와 틈으로 센다', () => {
    // free = 500 − 110 − 45 − 44 − 6×4 = 277, side = 277 − 88 = 189 < 200 → tight
    expect(observeLayout(col({ availH: 500, warnH: 45, guidanceH: 44 })).tight).toBe(true);
    // free = 600 − 110 − 45 − 44 − 24 = 377, side = 289
    expect(observeLayout(col({ availH: 600, warnH: 45, guidanceH: 44 }))).toEqual({ side: 289, tight: false, sideBySide: false });
  });
});

describe('shortFallback (전체 검토 고침 9): 본문 높이가 200 에 못 미치는 전체 스크롤', () => {
  const base = { fixedRowsH: fixedRows(true), warnH: 41, guidanceH: 44, wide: true, numbersOpen: false };
  test.each([
    [552, 138, true], // 568×320
    [552, 199, true],
    [624, 228, false], // 640×360: 나란히
    [344, 408, false], // 세로 tight 이지만 높이는 충분
  ])('%i×%i → %s', (availW, availH, want) => {
    const i = { ...base, availW, availH, wide: availW > availH };
    expect(shortFallback(i, observeLayout(i))).toBe(want);
  });
});
