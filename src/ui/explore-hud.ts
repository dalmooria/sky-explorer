import type { Explorer } from '../explore/explorer';
import { shouldIgnoreKey } from '../input/key-filter';
import { STICK_RADIUS_PX, type PointerZones } from '../input/pointer-zones';
import { button, div } from './dom';

export const HINT_TOUCH = '왼쪽을 누른 채 밀면 걸어. 오른쪽을 밀면 둘러봐.';
export const HINT_KEYS = 'W, A, S, D로 걷고, 끌어서 둘러봐.';

const MOVE_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

interface Deps {
  container: HTMLElement;
  explorer: Explorer;
  zones: Pick<PointerZones, 'onStick'>;
  touch: boolean;
  /** 걷기·시선 입력을 받는 중인가(지도가 열려 있으면 false). 없으면 늘 true. */
  inputEnabled?: () => boolean;
  /** "메뉴" 단추를 눌렀다. */
  onMenu?: () => void;
  /** 첫 사용 안내를 보일지(기본 true). false 면 한 번도 보이지 않는다(첫 안내 마당이 대신 말한다). */
  showHint?: boolean;
}

export interface ExploreHud {
  /** 위 오른쪽 판의 "메뉴" 단추. 메뉴가 닫힐 때 초점이 돌아오는 곳. */
  menuButton: HTMLButtonElement;
  /** 메뉴가 열려 있는지에 맞춰 aria-expanded 를 바꾼다. */
  setMenuOpen(open: boolean): void;
  /** 시점 버튼을 쓸 수 있게 하거나 막는다(하늘 비교 중). 막으면 aria-disabled 이고 눌러도 아무 일도 없다. */
  setModeEnabled(on: boolean): void;
  destroy(): void;
}

/** 시점 버튼, "메뉴" 버튼, 스틱 그림, 조작 안내. 버튼은 위 오른쪽 판(`.ctl-top-right`) 안에 둔다. */
export function createExploreHud(deps: Deps): ExploreHud {
  const { container, explorer } = deps;
  const panel = container.querySelector<HTMLElement>('.ctl-top-right') ?? container;

  const modeBtn = button('ctl-btn ctl-toggle explore-mode-btn', '');
  const syncMode = () => {
    modeBtn.textContent = explorer.state().mode === 'walk' ? '하늘 보기' : '걷기';
  };
  syncMode();
  let modeEnabled = true;
  modeBtn.addEventListener('click', () => {
    if (modeEnabled) explorer.toggleMode();
  });

  const menuBtn = button('ctl-btn explore-menu-btn', '메뉴');
  menuBtn.setAttribute('aria-haspopup', 'dialog');
  menuBtn.setAttribute('aria-expanded', 'false');
  menuBtn.addEventListener('click', () => deps.onMenu?.());
  panel.append(modeBtn, menuBtn);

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
    const hidden = dismissed || deps.showHint === false || explorer.state().mode !== 'walk';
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
    menuButton: menuBtn,
    setMenuOpen(open) {
      const v = String(open);
      if (menuBtn.getAttribute('aria-expanded') !== v) menuBtn.setAttribute('aria-expanded', v);
    },
    setModeEnabled(on) {
      modeEnabled = on;
      if (on) modeBtn.removeAttribute('aria-disabled');
      else modeBtn.setAttribute('aria-disabled', 'true');
    },
    destroy() {
      offState();
      offView();
      offStick();
      if (onKey) window.removeEventListener('keydown', onKey);
      modeBtn.remove();
      menuBtn.remove();
      stickEl.remove();
      hint.remove();
    },
  };
}
