import { MIN_CIRCLE_PX } from '../observe/frame';

/** 글 칸(스크롤 영역)에 남겨 두는 최소 높이. 수치가 열려 있으면 더 크게. */
export const SCROLL_MIN_PX = 88;
export const SCROLL_MIN_NUMBERS_PX = 160;
export const GAP_PX = 4;
/** 가로 화면에서 오른쪽 열의 최소 너비. */
export const RIGHT_COLUMN_MIN_PX = 240;

export interface LayoutInput {
  /** 본문(위 왼쪽 판과 아래 판 사이)의 안쪽 크기 */
  availW: number;
  availH: number;
  /** 이름 줄 + 근사 표시 + 단추 줄의 높이(관측창과 안내, 글 칸을 뺀 고정 줄) */
  fixedRowsH: number;
  /** 안내 칸의 높이(없으면 0). 모드와 상관없이 잰 값 */
  guidanceH: number;
  landscape: boolean;
  numbersOpen: boolean;
}

export interface LayoutResult {
  /** 관측창 한 변(200 이상) */
  side: number;
  /**
   * 세로: 이름 줄 아래 전체가 스크롤한다(관측창 200px). 가로: 안내가 글 칸 안으로 들어가 함께 스크롤한다.
   * tight 가 아니면 글 칸은 늘 최소 높이 이상이다.
   */
  tight: boolean;
}

/**
 * 순수한 배치 결정. 고정 줄(과 안내) 아래에 글 칸의 최소 높이를 먼저 남기고, 나머지에서 관측창을 정한다.
 * 관측창이 200px 보다 작아져야 하면 줄이지 않고 tight 로 돌린다.
 */
export function observeLayout(i: LayoutInput): LayoutResult {
  const reserve = i.numbersOpen ? SCROLL_MIN_NUMBERS_PX : SCROLL_MIN_PX;
  if (i.landscape) {
    const side = Math.max(MIN_CIRCLE_PX, Math.floor(Math.min(i.availH, i.availW - RIGHT_COLUMN_MIN_PX)));
    // 오른쪽 열: 이름 줄, 단추 줄, 근사 표시, 안내, 글 칸(빈 칸도 틈을 차지한다)
    const need = i.fixedRowsH + i.guidanceH + 4 * GAP_PX + reserve;
    return { side, tight: need > i.availH };
  }
  const gaps = (i.guidanceH > 0 ? 5 : 4) * GAP_PX;
  const free = i.availH - i.fixedRowsH - i.guidanceH - gaps; // 관측창과 글 칸이 나눌 높이
  const side = Math.floor(Math.min(i.availW, free - reserve));
  if (side < MIN_CIRCLE_PX) return { side: MIN_CIRCLE_PX, tight: true };
  return { side, tight: false };
}
