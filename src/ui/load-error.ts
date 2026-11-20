import { SYSTEM_FONT } from '../sky/labels';

/** 불러오기에 실패하면 빈 화면 대신 이 문장과 "다시 시도" 버튼을 보여준다. */
export const LOAD_ERROR_MESSAGE = '별 지도를 불러오지 못했어. 다시 시도해 볼까?';
export const LOADING_MESSAGE = '별 지도를 펼치는 중이야.';

function panel(container: HTMLElement): HTMLElement {
  const el = document.createElement('div');
  el.className = 'status-panel';
  el.setAttribute('role', 'status');
  Object.assign(el.style, {
    position: 'absolute',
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
      await new Promise<void>((resolve) => {
        const text = document.createElement('p');
        text.textContent = LOAD_ERROR_MESSAGE;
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
        button.addEventListener('click', () => resolve(), { once: true });
        el.replaceChildren(text, button);
      });
    }
  } finally {
    el.remove();
  }
}
