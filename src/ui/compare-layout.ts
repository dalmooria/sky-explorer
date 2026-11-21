import { MIN_CIRCLE_PX } from '../observe/frame';

/** 나란히 놓을 때 두 칸 사이의 틈(compare-screen.css 의 column-gap). */
export const PANE_GAP_PX = 16;
/** 나란히 놓는 화면: 가로가 이만큼 이상이고, 가로가 세로보다 길고, 세로가 이만큼 이상. */
export const SIDE_MIN_WIDTH_PX = 900;
export const SIDE_MIN_HEIGHT_PX = 600;

export interface CompareLayoutInput {
  /** 화면 전체(viewport)의 크기: 나란히인지 넘기기인지는 이것만으로 정한다. */
  viewportW: number;
  viewportH: number;
  /** 본문(위 왼쪽 판과 아래 판 사이)의 안쪽 크기 */
  availW: number;
  availH: number;
  /** 관측창이 아닌 고정 줄(이름 줄, 탭, 칸 제목, 근사 표시, 단추 줄, 글 칸의 몫)의 높이 */
  fixedRowsH: number;
}

export interface CompareLayout {
  /** side: 두 칸이 나란히(같은 크기의 정사각형). flip: 한 칸씩 넘겨 본다. */
  mode: 'side' | 'flip';
  /** 관측창 한 변(200 이상의 정수) */
  side: number;
  /** 한 변 200 이 들어가지 않아 본문 전체가 스크롤한다. */
  scroll: boolean;
}

const finite = (x: number): number => (Number.isFinite(x) ? x : 0);

/**
 * 순수한 배치 결정. side: 가로 ≥ 900, 가로 > 세로, 세로 ≥ 600 (뷰포트 기준). 그 밖은 flip.
 * 쓸 수 있는 높이에서 고정 줄을 뺀 값을 h 라 할 때 한 변은 side 면 min((availW − 16) ÷ 2, h), flip 이면 min(availW, h) 를 내림한 값.
 * 200 보다 작으면(재지 못한 값 포함) 200 으로 하고 scroll.
 */
export function compareLayout(i: CompareLayoutInput): CompareLayout {
  const vw = finite(i.viewportW);
  const vh = finite(i.viewportH);
  const mode: CompareLayout['mode'] = vw >= SIDE_MIN_WIDTH_PX && vw > vh && vh >= SIDE_MIN_HEIGHT_PX ? 'side' : 'flip';
  const h = finite(i.availH) - finite(i.fixedRowsH);
  const w = finite(i.availW);
  const raw = Math.floor(mode === 'side' ? Math.min((w - PANE_GAP_PX) / 2, h) : Math.min(w, h));
  // NaN 도 여기서 걸린다(비교가 거짓)
  if (!(raw >= MIN_CIRCLE_PX)) return { mode, side: MIN_CIRCLE_PX, scroll: true };
  return { mode, side: raw, scroll: false };
}
