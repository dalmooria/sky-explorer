import { bodyState } from '../astro/bodies';
import { observability, sortByObservability } from '../astro/observability';
import { suggest, type Suggestion } from '../astro/suggest';
import type { Place } from '../astro/types';
import type { Explorer } from '../explore/explorer';
import { loadGuideDone, saveGuideDone } from '../state/guide-store';
import type { ConditionStore } from '../state/conditions';
import { TARGETS, type Target } from '../targets/targets';
import { button } from './dom';
import { subjectParticle } from './sky-compare';
import { suggestionText } from './target-sheet';
import type { Toast } from './toast';

/** 걸었다고 보는 거리. 걷는 자리의 x, z 는 미터다(world/movement). */
export const WALK_STEP_M = 1;
/** 끝 알림은 두 문장이라 오래 둔다. */
export const FINISH_TOAST_MS = 8000;

export const FIRST_GUIDE_TEXT = {
  step1Keys: '걸어 보자. W, A, S, D 키로 움직여.',
  step1Touch: '걸어 보자. 화면 왼쪽을 누르고 밀어 봐.',
  step2: "하늘을 올려다보자. 화면을 위로 끌거나 '하늘 보기'를 눌러 봐.",
  step3Good: (name: string) => `첫 관측을 해 보자. 지금은 ${name}${subjectParticle(name)} 보기 좋아.`,
  /** 보기 좋은 대상이 없고 제안 문장도 비어 있을 때(오늘 안에 갈 수 있는 때가 있다) */
  step3NoneGood: '지금은 보기 좋은 대상이 없어.',
  step3NoTarget: '지도에서 다른 곳을 골라 볼까?',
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

export type FirstTarget = { target: Target } | { suggestion: Suggestion; target: Target };

/**
 * D16: 지금 good 인 대상 가운데 가장 밝은 것(등급이 작은 것. 모르면 맨 뒤, 같으면 목록 순서). good 이 없으면 목록이 쓰는
 * 순서(sortByObservability)의 첫 대상 하나에 대해서만 suggest 를 부른다. 대상이 하나도 없으면 null. 해는 대상이 아니다.
 */
export function firstTarget(place: Place, when: Date): FirstTarget | null {
  const items = TARGETS.filter((t) => t.body !== 'sun').map((target, index) => ({ target, index, info: observability(target, place, when) }));
  const good = items.filter((i) => i.info.state === 'good');
  if (good.length > 0) {
    const ranked = good.map((i) => ({ ...i, mag: currentMagnitude(i.target, place, when) }));
    ranked.sort((a, b) => (a.mag === null ? 1 : 0) - (b.mag === null ? 1 : 0) || (a.mag ?? 0) - (b.mag ?? 0) || a.index - b.index);
    return { target: ranked[0].target };
  }
  const first = sortByObservability(items)[0];
  if (!first) return null;
  const suggestion = suggest(first.target, place, when);
  return suggestion ? { suggestion, target: first.target } : { target: first.target };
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
}): FirstGuide | null {
  if (loadGuideDone(deps.storage)) return null;
  const { slot, explorer, store, toast } = deps;
  const T = FIRST_GUIDE_TEXT;
  const requestFrame = deps.requestFrame ?? ((cb: FrameRequestCallback) => requestAnimationFrame(cb));
  const cancelFrame = deps.cancelFrame ?? ((id: number) => cancelAnimationFrame(id));

  let step: 1 | 2 | 3 = 1;
  let finished = false;
  let origin = { ...explorer.state().walker };
  let placeKey = store.get().place.id;
  let pending: number | null = null;
  let shownKey = '';
  const offs: (() => void)[] = [];

  /** 줄 하나와 단추들. 같은 내용이면 다시 만들지 않는다(눌러 둔 단추의 초점을 지키려고). */
  function show(line: string, action: { label: string; run: () => void } | null): void {
    const key = `${line}|${action?.label ?? ''}`;
    if (key === shownKey) return;
    shownKey = key;
    const p = document.createElement('p');
    p.className = 'fg-line';
    p.textContent = line;
    const row = document.createElement('div');
    row.className = 'fg-buttons';
    if (action) {
      const a = button('ctl-btn fg-action', action.label);
      a.addEventListener('click', action.run);
      row.append(a);
    }
    const skip = button('ctl-btn fg-skip', T.skip);
    skip.addEventListener('click', () => finish(false));
    row.append(skip);
    const bar = document.createElement('div');
    bar.className = 'first-guide';
    bar.append(p, row);
    slot.replaceChildren(bar);
  }

  function renderStep3(): void {
    const { place, instant } = store.get();
    const found = firstTarget(place, instant);
    if (!found) {
      show(T.step3NoTarget, { label: T.openMap, run: () => deps.onOpenMap() });
    } else if (!('suggestion' in found)) {
      const target = found.target;
      show(T.step3Good(target.nameKo), { label: T.observe, run: () => deps.onObserve(target.id) });
    } else {
      const s = found.suggestion;
      const text = suggestionText(s, observability(found.target, place, instant).state).text || T.step3NoneGood;
      if (s.kind === 'goTo') {
        const when = s.instant;
        show(text, { label: T.goTo, run: () => deps.onGoTo(when) });
      } else {
        show(text, { label: T.openMap, run: () => deps.onOpenMap() });
      }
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

  function finish(observed: boolean): void {
    if (finished) return;
    finished = true;
    saveGuideDone(deps.storage);
    deps.setActive(false);
    slot.replaceChildren();
    for (const off of offs.splice(0)) off();
    if (pending !== null) cancelFrame(pending);
    pending = null;
    // 끝 알림과 내 위치 안내는 한 알림으로: 둘째가 첫째를 지우지 않게
    toast.show(observed ? `${T.done} ${T.myLocation}` : T.myLocation, observed ? { ms: FINISH_TOAST_MS } : undefined);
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
      if (finished || step !== 3 || !(changed.place || changed.instant) || pending !== null) return;
      pending = requestFrame(() => {
        pending = null;
        if (!finished && step === 3) renderStep3();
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
      if (pending !== null) cancelFrame(pending);
      pending = null;
    },
  };
}
