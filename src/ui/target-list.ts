import { observability, sortByObservability, type Observability, type ObservabilityInfo } from '../astro/observability';
import { createSkyTable, suggest, type SkyTable, type Suggestion } from '../astro/suggest';
import type { Place } from '../astro/types';
import type { ConditionStore } from '../state/conditions';
import { TARGETS, type Target, type TargetKind } from '../targets/targets';
import { button, div } from './dom';
import type { CloseReason, Overlays } from './overlays';
import { STATE_TEXT, suggestionText } from './target-sheet';

/** 순서를 다시 놓는 가장 짧은 간격. 재생 중 줄이 뛰어다니지 않게 한다. */
export const REORDER_MIN_MS = 1000;
export const NO_GOOD_TEXT = '지금은 보기 좋은 대상이 없어.';

const KIND_LABEL: Record<TargetKind, string> = {
  moon: '달',
  planet: '행성',
  double: '이중성',
  openCluster: '성단',
  globular: '성단',
  nebula: '성운',
  galaxy: '은하',
};

export interface TargetList {
  open(): void;
  close(): void;
  isOpen(): boolean;
  destroy(): void;
}

export interface TargetListDeps {
  container: HTMLElement;
  store: ConditionStore;
  overlays: Pick<Overlays, 'register'>;
  /** 줄을 눌렀다. 그 전에 store.setTarget 이 불렸다. */
  onPick: (targetId: string) => void;
  /** 앱이 재생을 멈추고 순간을 옮긴다. */
  onGoTo: (instant: Date) => void;
  /** 열림이 바뀐 뒤(조율자에 알린 다음) 불린다. 닫힌 뒤 초점을 돌려주는 데 쓴다. */
  onOpenChange?: (open: boolean, reason?: CloseReason) => void;
  /** 순서 바꿈 간격을 재는 시계(ms). 시험이 바꿔 끼운다. */
  now?: () => number;
  /** 뒤따르는 순서 바꿈을 예약한다(돌려주는 함수가 취소). 기본은 setTimeout. */
  schedule?: (fn: () => void, ms: number) => () => void;
}

interface Row {
  target: Target;
  btn: HTMLButtonElement;
  stateEl: HTMLElement;
}

const placeKey = (p: Place) => `${p.id}|${p.latDeg}|${p.lonDeg}|${p.timeZone}`;

/** 관측 대상 목록 화면: 지금 보기 좋은 순서로 모든 대상을 보여 준다. 지도 화면처럼 위 왼쪽 판과 아래 판 사이를 채운다. */
export function createTargetList(deps: TargetListDeps): TargetList {
  const { container, store } = deps;
  const now = deps.now ?? (() => performance.now());
  const schedule =
    deps.schedule ??
    ((fn: () => void, ms: number) => {
      const id = setTimeout(fn, ms);
      return () => clearTimeout(id);
    });

  // ---- 뼈대: 머리(제목, 닫기)는 스크롤 바깥, 목록만 스크롤한다.
  const root = div('target-list');
  root.hidden = true;
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', '관측 대상');
  const head = div('tl-head');
  const title = document.createElement('h2');
  title.className = 'tl-title';
  title.textContent = '관측 대상';
  const closeBtn = button('ctl-btn tl-close', '닫기');
  closeBtn.addEventListener('click', () => close('user'));
  head.append(title, closeBtn);

  const scroll = div('tl-scroll');
  const noneEl = document.createElement('p');
  noneEl.className = 'tl-none';
  noneEl.textContent = NO_GOOD_TEXT;
  noneEl.hidden = true;
  const goBtn = button('ctl-btn tl-goto', '');
  goBtn.hidden = true;
  const listEl = div('tl-list');
  listEl.setAttribute('role', 'group');
  listEl.setAttribute('aria-label', '대상 목록');
  scroll.append(noneEl, goBtn, listEl);
  root.append(head, scroll);
  container.append(root);

  // 줄은 한 번만 만든다. 이후에는 글자를 고치고 노드를 옮길 뿐이다.
  const rows = new Map<string, Row>();
  for (const t of TARGETS) {
    const b = button('ctl-btn tl-row', '');
    b.dataset.id = t.id;
    const nameEl = document.createElement('span');
    nameEl.className = 'tl-name';
    nameEl.textContent = t.nameKo;
    const kindEl = document.createElement('span');
    kindEl.className = 'tl-kind';
    kindEl.textContent = KIND_LABEL[t.kind];
    const stateEl = document.createElement('span');
    stateEl.className = 'tl-state';
    b.append(nameEl, kindEl, stateEl);
    b.addEventListener('click', () => {
      store.setTarget(t.id);
      deps.onPick(t.id);
    });
    rows.set(t.id, { target: t, btn: b, stateEl });
  }

  // ---- 상태
  let isOpen = false;
  let shownOrder: string[] = [];
  let lastReorderMs = -Infinity;
  let table: { key: string; table: SkyTable } | null = null;
  let hadNoGood = false;
  let suggestedKey: string | null = null;
  let goInstant: Date | null = null;
  let cancelTrailing: (() => void) | null = null;
  const clearTrailing = () => {
    cancelTrailing?.();
    cancelTrailing = null;
  };

  const setText = (el: HTMLElement, text: string) => {
    if (el.textContent !== text) el.textContent = text;
  };
  const setHidden = (el: HTMLElement, hidden: boolean) => {
    if (el.hidden !== hidden) el.hidden = hidden;
  };

  /** 제안은 0.1초쯤 걸릴 수 있어서 호출하는 곳을 이 함수 하나로 모은다. */
  function computeSuggestion(first: Target, place: Place, instant: Date): void {
    const key = placeKey(place);
    if (table?.key !== key) table = { key, table: createSkyTable(place) };
    const s: Suggestion | null = suggest(first, place, instant, table.table);
    suggestedKey = key;
    goInstant = null;
    if (s?.kind === 'goTo') {
      goInstant = s.instant;
      setText(goBtn, suggestionText(s).button ?? '');
    }
    setHidden(goBtn, goInstant === null);
  }

  /** 자리가 달라진 줄만 옮긴다(누르는 중인 줄을 떼었다 붙이지 않는다). 새로 만들지 않는다. 초점은 같은 줄에 남는다. */
  function reorder(sorted: string[]): void {
    const active = document.activeElement;
    sorted.forEach((id, i) => {
      const node = rows.get(id)!.btn;
      const at = listEl.children[i];
      if (at !== node) listEl.insertBefore(node, at ?? null);
    });
    if (active instanceof HTMLElement && listEl.contains(active) && document.activeElement !== active) active.focus({ preventScroll: true });
  }

  /** forceOrder: 열 때는 간격과 상관없이 새로 놓는다. */
  function refresh(forceOrder: boolean, opened: boolean): void {
    const c = store.get();
    const items: Array<{ id: string; info: ObservabilityInfo }> = [];
    for (const t of TARGETS) {
      const info = observability(t, c.place, c.instant);
      items.push({ id: t.id, info });
      setText(rows.get(t.id)!.stateEl, STATE_TEXT[info.state as Observability]);
    }
    const sorted = sortByObservability(items).map((x) => x.id);

    const t = now();
    const changed = sorted.some((id, i) => id !== shownOrder[i]) || sorted.length !== shownOrder.length;
    if (!changed) {
      clearTrailing(); // 순서가 이미 맞다
    } else if (forceOrder || t - lastReorderMs >= REORDER_MIN_MS) {
      clearTrailing();
      lastReorderMs = t;
      shownOrder = sorted;
      reorder(sorted);
    } else if (!cancelTrailing) {
      // 간격 안이라 미뤘다: 순간이 더 바뀌지 않아도 간격이 끝날 때 한 번 맞춘다.
      cancelTrailing = schedule(() => {
        cancelTrailing = null;
        if (isOpen) refresh(true, false);
      }, REORDER_MIN_MS - (t - lastReorderMs));
    }

    const noGood = !items.some((x) => x.info.state === 'good');
    setHidden(noneEl, !noGood);
    if (!noGood) {
      setHidden(goBtn, true);
      goInstant = null;
    } else if (opened || !hadNoGood || suggestedKey !== placeKey(c.place)) {
      computeSuggestion(rows.get(sorted[0])!.target, c.place, c.instant);
    }
    hadNoGood = noGood;
  }

  goBtn.addEventListener('click', () => {
    if (goInstant) deps.onGoTo(goInstant);
  });

  // ---- 열고 닫기
  const overlay = deps.overlays.register('target-list', 'screen', (reason) => close(reason), { compactBottom: true });
  function open(): void {
    if (isOpen) return;
    isOpen = true;
    root.hidden = false;
    hadNoGood = false;
    suggestedKey = null;
    refresh(true, true);
    scroll.scrollTop = 0;
    closeBtn.focus();
    overlay.opened();
    deps.onOpenChange?.(true);
  }
  function close(reason: CloseReason = 'user'): void {
    if (!isOpen) return;
    isOpen = false;
    clearTrailing();
    root.hidden = true;
    overlay.closed();
    deps.onOpenChange?.(false, reason);
  }

  const unsubscribe = store.subscribe((_c, changed) => {
    if (isOpen && (changed.place || changed.instant)) refresh(false, false);
  });

  return {
    open,
    close: () => close('user'),
    isOpen: () => isOpen,
    destroy() {
      unsubscribe();
      clearTrailing();
      overlay.closed();
      root.remove();
    },
  };
}
