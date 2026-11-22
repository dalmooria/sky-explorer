/**
 * 위 왼쪽 판, 아래 판, 아래 받침 전체의 높이(px)와 위 오른쪽 판의 높이·너비를 container 의 CSS 변수로 알린다.
 * 지도 화면이 이 두 판을 가리지 않게 안쪽 여백을 이 값으로 잡는다.
 * 활동 막대가 키가 클 수 있는 높이(`--activity-bar-max`)도 잰다: 위 판(위 왼쪽, 가로로 겹치면 위 오른쪽) 아래 4px부터 받침의 바닥까지에서
 * 받침의 나머지(낮 안내, 아래 판, 틈)를 뺀 값이다. 낮은 화면의 CSS 만 쓴다(activity-bar.css).
 * 판의 크기가 바뀌거나 창 크기가 바뀌면 다시 잰다. 돌려주는 함수가 감시를 멈춘다.
 */
export function watchLayoutVars(container: HTMLElement): () => void {
  let stopped = false;
  const measure = () => {
    if (stopped) return;
    const top = container.querySelector('.ctl-top-left')?.getBoundingClientRect().height ?? 0;
    const bottom = container.querySelector('.ctl-bottom')?.getBoundingClientRect().height ?? 0;
    container.style.setProperty('--top-panel-height', `${Math.round(top)}px`);
    container.style.setProperty('--bottom-panel-height', `${Math.round(bottom)}px`);
    // 받침 전체(활동 막대, 낮 안내, 아래 판)의 높이: 알림이 그 위에 뜬다.
    const dock = container.querySelector('.ctl-dock')?.getBoundingClientRect().height ?? 0;
    container.style.setProperty('--dock-height', `${Math.round(dock)}px`);
    // 위 오른쪽 판의 크기: 하늘 비교의 쪽 이름표가 그 아래나 옆으로 비킨다.
    const topRight = container.querySelector('.ctl-top-right')?.getBoundingClientRect();
    container.style.setProperty('--top-right-height', `${Math.round(topRight?.height ?? 0)}px`);
    container.style.setProperty('--top-right-width', `${Math.round(topRight?.width ?? 0)}px`);
    // 활동 막대의 최대 높이: 받침 바닥 - (위 판 바닥 + 4px) - (받침 높이 - 막대 높이). 막대가 줄어도 받침의 나머지는 그대로라 값이 흔들리지 않는다.
    const dockEl = container.querySelector('.ctl-dock')?.getBoundingClientRect();
    const barEl = container.querySelector('.activity-bar');
    const topLeftEl = container.querySelector('.ctl-top-left')?.getBoundingClientRect();
    if (dockEl && dockEl.height > 0 && topLeftEl && barEl) {
      const upper = container.querySelector('.ctl-dock-upper')?.getBoundingClientRect();
      let topBottom = topLeftEl.bottom;
      if (topRight && upper && topRight.height > 0 && topRight.right > upper.left && topRight.left < upper.right) topBottom = Math.max(topBottom, topRight.bottom);
      const barH = barEl.getBoundingClientRect().height;
      const max = Math.floor(dockEl.bottom - (topBottom + 4) - (dockEl.height - barH));
      container.style.setProperty('--activity-bar-max', `${Math.max(max, 0)}px`);
    } else container.style.removeProperty('--activity-bar-max');
  };
  measure();
  window.addEventListener('resize', measure);
  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(measure);
    for (const el of container.querySelectorAll('.ctl-top-left, .ctl-top-right, .ctl-bottom, .ctl-dock, .activity-bar')) observer.observe(el);
  }
  return () => {
    stopped = true;
    window.removeEventListener('resize', measure);
    observer?.disconnect();
  };
}
