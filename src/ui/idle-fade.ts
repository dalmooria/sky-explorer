/**
 * 입력이 한동안 없으면 body 에 `quiet` 클래스를 붙인다. 화면의 조작 도구는 이 클래스를 보고 흐려진다
 * (index.html 의 `.idle-fade`). 입력이 오면 바로 떼고 다시 기다린다. 돌려주는 함수로 멈춘다.
 */
export const IDLE_FADE_MS = 3500;

const INPUT_EVENTS = ['pointermove', 'pointerdown', 'keydown', 'touchstart', 'wheel'] as const;

export function startIdleFade(target: HTMLElement, delayMs = IDLE_FADE_MS): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const wake = () => {
    target.classList.remove('quiet');
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      target.classList.add('quiet');
    }, delayMs);
  };
  const options: AddEventListenerOptions = { passive: true, capture: true };
  for (const type of INPUT_EVENTS) window.addEventListener(type, wake, options);
  wake();
  return () => {
    for (const type of INPUT_EVENTS) window.removeEventListener(type, wake, options);
    if (timer !== null) clearTimeout(timer);
    timer = null;
    target.classList.remove('quiet');
  };
}
