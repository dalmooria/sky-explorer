import type { Explorer } from '../explore/explorer';
import { STICK_RADIUS_PX, type PointerZones } from '../input/pointer-zones';
import { button, div } from './dom';

interface Deps {
  container: HTMLElement;
  explorer: Explorer;
  zones: Pick<PointerZones, 'onStick'>;
  /** "메뉴" 단추를 눌렀다. */
  onMenu?: () => void;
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

/** 시점 버튼, "메뉴" 버튼, 스틱 그림. 버튼은 위 오른쪽 판(`.ctl-top-right`) 안에 둔다. */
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

  const offState = explorer.subscribe(syncMode);
  const offStick = deps.zones.onStick((s) => {
    if (s) {
      stickEl.hidden = false;
      base.style.left = `${s.cx}px`;
      base.style.top = `${s.cy}px`;
      knob.style.left = `${s.kx}px`;
      knob.style.top = `${s.ky}px`;
    } else {
      stickEl.hidden = true;
    }
  });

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
      offStick();
      modeBtn.remove();
      menuBtn.remove();
      stickEl.remove();
    },
  };
}
