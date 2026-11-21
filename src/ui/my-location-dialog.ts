import type { Place } from '../astro/types';
import type { LocationFailure, requestMyLocation } from '../location/my-location';
import { button, div } from './dom';

export const LOCATION_REASON =
  '지금 있는 곳의 하늘을 보여줄게. 받은 위치는 이 기기에서 하늘을 계산하는 데만 쓰고, 앱 서버로 보내지 않아.';

const WAITING = '위치를 찾는 중이야…';
const TZ_NOTICE = '이 기기의 시간대를 알 수 없어서 세계 표준시로 보여줄게.';
const DENIED = '위치를 알려 주지 않아도 괜찮아. 지도에서 도시를 골라 보자.';
const NOT_FOUND = '지금은 위치를 찾지 못했어. 지도에서 도시를 골라 보자.';
const NOT_SUPPORTED = '이 브라우저에서는 위치를 받을 수 없어. 지도에서 도시를 골라 보자.';

const FAILURE_TEXT: Record<LocationFailure, string> = {
  denied: DENIED,
  timeout: NOT_FOUND,
  unavailable: NOT_FOUND,
  unsupported: NOT_SUPPORTED,
  insecure: NOT_SUPPORTED,
};

/**
 * "내 위치" 대화 상자. 열기만 해서는 아무것도 묻지 않고, "위치 알려 주기"를 눌러야 `request` 가 한 번 불린다.
 * 기다리는 동안에도 "도시에서 고를래"는 눌린다(브라우저의 허용 창이 떠 있으면 시간 제한이 돌지 않는다).
 */
export function openMyLocationDialog(deps: {
  container: HTMLElement;
  request: () => ReturnType<typeof requestMyLocation>;
  onPlace: (place: Place) => void;
  onChooseCity: () => void;
  /** 닫을 때 초점을 돌려줄 곳. 없으면 열기 전에 초점이 있던 곳. */
  returnFocus?: HTMLElement | null;
  /** 어떤 이유로든 대화 상자가 닫힐 때 한 번 불린다. */
  onClosed?: () => void;
}): { close(): void } {
  const previous = deps.returnFocus ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);

  const backdrop = div('loc-backdrop');
  const box = div('loc-dialog');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', '내 위치');
  backdrop.append(box);
  deps.container.append(backdrop);

  let closed = false;
  let requested = false;
  /** Escape 가 하는 일. 시간대 알림에서는 "알겠어"와 같다. */
  let onEscape: () => void = () => close();

  function close(): void {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    backdrop.remove();
    if (previous && previous.isConnected) previous.focus();
    deps.onClosed?.();
  }

  function show(text: string, buttons: HTMLButtonElement[], role?: 'status'): void {
    box.replaceChildren();
    const p = document.createElement('p');
    p.className = 'loc-text';
    p.textContent = text;
    if (role) p.setAttribute('role', role);
    const actions = div('loc-actions');
    actions.append(...buttons);
    box.append(p, actions);
    buttons[buttons.length - 1]?.focus();
  }

  function chooseCityButton(): HTMLButtonElement {
    const b = button('ctl-btn loc-btn', '도시에서 고를래');
    b.addEventListener('click', () => {
      if (closed) return;
      close();
      deps.onChooseCity();
    });
    return b;
  }

  function accept(place: Place): void {
    close();
    deps.onPlace(place);
  }

  function showAsk(): void {
    const ask = button('ctl-btn loc-btn loc-primary', '위치 알려 주기');
    ask.addEventListener('click', () => {
      if (closed || requested) return;
      requested = true;
      showWaiting();
      deps.request().then(onResult, () => onResult({ ok: false, reason: 'unavailable' }));
    });
    show(LOCATION_REASON, [chooseCityButton(), ask]);
    ask.focus();
  }

  function showWaiting(): void {
    show(WAITING, [chooseCityButton()], 'status');
  }

  function onResult(r: Awaited<ReturnType<typeof requestMyLocation>>): void {
    if (closed) return; // 기다리다 그만둔 뒤의 답은 쓰지 않는다.
    if (!r.ok) {
      show(FAILURE_TEXT[r.reason], [chooseCityButton()], 'status');
      return;
    }
    if (r.timeZoneFallback) {
      onEscape = () => accept(r.place);
      const ok = button('ctl-btn loc-btn loc-primary', '알겠어');
      ok.addEventListener('click', () => accept(r.place));
      show(TZ_NOTICE, [ok], 'status');
      return;
    }
    accept(r.place);
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      // 지도가 같은 Escape 로 닫히지 않게(지도는 defaultPrevented 를 본다) 먼저 받는다.
      e.preventDefault();
      onEscape();
      return;
    }
    if (e.key === 'Tab') {
      const items = [...box.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!box.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }
  document.addEventListener('keydown', onKey, true);

  showAsk();
  return { close };
}
