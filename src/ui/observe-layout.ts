import { MIN_CIRCLE_PX } from '../observe/frame';

/** 글 칸(스크롤 영역)에 남겨 두는 최소 높이. 수치가 열려 있으면 더 크게. */
export const SCROLL_MIN_PX = 88;
export const SCROLL_MIN_NUMBERS_PX = 160;
export const GAP_PX = 4;
/** 나란히 놓을 때 오른쪽 글 열의 최소 너비. */
export const RIGHT_COLUMN_MIN_PX = 240;
/** 나란히 놓을 때 관측창과 글 열 사이의 틈(observe-screen.css 의 column-gap). */
export const COLUMN_GAP_PX = 10;
/** 나란히 놓을 때 관측창이 차지할 수 있는 너비의 비율(글 열이 40% 를 남긴다). */
export const MAX_SIDE_SHARE = 0.6;
/** 낮은 가로 화면(폰). */
export const WIDE_MAX_HEIGHT_PX = 480;
/** 넓은 화면(데스크톱). */
export const WIDE_MIN_WIDTH_PX = 900;

/** 화면 전체(viewport)가 나란히 놓기에 알맞은가: 너비 > 높이이고 (높이 ≤ 480 이거나 너비 ≥ 900). */
export function isWideViewport(width: number, height: number): boolean {
  return width > height && (height <= WIDE_MAX_HEIGHT_PX || width >= WIDE_MIN_WIDTH_PX);
}

export interface LayoutInput {
  /** 본문(위 왼쪽 판과 아래 판 사이)의 안쪽 크기 */
  availW: number;
  availH: number;
  /** 이름 줄 + 근사 표시 + 단추 줄의 높이(관측창, 해 경고, 안내, 글 칸을 뺀 고정 줄) */
  fixedRowsH: number;
  /** 해 경고 문장의 높이(없으면 0). 어떤 모드에서도 스크롤 밖에 있는 고정 줄이다. */
  warnH: number;
  /** 나머지 안내 칸의 높이(없으면 0). 모드와 상관없이 잰 값 */
  guidanceH: number;
  /** 화면이 나란히 놓기에 알맞은가(`isWideViewport`) */
  wide: boolean;
  numbersOpen: boolean;
}

export interface LayoutResult {
  /** 관측창 한 변(200 이상) */
  side: number;
  /**
   * 나란히가 아니면(세로): 이름 줄 아래 전체가 스크롤한다(관측창 200px).
   * 나란히이면: 안내 칸이 글 칸 안으로 들어가 함께 스크롤한다(해 경고는 밖에 남는다).
   * tight 가 아니면 글 칸은 늘 최소 높이 이상이다.
   */
  tight: boolean;
  /** 관측창을 왼쪽, 글을 오른쪽 열에 놓는가. 넓은 화면이어도 높이가 200 에 못 미치거나 글 열이 240 보다 좁아지면 거짓(세로 배치로 물러난다). */
  sideBySide: boolean;
}

/**
 * 순수한 배치 결정. 고정 줄(해 경고, 안내) 아래에 글 칸의 최소 높이를 먼저 남기고, 나머지에서 관측창을 정한다.
 * 관측창이 200px 보다 작아져야 하면 줄이지 않고 tight 로 돌린다.
 */
export function observeLayout(i: LayoutInput): LayoutResult {
  const reserve = i.numbersOpen ? SCROLL_MIN_NUMBERS_PX : SCROLL_MIN_PX;
  if (i.wide) {
    if (i.availH < MIN_CIRCLE_PX) return { side: MIN_CIRCLE_PX, tight: true, sideBySide: false };
    // 글 열은 틈을 빼고도 240 이상 남긴다. 그러면 관측창이 200 에 못 미치는 너비(450 미만)에서는 세로 배치로 물러난다.
    const side = Math.floor(Math.min(i.availH, i.availW * MAX_SIDE_SHARE, i.availW - RIGHT_COLUMN_MIN_PX - COLUMN_GAP_PX));
    if (side >= MIN_CIRCLE_PX) {
      // 오른쪽 열: 이름 줄, 단추 줄, 근사 표시, 해 경고, 안내, 글 칸(빈 칸도 틈을 차지한다)
      const need = i.fixedRowsH + i.warnH + i.guidanceH + 5 * GAP_PX + reserve;
      return { side, tight: need > i.availH, sideBySide: true };
    }
  }
  const gaps = (4 + (i.warnH > 0 ? 1 : 0) + (i.guidanceH > 0 ? 1 : 0)) * GAP_PX;
  const free = i.availH - i.fixedRowsH - i.warnH - i.guidanceH - gaps; // 관측창과 글 칸이 나눌 높이
  const side = Math.floor(Math.min(i.availW, free - reserve));
  if (side < MIN_CIRCLE_PX) return { side: MIN_CIRCLE_PX, tight: true, sideBySide: false };
  return { side, tight: false, sideBySide: false };
}

/**
 * 전체 스크롤(나란히가 아니고 tight)인데 본문 높이가 200 에도 못 미치는가(568×320 같은 낮은 가로 화면).
 * 이때는 위에 붙는 줄(이름 줄 44 + 근사 표시 22 + 해 경고 약 41)이 화면을 거의 다 가린다:
 * 이름 줄은 붙이지 않고 함께 스크롤하게 하고, 근사 표시와 해 경고만 위에 붙인다.
 */
export function shortFallback(i: Pick<LayoutInput, 'availH'>, r: LayoutResult): boolean {
  return r.tight && !r.sideBySide && i.availH < MIN_CIRCLE_PX;
}
