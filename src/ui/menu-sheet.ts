import type { Controls } from './controls';
import { button, div } from './dom';
import type { Overlays } from './overlays';

export interface MenuSheet {
  open(): void;
  close(): void;
  isOpen(): boolean;
  /** 다른 곳에서 바뀐 설정을 눌림 단추에 비춘다(열려 있을 때도). 예: 정렬 자료가 와서 그림이 켜졌다. */
  refresh(): void;
  destroy(): void;
}

export interface MenuSheetDeps {
  container: HTMLElement;
  overlays: Pick<Overlays, 'register'>;
  controls: Pick<Controls, 'options' | 'setOptions'>;
  /** "올려다보면 하늘 보기": 저장과 시점 전환은 부르는 쪽이 맡는다. */
  autoSkyView: { get(): boolean; set(on: boolean): void };
  onJournal(): void;
  onSkyCompare(): void;
  onMission(): void;
  onSources(): void;
  /** 사용자가 닫았을 때(닫기, Escape, 항목 선택) 초점을 돌려줄 곳: "메뉴" 단추. 부모가 닫은 때는 옮기지 않는다. */
  returnFocus?: () => void;
  /** false 면 열지 않는다(화면이나 대화 상자가 열려 있을 때). 없으면 늘 연다. */
  canOpen?: () => boolean;
}

const TITLE = '메뉴';

/**
 * 메뉴: 위 오른쪽 판에서 덜어 낸 잔일(도감, 비교, 미션, 자료 출처, 켜고 끄기)을 한 곳에 모은 시트.
 * 항목을 누르면 먼저 닫고 콜백을 한 번 부른다. 켜고 끄는 네 단추는 누른 채로 두고 닫지 않는다.
 * 넘치면 .ms-scroll 안에서만 스크롤하고 "닫기"는 바깥이라 늘 보인다.
 */
export function createMenuSheet(deps: MenuSheetDeps): MenuSheet {
  const root = div('ctl-panel menu-sheet');
  root.hidden = true;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', TITLE);
  const title = document.createElement('h2');
  title.className = 'ms-title';
  title.textContent = TITLE;
  title.tabIndex = -1;

  const scroll = div('ms-scroll');
  const choose = (text: string, call: () => void) => {
    const b = button('ctl-btn ms-item', text);
    b.addEventListener('click', () => {
      if (!opened) return; // 이미 닫혔다: 두 번째 누름이 콜백을 또 부르지 않게
      close();
      call();
    });
    return b;
  };
  const rule = document.createElement('hr');
  rule.className = 'ms-rule';
  const syncs: Array<() => void> = [];
  const toggle = (text: string, read: () => boolean, flip: () => void) => {
    const b = button('ctl-btn ctl-toggle ms-item', text);
    const sync = () => b.setAttribute('aria-pressed', String(read()));
    sync();
    syncs.push(sync);
    b.addEventListener('click', () => {
      flip();
      sync();
    });
    return b;
  };
  scroll.append(
    choose('도감', () => deps.onJournal()),
    choose('하늘 비교', () => deps.onSkyCompare()),
    choose('미션', () => deps.onMission()),
    choose('자료 출처', () => deps.onSources()),
    rule,
    toggle('별자리 선', () => deps.controls.options().lines, () => deps.controls.setOptions({ ...deps.controls.options(), lines: !deps.controls.options().lines })),
    toggle('별자리 이름', () => deps.controls.options().names, () => deps.controls.setOptions({ ...deps.controls.options(), names: !deps.controls.options().names })),
    toggle('별자리 그림', () => deps.controls.options().art, () => deps.controls.setOptions({ ...deps.controls.options(), art: !deps.controls.options().art })),
    toggle('올려다보면 하늘 보기', () => deps.autoSkyView.get(), () => deps.autoSkyView.set(!deps.autoSkyView.get())),
  );
  const actions = div('ms-actions');
  const closeBtn = button('ctl-btn ms-close', '닫기');
  closeBtn.addEventListener('click', () => close());
  actions.append(closeBtn);
  root.append(title, scroll, actions);
  deps.container.append(root);

  let opened = false;
  const handle = deps.overlays.register('menu-sheet', 'sheet', (reason) => {
    reset();
    if (reason === 'user') deps.returnFocus?.(); // Escape. 'parent' 와 'replaced' 는 초점을 옮기지 않는다.
  });
  function reset(): void {
    opened = false;
    root.hidden = true;
  }
  function close(): void {
    if (!opened) return;
    reset();
    handle.closed();
    deps.returnFocus?.();
  }

  return {
    refresh() {
      for (const sync of syncs) sync();
    },
    open() {
      if (opened || !(deps.canOpen?.() ?? true)) return;
      for (const sync of syncs) sync(); // 다른 곳에서 바뀐 설정을 비춘다
      opened = true;
      root.hidden = false;
      handle.opened();
      title.focus();
    },
    close,
    isOpen: () => opened,
    destroy() {
      if (opened) {
        reset();
        handle.closed();
      }
      root.remove();
    },
  };
}
