export interface Toast {
  /** 짧은 알림 하나. 둘째가 오면 글을 바꾸고 시간을 다시 잰다. 빈 글이면 감춘다. 글은 textContent 로만 넣는다. */
  show(text: string, opts?: { ms?: number }): void;
  /**
   * 보이는 알림이 있으면 그 뒤에 붙인다("{지금 글} {text}"), 시간은 다시 재고 적어도 JOINED_MS. 없으면 show 와 같다.
   * 같은 때 일어난 두 결과(가져오기의 결과와 미션이 끝난 일)가 서로 지우지 않게 쓴다. 빈 글이면 아무것도 하지 않는다.
   * 지금 글이 이미 그 문장으로 끝나면 다시 붙이지 않는다.
   */
  append(text: string, opts?: { ms?: number }): void;
  /** 지금 알림이 보이는가. 스스로 뜨는 알림(어두운 하늘 알림)이 다른 알림을 지우지도 그 뒤에 붙지도 않고 차례를 기다리는 데 쓴다. */
  showing(): boolean;
  /** 지금 보이는 글. 보이는 알림이 없으면 ''. 자기가 띄운 알림만 걷으려는 쪽(어두운 하늘 알림)이 쓴다. */
  text(): string;
  destroy(): void;
}

export const TOAST_MS = 4000;
/** 두 문장을 이은 알림이 보이는 가장 짧은 시간. */
export const JOINED_MS = 6000;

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

  const show = (text: string, opts?: { ms?: number }) => {
    clear();
    if (text === '') {
      hide();
      return;
    }
    el.textContent = text;
    el.hidden = false;
    timer = setTimeout(hide, opts?.ms ?? TOAST_MS);
  };

  return {
    show,
    append(text, opts) {
      if (text === '') return;
      const current = el.hidden ? '' : (el.textContent ?? '');
      if (current === '') {
        show(text, opts);
        return;
      }
      // 이미 끝에 같은 문장이 있으면 다시 붙이지 않고 시간만 다시 잰다
      const joined = current === text || current.endsWith(` ${text}`) ? current : `${current} ${text}`;
      show(joined, { ms: Math.max(JOINED_MS, opts?.ms ?? 0) });
    },
    showing: () => !el.hidden,
    text: () => (el.hidden ? '' : (el.textContent ?? '')),
    destroy() {
      clear();
      wrap.remove();
    },
  };
}
