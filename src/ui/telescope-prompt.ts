import type { Explorer } from '../explore/explorer';
import type { ConditionStore } from '../state/conditions';
import { button } from './dom';

export interface TelescopePrompt {
  /** 화면이 열리고 닫혀 `suppressed()` 의 답이 바뀌었을 때 앱이 부른다. */
  sync(): void;
  /** 보이는 동안 단추에 초점을 준다(목록을 닫은 뒤 돌려줄 때). 숨어 있으면 아무것도 하지 않는다. */
  focus(): void;
  destroy(): void;
}

export interface TelescopePromptDeps {
  container: HTMLElement;
  explorer: Pick<Explorer, 'state' | 'subscribe'>;
  store: Pick<ConditionStore, 'get'>;
  /** 지금 대상이 있으면 그 id, 없으면 null. */
  onUse: (targetId: string | null) => void;
  /** true 인 동안 숨긴다(화면이나 대화 상자가 열려 있을 때). 없으면 늘 false. */
  suppressed?: () => boolean;
}

/** 망원경 2.5 m 안, 걷기 시점에서만 나타나는 "망원경 보기" 버튼(R13). */
export function createTelescopePrompt(deps: TelescopePromptDeps): TelescopePrompt {
  const { explorer, store } = deps;
  const btn = button('ctl-btn telescope-prompt', '망원경 보기');
  btn.hidden = true;
  btn.addEventListener('click', () => deps.onUse(store.get().targetId));
  deps.container.append(btn);

  const sync = () => {
    const s = explorer.state();
    const hidden = !(s.nearTelescope && s.mode === 'walk') || (deps.suppressed?.() ?? false);
    if (btn.hidden !== hidden) btn.hidden = hidden; // 같은 값을 다시 쓰지 않는다
  };
  sync();
  const off = explorer.subscribe(sync);
  return {
    sync,
    focus() {
      if (!btn.hidden && btn.isConnected) btn.focus();
    },
    destroy() {
      off();
      btn.remove();
    },
  };
}
