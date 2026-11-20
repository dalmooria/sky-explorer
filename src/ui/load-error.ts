import { SYSTEM_FONT } from '../sky/labels';

/** 불러오기에 실패하면 빈 화면 대신 이 문장과 "다시 시도" 버튼을 보여준다. */
export const LOAD_ERROR_MESSAGE = '별 지도를 불러오지 못했어. 다시 시도해 볼까?';
export const LOADING_MESSAGE = '별 지도를 펼치는 중이야.';
/** 자료는 받았지만 그 뒤에 알 수 없는 문제가 생겼을 때. */
export const START_ERROR_MESSAGE = '문제가 생겼어. 다시 시도해 볼까?';

function panel(container: HTMLElement): HTMLElement {
  const el = document.createElement('div');
  el.className = 'status-panel';
  el.setAttribute('role', 'status');
  Object.assign(el.style, {
    position: 'absolute',
    zIndex: '20', // 조절 판(z-index 5)이 이미 있어도 그 위에 보인다.
    left: '50%',
    top: '50%',
    transform: 'translate(-50%, -50%)',
    maxWidth: 'calc(100vw - 32px)',
    padding: '16px 20px',
    textAlign: 'center',
    color: '#e8ecf4',
    fontFamily: SYSTEM_FONT,
    fontSize: '17px',
    lineHeight: '1.5',
  });
  container.appendChild(el);
  return el;
}

/** 가운데에 안내 한 줄을 띄운다(예: WebGL 을 쓸 수 없는 기기). */
export function showMessage(container: HTMLElement, message: string): HTMLElement {
  const el = panel(container);
  el.textContent = message;
  return el;
}

/** el 안을 안내 문장과 "다시 시도" 버튼으로 바꾼다. 누르면 onRetry 를 한 번 부른다. */
function showRetry(el: HTMLElement, message: string, onRetry: () => void): void {
  const text = document.createElement('p');
  text.textContent = message;
  text.style.margin = '0 0 12px';
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = '다시 시도';
  Object.assign(button.style, {
    minWidth: '44px',
    minHeight: '44px',
    padding: '10px 20px',
    fontFamily: SYSTEM_FONT,
    fontSize: '17px',
    color: '#0b1020',
    background: '#e8ecf4',
    border: 'none',
    borderRadius: '22px',
    cursor: 'pointer',
  });
  button.addEventListener('click', () => onRetry(), { once: true });
  el.replaceChildren(text, button);
}

/**
 * 앱을 시작한다. 시작 도중 예상하지 못한 오류가 나면 빈 화면 대신 안내와 "다시 시도"를 보여준다.
 * "다시 시도"는 retry(기본: 페이지 새로 불러오기)를 부른다. 반쯤 만들어진 화면을 고쳐 쓰지 않는다.
 */
export async function runStartup(
  container: HTMLElement,
  start: () => Promise<void>,
  retry: () => void = () => window.location.reload(),
): Promise<void> {
  try {
    await start();
  } catch (err) {
    console.error(err);
    showRetry(panel(container), START_ERROR_MESSAGE, retry);
  }
}

/** load 가 성공할 때까지 기다린다. 실패할 때마다 안내와 "다시 시도" 버튼을 보여주고, 누르면 다시 부른다. */
export async function loadWithRetry<T>(container: HTMLElement, load: () => Promise<T>): Promise<T> {
  const el = panel(container);
  try {
    for (;;) {
      el.replaceChildren(LOADING_MESSAGE);
      try {
        return await load();
      } catch (err) {
        console.warn(err);
      }
      await new Promise<void>((resolve) => showRetry(el, LOAD_ERROR_MESSAGE, resolve));
    }
  } finally {
    el.remove();
  }
}
