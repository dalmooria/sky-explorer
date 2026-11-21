import type { Explorer } from '../explore/explorer';
import { shouldIgnoreKey } from '../input/key-filter';
import { STICK_RADIUS_PX, type PointerZones } from '../input/pointer-zones';
import type { Settings } from '../state/settings';
import { button, div } from './dom';

export const HINT_TOUCH = '왼쪽을 누른 채 밀면 걸어. 오른쪽을 밀면 둘러봐.';
export const HINT_KEYS = 'W, A, S, D로 걷고, 끌어서 둘러봐.';

const MOVE_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

interface Deps {
  container: HTMLElement;
  explorer: Explorer;
  zones: Pick<PointerZones, 'onStick'>;
  settings: Settings;
  onSettings: (s: Settings) => void;
  touch: boolean;
  /** 걷기·시선 입력을 받는 중인가(지도가 열려 있으면 false). 없으면 늘 true. */
  inputEnabled?: () => boolean;
}

/** 시점 버튼, 자동 전환 켬·끔, 스틱 그림, 조작 안내. 버튼은 위 오른쪽 판(`.ctl-top-right`) 안에 둔다. */
export function createExploreHud(deps: Deps): { destroy(): void } {
  const { container, explorer } = deps;
  const panel = container.querySelector<HTMLElement>('.ctl-top-right') ?? container;
  let settings = { ...deps.settings };

  const modeBtn = button('ctl-btn ctl-toggle explore-mode-btn', '');
  const syncMode = () => {
    modeBtn.textContent = explorer.state().mode === 'walk' ? '하늘 보기' : '걷기';
  };
  syncMode();
  modeBtn.addEventListener('click', () => explorer.toggleMode());

  const autoBtn = button('ctl-btn ctl-toggle explore-auto-btn', '올려다보면 하늘 보기');
  const syncAuto = () => autoBtn.setAttribute('aria-pressed', String(settings.autoSkyView));
  syncAuto();
  autoBtn.addEventListener('click', () => {
    settings = { autoSkyView: !settings.autoSkyView };
    syncAuto();
    explorer.setAutoSkyView(settings.autoSkyView);
    deps.onSettings({ ...settings });
  });
  panel.append(modeBtn, autoBtn);

  // 스틱 그림: 누르지 못하는 겹침 층
  const stickEl = div('explore-stick');
  stickEl.hidden = true;
  const base = div('explore-stick-base');
  const knob = div('explore-stick-knob');
  base.style.width = base.style.height = `${STICK_RADIUS_PX * 2}px`;
  stickEl.append(base, knob);
  container.append(stickEl);

  // 안내: 이동이나 시선 입력이 한 번 오면 사라져 다시 나타나지 않는다.
  const hint = div('ctl-panel explore-hint');
  hint.textContent = deps.touch ? HINT_TOUCH : HINT_KEYS;
  container.append(hint);
  let dismissed = false;
  const syncHint = () => {
    const hidden = dismissed || explorer.state().mode !== 'walk';
    if (hint.hidden !== hidden) hint.hidden = hidden; // 같은 값을 다시 쓰면 패널 감시자가 매번 다시 잰다
  };
  syncHint();

  let offView: () => void = () => {};
  let onKey: ((e: KeyboardEvent) => void) | null = null;
  // 한 번 사라지면 다시 나타나지 않으므로 듣기를 모두 푼다.
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    offView();
    if (onKey) window.removeEventListener('keydown', onKey);
    onKey = null;
    syncHint();
  };

  const offState = explorer.subscribe(() => {
    syncMode();
    syncHint();
  });
  offView = explorer.onView(dismiss);
  const offStick = deps.zones.onStick((s) => {
    if (s) {
      stickEl.hidden = false;
      base.style.left = `${s.cx}px`;
      base.style.top = `${s.cy}px`;
      knob.style.left = `${s.kx}px`;
      knob.style.top = `${s.ky}px`;
      dismiss();
    } else {
      stickEl.hidden = true;
    }
  });
  // 지도가 열려 입력이 꺼진 동안의 키는 걷기가 아니므로 안내를 없애지 않는다.
  onKey = (e: KeyboardEvent) => {
    if (deps.inputEnabled && !deps.inputEnabled()) return;
    if (MOVE_CODES.has(e.code) && !shouldIgnoreKey(e, document)) dismiss();
  };
  window.addEventListener('keydown', onKey);

  return {
    destroy() {
      offState();
      offView();
      offStick();
      if (onKey) window.removeEventListener('keydown', onKey);
      modeBtn.remove();
      autoBtn.remove();
      stickEl.remove();
      hint.remove();
    },
  };
}
