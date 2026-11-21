import { observability, type Observability, type ObservabilityInfo } from '../astro/observability';
import { createSkyTable, suggest, type SkyTable } from '../astro/suggest';
import type { Place } from '../astro/types';
import type { ConditionStore } from '../state/conditions';
import { TARGETS, type Target, type TargetKind } from '../targets/targets';
import { button, div } from './dom';
import type { CloseReason, Overlays } from './overlays';
import { createSuggestionCache, liveSuggestion } from './suggestion-memo';
import { SUN_CLOSE_ROW_TEXT, tooCloseToSunFor } from './sun-rule';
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
  /** 기본 까닭은 'user'. 앱이 다른 일(다시 보기)을 위해 닫을 때는 'parent'(초점을 옮기지 않고 돌아가기도 하지 않는다). */
  close(reason?: CloseReason): void;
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

/** 가장 긴 증가 부분열의 위치들(오름차순). 값은 서로 다르다. */
function longestIncreasing(seq: number[]): number[] {
  const tails: number[] = []; // 길이 k+1 인 증가열의 끝 위치 중 값이 가장 작은 것
  const prev: number[] = new Array(seq.length).fill(-1);
  for (let i = 0; i < seq.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (seq[tails[mid]] < seq[i]) lo = mid + 1;
      else hi = mid;
    }
    prev[i] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = i;
  }
  const out: number[] = [];
  for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = prev[k]) out.push(k);
  return out.reverse();
}

const placeKey = (p: Place) => `${p.id}|${p.latDeg}|${p.lonDeg}|${p.timeZone}`;

/** 줄의 순서: good, ok, tooBright, 해 가까이(볼 수 없음), below. 같은 칸 안에서는 고도가 높은 순. */
const RANK: Record<Observability, number> = { good: 0, ok: 1, tooBright: 2, below: 4 };
const SUN_CLOSE_RANK = 3;
interface Item {
  id: string;
  info: ObservabilityInfo;
  sunClose: boolean;
}
const rankOf = (x: Item) => (x.sunClose ? SUN_CLOSE_RANK : RANK[x.info.state]);
function sortItems(items: Item[]): Item[] {
  return [...items].sort((a, b) => rankOf(a) - rankOf(b) || b.info.altDeg - a.info.altDeg);
}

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

  // 제안은 0.1초쯤 걸릴 수 있어서 기억해 두고, 지금 순간에 맞지 않게 됐을 때만 다시 구한다(규칙은 suggestion-memo.ts).
  // 열쇠는 장소, 상태는 첫 줄의 대상과 그 상태다(재생 중 첫 줄이 바뀌어도 1초에 한 번까지만 구한다).
  const suggestions = createSuggestionCache({ now, schedule, onRetry: () => isOpen && refresh(false) });
  function showSuggestion(first: Target, state: Observability, place: Place, instant: Date): void {
    const key = placeKey(place);
    const m = suggestions.get(key, `${first.id}|${state}`, instant, () => {
      if (table?.key !== key) table = { key, table: createSkyTable(place) };
      return { suggestion: suggest(first, place, instant, table.table), clearOfSun: null };
    });
    // 기다리는 동안 첫 줄이 바뀌었으면 지난 답은 다른 대상의 것이다: 보이지 않는다.
    const s = m && m.state.startsWith(`${first.id}|`) ? liveSuggestion(m.suggestion, instant) : null;
    goInstant = null;
    if (s?.kind === 'goTo') {
      const button = suggestionText(s, state).button;
      if (button !== null) goInstant = s.instant;
      setText(goBtn, button ?? '');
    }
    setHidden(goBtn, goInstant === null);
  }

  /**
   * 옮겨야 하는 줄만 옮긴다. 지금 DOM 순서에서 목표 자리가 늘어나는 가장 긴 부분열(LIS)은 서로의 순서가 이미 맞으므로
   * 떼지 않고, 나머지 줄만 제 자리(목표 순서의 다음 줄 앞)에 끼운다. 누르는 중인 줄을 쓸데없이 떼었다 붙이지 않는다.
   * 새로 만들지 않는다. 옮겨서 초점이 빠졌으면 같은 줄에 되돌린다.
   */
  function reorder(sorted: string[]): void {
    const active = document.activeElement;
    const target = new Map(sorted.map((id, i) => [id, i]));
    const current = [...listEl.children].map((el) => (el as HTMLElement).dataset.id!);
    const seq = current.map((id) => target.get(id)!);
    const keep = new Set(longestIncreasing(seq).map((i) => current[i]));
    let next: Element | null = null;
    for (let i = sorted.length - 1; i >= 0; i--) {
      const node = rows.get(sorted[i])!.btn;
      if (!keep.has(sorted[i])) listEl.insertBefore(node, next);
      next = node;
    }
    if (active instanceof HTMLElement && listEl.contains(active) && document.activeElement !== active) active.focus({ preventScroll: true });
  }

  /** forceOrder: 열 때는 간격과 상관없이 새로 놓는다. */
  function refresh(forceOrder: boolean): void {
    const c = store.get();
    const items: Item[] = [];
    for (const t of TARGETS) {
      const info = observability(t, c.place, c.instant);
      // R22: 해 가까이의 대상은 관측 화면과 같은 규칙(장비의 실제 시야)으로 "볼 수 없음"이다. 지평선 아래면 그 말이 먼저다.
      const sunClose = info.state !== 'below' && tooCloseToSunFor(info, c.equipment);
      items.push({ id: t.id, info, sunClose });
      setText(rows.get(t.id)!.stateEl, sunClose ? SUN_CLOSE_ROW_TEXT : STATE_TEXT[info.state as Observability]);
    }
    const sorted = sortItems(items).map((x) => x.id);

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
        if (isOpen) refresh(true);
      }, REORDER_MIN_MS - (t - lastReorderMs));
    }

    const noGood = !items.some((x) => x.info.state === 'good' && !x.sunClose);
    setHidden(noneEl, !noGood);
    if (!noGood) {
      setHidden(goBtn, true);
      goInstant = null;
    } else {
      showSuggestion(rows.get(sorted[0])!.target, items.find((x) => x.id === sorted[0])!.info.state as Observability, c.place, c.instant);
    }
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
    suggestions.clear();
    refresh(true);
    scroll.scrollTop = 0;
    closeBtn.focus();
    overlay.opened();
    deps.onOpenChange?.(true);
  }
  function close(reason: CloseReason = 'user'): void {
    if (!isOpen) return;
    isOpen = false;
    clearTrailing();
    suggestions.clear();
    root.hidden = true;
    overlay.closed();
    deps.onOpenChange?.(false, reason);
  }

  const unsubscribe = store.subscribe((_c, changed) => {
    // 장비가 바뀌면 해 가까이의 판정(실제 시야)이 바뀐다.
    if (isOpen && (changed.place || changed.instant || changed.equipment)) refresh(false);
  });

  return {
    open,
    close: (reason) => close(reason ?? 'user'),
    isOpen: () => isOpen,
    destroy() {
      unsubscribe();
      clearTrailing();
      suggestions.clear();
      overlay.closed();
      root.remove();
    },
  };
}
