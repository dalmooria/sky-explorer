export interface Toast {
  /** 짧은 알림 하나. 둘째가 오면 글을 바꾸고 시간을 다시 잰다. 빈 글이면 감춘다. 글은 textContent 로만 넣는다. */
  show(text: string, opts?: { ms?: number }): void;
  destroy(): void;
}

export const TOAST_MS = 4000;

/** 작은 알림. 한 번에 하나만 보이고, 화면 읽기 장치에 정중하게(polite) 알린다. 자리는 toast.css. */
export function createToast(deps: { container: HTMLElement }): Toast {
  // 읽어 주는 장치가 새 글을 알리려면 알림 영역이 늘 그려져 있어야 한다: 바깥 영역은 그대로 두고 안쪽 상자만 켜고 끈다.
  const wrap = document.createElement('div');
  wrap.className = 'toast';
  wrap.setAttribute('role', 'status');
  wrap.setAttribute('aria-live', 'polite');
  const el = document.createElement('div');
  el.className = 'toast-box';
  el.hidden = true;
  wrap.append(el);
  deps.container.append(wrap);

  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const hide = () => {
    clear();
    el.hidden = true;
    el.textContent = '';
  };

  return {
    show(text, opts) {
      clear();
      if (text === '') {
        hide();
        return;
      }
      el.textContent = text;
      el.hidden = false;
      timer = setTimeout(hide, opts?.ms ?? TOAST_MS);
    },
    destroy() {
      clear();
      wrap.remove();
    },
  };
}
