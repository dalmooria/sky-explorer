import { bodyState } from '../astro/bodies';
import { observability, sortByObservability, type Observability } from '../astro/observability';
import { createSkyTable, suggest, type SkyTable, type Suggestion } from '../astro/suggest';
import type { Place } from '../astro/types';
import type { Explorer } from '../explore/explorer';
import { loadGuideDone, saveGuideDone } from '../state/guide-store';
import type { ConditionStore } from '../state/conditions';
import { TARGETS, type Target } from '../targets/targets';
import { objectParticle, subjectParticle } from '../text/particles';
import { button } from './dom';
import { suggestionText } from './target-sheet';
import type { Toast } from './toast';

/** 걸었다고 보는 거리. 걷는 자리의 x, z 는 미터다(world/movement). */
export const WALK_STEP_M = 1;
/** 끝 알림은 두 문장이라 오래 둔다. */
export const FINISH_TOAST_MS = 8000;
/** 건너뛰기의 알림(한 문장). */
export const SKIP_TOAST_MS = 6000;
/** 3단계를 다시 계산하는 가장 짧은 간격. 무엇이 바뀌었든(장소, 순간) 이 간격에 한 번, 늘 가장 새 상태로 계산한다. */
export const RECOMPUTE_MIN_MS = 500;

export const FIRST_GUIDE_TEXT = {
  step1Keys: '걸어 보자. W, A, S, D 키로 움직여.',
  step1Touch: '걸어 보자. 화면 왼쪽을 누르고 밀어 봐.',
  step2: "하늘을 올려다보자. 화면을 위로 끌거나 '하늘 보기'를 눌러 봐.",
  step3Good: (name: string) => `첫 관측을 해 보자. 지금은 ${name}${subjectParticle(name)} 보기 좋아.`,
  /** 보기 좋은 것은 없지만 첫 대상이 지금 보인다(ok). 새 문구, 사용자 확인 필요. */
  step3Ok: (name: string) => `첫 관측을 해 보자. 지금은 ${name}${objectParticle(name)} 볼 수 있어.`,
  /** 첫 대상이 지금 보이지 않고 제안 문장도 비어 있을 때(오늘 안에 갈 수 있는 때가 있다). 새 문구, 사용자 확인 필요. */
  step3NoneGood: '지금은 보기 좋은 대상이 없어.',
  observe: '관측하러 가기',
  goTo: '보이는 때로 이동',
  openMap: '지도 열기',
  skip: '건너뛰기',
  done: '잘했어! 이제 마음대로 탐험해 봐.',
  myLocation: "내 위치의 하늘도 볼 수 있어. 지도에서 '내 위치'를 눌러 봐.",
} as const;

/** 달·행성은 그때의 등급(bodyState), 그 밖은 Target.mag. 알 수 없으면 null. */
export function currentMagnitude(t: Target, place: Place, when: Date): number | null {
  if (t.body) {
    const m = bodyState(t.body, place, when).magnitude;
    return Number.isFinite(m) ? m : null;
  }
  return t.mag;
}

/** good 이 없을 때는 첫 대상의 지금 상태(state)가 함께 온다. */
export type FirstTarget = { target: Target } | { suggestion: Suggestion | null; target: Target; state: Observability };

/**
 * D16: 지금 good 인 대상 가운데 가장 밝은 것(등급이 작은 것. 모르면 맨 뒤, 같으면 목록 순서). good 이 없으면 목록이 쓰는
 * 순서(sortByObservability)의 첫 대상 하나에 대해서만 suggest 를 부른다. 대상이 하나도 없으면 null. 해는 대상이 아니다.
 */
export function firstTarget(place: Place, when: Date, table?: SkyTable): FirstTarget | null {
  const items = TARGETS.filter((t) => t.body !== 'sun').map((target, index) => ({ target, index, info: observability(target, place, when) }));
  const good = items.filter((i) => i.info.state === 'good');
  if (good.length > 0) {
    const ranked = good.map((i) => ({ ...i, mag: currentMagnitude(i.target, place, when) }));
    ranked.sort((a, b) => (a.mag === null ? 1 : 0) - (b.mag === null ? 1 : 0) || (a.mag ?? 0) - (b.mag ?? 0) || a.index - b.index);
    return { target: ranked[0].target };
  }
  const first = sortByObservability(items)[0];
  if (!first) return null;
  return { suggestion: suggest(first.target, place, when, table), target: first.target, state: first.info.state };
}

export interface FirstGuide {
  /** 관측 화면이 대상을 그렸다. 어느 단계에서든 안내를 끝낸다. */
  noteDrew(): void;
  destroy(): void;
}

export function createFirstGuide(deps: {
  slot: HTMLElement;
  setActive(on: boolean): void;
  explorer: Pick<Explorer, 'state' | 'subscribe' | 'onMove'>;
  store: ConditionStore;
  onObserve(targetId: string): void;
  onGoTo(instant: Date): void;
  onOpenMap(): void;
  touch: boolean;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  toast: Toast;
  /** 3단계 다시 계산을 한 프레임에 한 번으로 묶는다. 생략하면 requestAnimationFrame. */
  requestFrame?: (cb: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
  /** 다시 계산 사이의 간격을 재는 시계(ms)와 타이머. 생략하면 performance.now, setTimeout. */
  now?: () => number;
  setTimer?: (cb: () => void, ms: number) => number;
  clearTimer?: (id: number) => void;
  /** 초점이 안내 막대 안에 있는 채로 안내가 끝나 막대가 사라지면 부른다(앱은 "메뉴" 단추로). 다른 곳에 있었으면 부르지 않는다. */
  returnFocus?: () => void;
}): FirstGuide | null {
  if (loadGuideDone(deps.storage)) return null;
  const { slot, explorer, store, toast } = deps;
  const T = FIRST_GUIDE_TEXT;
  const requestFrame = deps.requestFrame ?? ((cb: FrameRequestCallback) => requestAnimationFrame(cb));
  const cancelFrame = deps.cancelFrame ?? ((id: number) => cancelAnimationFrame(id));

  const now = deps.now ?? (() => performance.now());
  const setTimer = deps.setTimer ?? ((cb: () => void, ms: number) => setTimeout(cb, ms) as unknown as number);
  const clearTimer = deps.clearTimer ?? ((id: number) => clearTimeout(id));

  let step: 1 | 2 | 3 = 1;
  let finished = false;
  let origin = { ...explorer.state().walker };
  let placeKey = store.get().place.id;
  let pending: number | null = null;
  let timer: number | null = null;
  let shownKey = '';
  /** 누르면 하는 일: 단추는 다시 만들지 않아도 늘 지금의 제안을 따른다. */
  let currentRun: () => void = () => {};
  let currentLabel: string | null = null;
  /** 마지막으로 3단계를 계산한 때(ms). 그 뒤에 장소나 순간이 바뀌었으면 dirty. */
  let lastAt = -Infinity;
  let dirty = false;
  /** 해·달 표는 장소마다 하나를 다시 쓴다(표가 스스로 크기를 제한한다). */
  const tables = new Map<string, SkyTable>();
  const offs: (() => void)[] = [];

  /** 줄 하나와 단추들. 같은 내용이면 다시 만들지 않는다(눌러 둔 단추의 초점을 지키려고). */
  function show(line: string, action: { label: string; run: () => void } | null): void {
    if (action) currentRun = action.run;
    currentLabel = action?.label ?? null;
    const key = `${line}|${action?.label ?? ''}`;
    if (key === shownKey) return;
    shownKey = key;
    // 막대 안에 초점이 있었으면 새 막대의 같은 자리(일 단추 또는 건너뛰기)로 옮긴다: 사라진 단추와 함께 <body> 로 떨어지지 않게
    const active = document.activeElement;
    const hadFocus = active instanceof HTMLElement && slot.contains(active) ? (active.classList.contains('fg-skip') ? 'skip' : 'action') : null;
    const p = document.createElement('p');
    p.className = 'fg-line';
    p.textContent = line;
    const row = document.createElement('div');
    row.className = 'fg-buttons';
    if (action) {
      const a = button('ctl-btn fg-action', action.label);
      const label = action.label;
      a.addEventListener('click', () => press(label));
      row.append(a);
    }
    const skip = button('ctl-btn fg-skip', T.skip);
    skip.addEventListener('click', () => finish(false));
    row.append(skip);
    const bar = document.createElement('div');
    bar.className = 'first-guide';
    bar.append(p, row);
    slot.replaceChildren(bar);
    if (hadFocus) (row.querySelector<HTMLElement>(hadFocus === 'skip' ? '.fg-skip' : '.fg-action') ?? skip).focus();
  }

  /**
   * 일 단추를 눌렀다. "관측하러 가기"는 지금의 순간으로 첫 대상을 먼저 다시 본다(미뤄 둔 계산을 기다리지 않는다):
   * 답이 여전히 관측이면 그 대상(바뀌었을 수 있다)을 관측하고, 바뀌었으면 새 줄만 보인다. 다른 단추는 마지막 계산을 따른다.
   */
  function press(label: string): void {
    if (finished) return;
    if (step === 3 && label === T.observe) {
      renderStep3();
      if (currentLabel !== label) return;
    }
    currentRun();
  }

  /** 같은 id 라도 내 위치는 좌표가 다를 수 있다. 해·달 표는 장소마다 하나. */
  const placeKeyOf = (p: Place): string => `${p.id}|${p.latDeg}|${p.lonDeg}|${p.elevationM}`;

  function renderStep3(): void {
    lastAt = now();
    dirty = false;
    const { place, instant } = store.get();
    let table = tables.get(placeKeyOf(place));
    if (!table) tables.set(placeKeyOf(place), (table = createSkyTable(place)));
    const found = firstTarget(place, instant, table);
    if (!found) {
      // 대상이 하나도 없는 일은 없지만, 있다면 지도로 안내한다
      show(T.step3NoneGood, { label: T.openMap, run: () => deps.onOpenMap() });
    } else if (!('suggestion' in found)) {
      const target = found.target;
      show(T.step3Good(target.nameKo), { label: T.observe, run: () => deps.onObserve(target.id) });
    } else if (found.state === 'ok') {
      const target = found.target;
      show(T.step3Ok(target.nameKo), { label: T.observe, run: () => deps.onObserve(target.id) });
    } else {
      const s = found.suggestion;
      const text = (s ? suggestionText(s, found.state).text : '') || T.step3NoneGood;
      if (s?.kind === 'goTo') {
        const when = s.instant;
        show(text, { label: T.goTo, run: () => deps.onGoTo(when) });
      } else {
        show(text, { label: T.openMap, run: () => deps.onOpenMap() });
      }
    }
  }

  /**
   * 장소나 순간이 바뀌었으면(dirty) 다시 계산한다: 마지막 계산에서 500 ms 가 지났으면 바로, 아니면 그때까지 타이머로 미룬다.
   * 타이머가 돌 때는 그때의 가장 새 상태로 계산하므로 마지막 상태는 늘 계산된다.
   */
  function maybeRecompute(): void {
    if (finished || step !== 3 || !dirty) return;
    const wait = lastAt + RECOMPUTE_MIN_MS - now();
    if (wait <= 0) {
      renderStep3();
    } else if (timer === null) {
      timer = setTimer(() => {
        timer = null;
        maybeRecompute();
      }, wait);
    }
  }

  function render(): void {
    if (step === 1) show(deps.touch ? T.step1Touch : T.step1Keys, null);
    else if (step === 2) show(T.step2, null);
    else renderStep3();
  }

  function goStep(next: 2 | 3): void {
    // 2단계가 시작되려는데 이미 하늘 시점이면 바로 3단계
    step = next === 2 && explorer.state().mode === 'sky' ? 3 : next;
    render();
  }

  function stopPending(): void {
    if (pending !== null) cancelFrame(pending);
    pending = null;
    if (timer !== null) clearTimer(timer);
    timer = null;
  }

  function finish(observed: boolean): void {
    if (finished) return;
    finished = true;
    saveGuideDone(deps.storage);
    const active = document.activeElement;
    const focusInside = active instanceof HTMLElement && slot.contains(active);
    deps.setActive(false);
    slot.replaceChildren();
    if (focusInside) deps.returnFocus?.(); // 누른 단추가 막대와 함께 사라졌다: 보이는 곳으로
    for (const off of offs.splice(0)) off();
    stopPending();
    // 끝 알림과 내 위치 안내는 한 알림으로: 둘째가 첫째를 지우지 않게
    toast.show(observed ? `${T.done} ${T.myLocation}` : T.myLocation, { ms: observed ? FINISH_TOAST_MS : SKIP_TOAST_MS });
  }

  offs.push(
    explorer.onMove((w) => {
      if (finished) return;
      const key = store.get().place.id;
      if (key !== placeKey) {
        // 장소가 바뀌면 캐릭터가 관측 터로 돌아간다: 걸음이 아니니 출발점을 다시 잡는다
        placeKey = key;
        origin = { x: w.x, z: w.z };
        return;
      }
      if (step === 1 && Math.hypot(w.x - origin.x, w.z - origin.z) > WALK_STEP_M) goStep(2);
    }),
    explorer.subscribe((s) => {
      if (finished) return;
      if (s.mode === 'sky' && step < 3) goStep(3);
    }),
    store.subscribe((_c, changed) => {
      if (finished || step !== 3 || !(changed.place || changed.instant)) return;
      dirty = true;
      if (pending !== null) return;
      pending = requestFrame(() => {
        pending = null;
        maybeRecompute();
      });
    }),
  );

  deps.setActive(true);
  render();
  return {
    noteDrew: () => finish(true),
    destroy() {
      if (finished) return;
      finished = true;
      deps.setActive(false);
      slot.replaceChildren();
      for (const off of offs.splice(0)) off();
      stopPending();
    },
  };
}
