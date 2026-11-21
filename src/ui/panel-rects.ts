export interface PanelRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 지금 보이는 조절 판(`.ctl-panel`)의 화면 사각형(크기가 0 인 것은 뺀다). */
export function visiblePanelRects(root: ParentNode): PanelRect[] {
  const rects: PanelRect[] = [];
  for (const el of root.querySelectorAll('.ctl-panel')) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) rects.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  }
  return rects;
}

/**
 * 보이는 조절 판(`.ctl-panel`)의 화면 사각형을 알린다. 매 프레임 재지 않고, 자리가 바뀔 수 있을 때만
 * (창 크기, 목록 열고 닫기, 안내 보이고 숨기기, 판 크기 변화) 다시 재서 알린다. 한 번에 몰리면 한 번만.
 */
export function watchPanelRects(
  root: HTMLElement,
  onChange: (rects: PanelRect[]) => void,
  schedule: (cb: () => void) => void = (cb) => void window.requestAnimationFrame(cb),
): () => void {
  let pending = false;
  let stopped = false;
  const observed = new Set<Element>();
  let resizeObserver: ResizeObserver | null = null;

  const measure = () => {
    pending = false;
    if (stopped) return;
    const rects: PanelRect[] = [];
    for (const el of root.querySelectorAll('.ctl-panel')) {
      if (resizeObserver && !observed.has(el)) {
        observed.add(el);
        resizeObserver.observe(el);
      }
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) rects.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    }
    onChange(rects);
  };
  const request = () => {
    if (pending || stopped) return;
    pending = true;
    schedule(measure);
  };

  if (typeof ResizeObserver === 'function') resizeObserver = new ResizeObserver(request);
  // 감추기·열기(hidden, class)만 본다. style 은 보지 않는다: 이름표가 매번 style 을 바꾸므로 되먹임이 생긴다.
  // 글 바뀜(childList)도 보지 않는다: 크기가 바뀌면 ResizeObserver 가 알린다.
  const mutations = new MutationObserver((records) => {
    if (records.some((r) => (r.target as Element).closest?.('.ctl-panel, .ctl-dock'))) request();
  });
  mutations.observe(root, { subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] });
  window.addEventListener('resize', request);
  window.addEventListener('orientationchange', request);
  measure();

  return () => {
    stopped = true;
    mutations.disconnect();
    resizeObserver?.disconnect();
    window.removeEventListener('resize', request);
    window.removeEventListener('orientationchange', request);
  };
}
