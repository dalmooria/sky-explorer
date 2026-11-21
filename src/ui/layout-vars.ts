/**
 * 위 왼쪽 판, 아래 판, 아래 받침 전체의 높이(px)와 위 오른쪽 판의 높이·너비를 container 의 CSS 변수로 알린다.
 * 지도 화면이 이 두 판을 가리지 않게 안쪽 여백을 이 값으로 잡는다.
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
  };
  measure();
  window.addEventListener('resize', measure);
  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(measure);
    for (const el of container.querySelectorAll('.ctl-top-left, .ctl-top-right, .ctl-bottom, .ctl-dock')) observer.observe(el);
  }
  return () => {
    stopped = true;
    window.removeEventListener('resize', measure);
    observer?.disconnect();
  };
}
