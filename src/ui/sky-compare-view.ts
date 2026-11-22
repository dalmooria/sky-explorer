import { button, div } from './dom';
import type { Overlays } from './overlays';
import type { SkyCompare } from './sky-compare';

/**
 * 하늘 비교의 보이기(16B): 상태(sky-compare.ts)가 주는 still()·layout()·showing()·captions()·stillFailed() 를 화면에 놓는다.
 * - 나란히(side): root 에 `sky-compare-side` 를 달아 3D 캔버스와 살아 있는 이름표 층을 오른쪽 절반으로, 정지 화면을 왼쪽 절반으로(CSS).
 * - 번갈아(alternate): 정지 화면이 3D 위를 덮거나 걷힌다("처음"·"지금", aria-pressed). 정지 화면은 누름을 받지 않는다.
 * - 쪽마다 위쪽에 장소·현지 일시(이름표 줄). 다른 점 문장 목록(상태가 만든 ul)은 막대 밖, 받침의 막대 위로 옮긴다.
 * - 배치가 바뀌면(시작, 끝, 크기·방향, 화면 닫힘) 캔버스 크기를 다시 재게 하고, 가림 정보를 다시 보내고, 다음 프레임에 다시 찍는다.
 * 화면(지도, 도감, 접안경, 장비 비교)이나 대화 상자가 열려 있는 동안에는 모두 숨긴다(클래스는 둔다: 화면이 3D 를 모두 덮고,
 * 화면 밑에서 렌더러 크기를 바꿨다 되돌리지 않는다). 창 크기 바뀜은 마지막 바뀜 뒤 150ms 에 한 번만 다시 놓고 찍는다. 글은 모두 textContent.
 */

export const SKY_COMPARE_VIEW_TEXT = {
  frozen: '처음',
  live: '지금',
  failed: '그림을 만들지 못했어.',
  retry: '다시 시도',
  toggleLabel: '보는 하늘',
} as const;

export const SKY_COMPARE_SIDE_CLASS = 'sky-compare-side';
/** 번갈아(좁거나 낮은 화면) 비교 중: 하늘을 덜 가리는 납작한 배치(sky-compare.css 의 .sky-compare-alt 규칙). */
export const SKY_COMPARE_ALT_CLASS = 'sky-compare-alt';

export interface SkyCompareViewDeps {
  /** 캔버스·이름표 층·정지 화면이 함께 든 상자(앱의 container, 보통 body). 여기에 클래스와 이름표 줄이 붙는다. */
  root: HTMLElement;
  compare: Pick<SkyCompare, 'active' | 'subscribe' | 'still' | 'layout' | 'showing' | 'setShowing' | 'captions' | 'stillFailed' | 'retake'>;
  /** 활동 막대의 'compare' 자리(상태가 막대를 넣는 곳). 다른 점 문장 목록을 여기서 꺼낸다. */
  slot: HTMLElement;
  /** 다른 점 문장 상자와 "처음"·"지금" 단추가 들어갈 곳(받침의 위 칸)과 그 앞에 둘 요소(활동 막대 줄). */
  linesHost: HTMLElement;
  linesBefore: HTMLElement | null;
  overlays: Pick<Overlays, 'anyScreenOpen' | 'anyModalOpen' | 'subscribe'>;
  /** 캔버스의 CSS 크기로 장면을 다시 맞춘다(앱의 resize). 바로 불러야 다시 찍는 그림이 새 픽셀 크기를 쓴다. */
  resizeScene(): void;
  /** 조절 판의 가림 정보를 이름표에 다시 보낸다(이름표 층이 옮겨 갔다). */
  resendOccluders(): void;
  /** "다시 시도"에 초점이 있는 채로 실패 판이 숨거나 사라지면 부른다(초점이 <body> 로 떨어지지 않게, 앱은 메뉴 단추). */
  returnFocus?: () => void;
  /**
   * 창 크기 바뀜이 자리를 잡아(RESIZE_SETTLE_MS 뒤) 새 배치를 보인 바로 뒤에 부른다. 앱은 크기 바뀜으로 닫은 시트의 초점을
   * 이제 보이는 "처음" 단추로 옮긴다(바뀜이 일어난 때에는 단추가 아직 숨어 있다).
   */
  onLayoutSettled?: () => void;
  win?: {
    addEventListener(type: 'resize' | 'orientationchange', listener: () => void): void;
    removeEventListener(type: 'resize' | 'orientationchange', listener: () => void): void;
  };
  requestFrame?: (cb: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
  /** 창 크기 바뀜을 모으는 타이머(시험이 바꿔 끼운다). 기본 setTimeout. */
  setTimer?: (cb: () => void, ms: number) => number;
  clearTimer?: (id: number) => void;
}

/** 창 크기를 끌어 바꾸는 동안에는 기다렸다가, 마지막 바뀜에서 이만큼 지나면 한 번만 다시 놓고 찍는다. */
export const RESIZE_SETTLE_MS = 150;

export interface SkyCompareView {
  destroy(): void;
}

interface Parts {
  capA: HTMLElement;
  capB: HTMLElement;
  fail: HTMLElement;
  toggle: HTMLElement;
  first: HTMLButtonElement;
  now: HTMLButtonElement;
  /** 상태가 만든 다른 점 문장 목록(옮겨 온 것). */
  lines: HTMLElement | null;
  capSig: string;
  /** "처음"·"지금"을 넣은 막대의 단추 줄(다시 시작하면 상태가 새 막대를 만든다). */
  row: HTMLElement | null;
}

const setHidden = (el: HTMLElement, hidden: boolean): void => {
  if (el.hidden !== hidden) el.hidden = hidden;
};
const setPressed = (el: HTMLElement, on: boolean): void => {
  const v = String(on);
  if (el.getAttribute('aria-pressed') !== v) el.setAttribute('aria-pressed', v);
};

function caption(side: 'a' | 'b'): HTMLElement {
  // ctl-panel: 살아 있는 이름표가 이 줄 밑으로 비쳐 보이지 않는다(가림 정보에 든다)
  const el = div(`ctl-panel sky-compare-caption scc-${side}`);
  el.hidden = true;
  return el;
}

export function createSkyCompareView(deps: SkyCompareViewDeps): SkyCompareView {
  const { root, compare, overlays } = deps;
  const win = deps.win ?? window;
  const requestFrame = deps.requestFrame ?? ((cb) => window.requestAnimationFrame(cb));
  const cancelFrame = deps.cancelFrame ?? ((id) => window.cancelAnimationFrame(id));
  const setTimer = deps.setTimer ?? ((cb, ms) => window.setTimeout(cb, ms));
  const clearTimer = deps.clearTimer ?? ((id) => window.clearTimeout(id));

  let parts: Parts | null = null;
  let frameId: number | null = null;
  let timerId: number | null = null;
  /** 화면이 열린 동안 창 크기가 바뀌었다: 닫힐 때 캔버스를 다시 잰다. */
  let needResize = false;
  let paused = overlays.anyScreenOpen() || overlays.anyModalOpen();
  let destroyed = false;

  const onWindowResize = () => {
    if (!parts) return;
    if (timerId !== null) clearTimer(timerId);
    timerId = setTimer(onSettled, RESIZE_SETTLE_MS);
  };
  /** 마지막 크기 바뀜에서 RESIZE_SETTLE_MS 뒤: 배치를 다시 정하고 크기·가림 정보·다시 찍기를 한 번. */
  function onSettled(): void {
    timerId = null;
    if (destroyed || !parts || !compare.active()) return;
    render();
    deps.onLayoutSettled?.();
    if (destroyed || !parts || !compare.active()) return;
    if (paused) {
      needResize = true; // 화면이 닫힐 때 한다
      return;
    }
    relayoutNow();
    compare.retake();
  }

  function mount(): Parts {
    const capA = caption('a');
    const capB = caption('b');
    const fail = div('ctl-panel sky-compare-fail');
    fail.hidden = true;
    const failText = document.createElement('p');
    failText.textContent = SKY_COMPARE_VIEW_TEXT.failed;
    const retry = button('ctl-btn sky-compare-retry', SKY_COMPARE_VIEW_TEXT.retry);
    retry.addEventListener('click', () => {
      if (compare.active()) compare.retake();
    });
    fail.append(failText, retry);

    // 번갈아 볼 때 막대의 단추 줄 맨 앞에 들어간다(따로 한 줄을 차지하지 않는다). 나란히에서는 숨는다.
    const toggle = div('sky-compare-toggle');
    toggle.hidden = true;
    toggle.setAttribute('role', 'group');
    toggle.setAttribute('aria-label', SKY_COMPARE_VIEW_TEXT.toggleLabel);
    const first = button('ctl-btn ctl-toggle sct-frozen', SKY_COMPARE_VIEW_TEXT.frozen);
    const now = button('ctl-btn ctl-toggle sct-live', SKY_COMPARE_VIEW_TEXT.live);
    first.addEventListener('click', () => compare.setShowing('frozen'));
    now.addEventListener('click', () => compare.setShowing('live'));
    toggle.append(first, now);

    root.append(capA, capB, fail);
    win.addEventListener('resize', onWindowResize);
    win.addEventListener('orientationchange', onWindowResize);
    return { capA, capB, fail, toggle, first, now, lines: null, capSig: '', row: null };
  }

  function unmount(p: Parts): void {
    p.capA.remove();
    p.capB.remove();
    p.fail.remove();
    p.toggle.remove();
    p.lines?.remove();
    win.removeEventListener('resize', onWindowResize);
    win.removeEventListener('orientationchange', onWindowResize);
    if (frameId !== null) cancelFrame(frameId);
    frameId = null;
    if (timerId !== null) clearTimer(timerId);
    timerId = null;
    needResize = false;
  }

  /** 상태가 만든 목록을 막대에서 꺼내 받침의 막대 위로(한 번). 다시 시작하면 상태가 새 목록을 만든다. */
  function adoptLines(p: Parts): void {
    const ul = deps.slot.querySelector<HTMLElement>('.sc-lines');
    if (!ul || ul === p.lines) return;
    p.lines?.remove();
    ul.classList.add('ctl-panel', 'sky-compare-lines');
    if (!ul.hasAttribute('role')) ul.setAttribute('role', 'list');
    const before = deps.linesBefore && deps.linesBefore.parentElement === deps.linesHost ? deps.linesBefore : null;
    deps.linesHost.insertBefore(ul, before);
    p.lines = ul;
  }
  /** "처음"·"지금"을 막대의 단추 줄 맨 앞으로(한 번). */
  function adoptToggle(p: Parts): void {
    const row = deps.slot.querySelector<HTMLElement>('.sc-buttons');
    if (!row || (row === p.row && row.firstElementChild === p.toggle)) return;
    row.prepend(p.toggle);
    p.row = row;
  }

  /**
   * 쪽 이름표: 첫 줄은 "처음 · 장소 · 일시"(머리말과 글이 한 줄. 나란히에서는 CSS 가 머리말을 따로 한 줄로 세운다),
   * 다음 줄은 땅 아래 알림. aim 을 주면(번갈아, 땅 아래 알림이 없을 때) 막대 대신 여기에 작은 글로 붙인다.
   */
  function renderCaption(el: HTMLElement, head: string, lines: string[], aim: string): void {
    const span = (cls: string, text: string) => {
      const e = document.createElement('span');
      e.className = cls;
      e.textContent = text;
      return e;
    };
    const para = (cls: string, ...kids: Node[]) => {
      const e = document.createElement('p');
      e.className = cls;
      e.append(...kids);
      return e;
    };
    const [firstLine, ...rest] = lines;
    const out: HTMLElement[] = [para('scc-first', span('scc-head', head), span('scc-sep', ' · '), span('scc-line', firstLine ?? ''))];
    for (const t of rest) out.push(para('scc-more', span('scc-line', t)));
    if (aim !== '' && rest.length === 0) out.push(para('scc-aim', document.createTextNode(aim)));
    el.replaceChildren(...out);
  }

  /** 실패 판("다시 시도")에 초점이 있는가. */
  const failFocused = (p: Parts | null): boolean => {
    const a = document.activeElement;
    return p !== null && a instanceof Element && p.fail.contains(a);
  };

  /** 지금의 상태대로 보이기. 클래스가 바뀌었으면 true. */
  function render(): boolean {
    // "다시 시도"에 초점이 있는데 판이 숨거나 사라지면 초점을 보이는 곳으로 옮긴다(맨 끝에서)
    const hadFailFocus = failFocused(parts);
    const changed = renderParts();
    if (hadFailFocus && (parts === null || parts.fail.hidden)) deps.returnFocus?.();
    return changed;
  }
  function renderParts(): boolean {
    const active = compare.active();
    if (active && !parts) parts = mount();
    if (!active && parts) {
      unmount(parts);
      parts = null;
    }
    // 화면이 열려 있어도 클래스는 그대로 둔다: 화면 밑에서 렌더러 크기를 두 번 바꾸지 않는다(화면이 3D 를 모두 덮는다).
    const layout = active ? compare.layout() : null;
    const side = layout === 'side';
    const changed = root.classList.contains(SKY_COMPARE_SIDE_CLASS) !== side;
    if (changed) root.classList.toggle(SKY_COMPARE_SIDE_CLASS, side);
    // 번갈아의 납작한 배치는 캔버스 크기를 바꾸지 않는다(판의 크기만 바뀐다: 가림 정보는 panel-rects 가 다시 잰다)
    const alt = layout === 'alternate';
    if (root.classList.contains(SKY_COMPARE_ALT_CLASS) !== alt) root.classList.toggle(SKY_COMPARE_ALT_CLASS, alt);
    const p = parts;
    if (!p) return changed;

    adoptLines(p);
    adoptToggle(p);
    const frozen = compare.showing() === 'frozen';
    const showStill = !paused && (side || frozen);
    setHidden(compare.still(), !showStill);

    const caps = compare.captions();
    // 번갈아에서는 "가운데에 …를 두고 보고 있어."를 막대에서 빼고(CSS) 이름표에 붙인다
    const aimEl = deps.slot.querySelector<HTMLElement>('.sc-aim');
    const aim = alt && aimEl && !aimEl.hidden ? (aimEl.textContent ?? '') : '';
    const sig = JSON.stringify([caps, aim]);
    if (sig !== p.capSig) {
      p.capSig = sig;
      renderCaption(p.capA, SKY_COMPARE_VIEW_TEXT.frozen, caps.a, aim);
      renderCaption(p.capB, SKY_COMPARE_VIEW_TEXT.live, caps.b, aim);
    }
    setHidden(p.capA, paused || !(side || frozen));
    setHidden(p.capB, paused || !(side || !frozen));

    setHidden(p.fail, !(showStill && compare.stillFailed()));
    setHidden(p.toggle, paused || side);
    setPressed(p.first, frozen);
    setPressed(p.now, !frozen);
    if (p.lines) p.lines.classList.toggle('is-paused', paused);
    return changed;
  }

  /** 캔버스 크기와 가림 정보는 바로(배치가 바뀔 때), 다시 찍기는 다음 프레임에(한 프레임에 한 번). */
  function relayoutNow(): void {
    deps.resizeScene();
    deps.resendOccluders();
  }
  function scheduleRelayout(): void {
    if (frameId !== null || !parts) return;
    frameId = requestFrame(onFrame);
  }
  function onFrame(): void {
    frameId = null;
    if (destroyed || !compare.active()) return;
    const changed = render();
    if (paused) return; // 화면이 닫힐 때 다시 청한다
    if (changed || needResize) relayoutNow();
    needResize = false;
    compare.retake();
  }

  const offCompare = compare.subscribe(() => {
    const wasActive = parts !== null;
    const changed = render();
    if (changed) relayoutNow();
    // 시작했거나 배치가 바뀌었을 때만 다시 찍는다(다시 찍기의 알림은 배치를 바꾸지 않으므로 되먹임이 없다)
    if (parts && (changed || !wasActive)) scheduleRelayout();
  });
  const offOverlays = overlays.subscribe(() => {
    const was = paused;
    paused = overlays.anyScreenOpen() || overlays.anyModalOpen();
    const changed = render();
    if (changed) relayoutNow();
    if (parts && was && !paused) scheduleRelayout();
  });
  render();

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      offCompare();
      offOverlays();
      if (parts) unmount(parts);
      parts = null;
      root.classList.remove(SKY_COMPARE_ALT_CLASS);
      if (root.classList.contains(SKY_COMPARE_SIDE_CLASS)) {
        root.classList.remove(SKY_COMPARE_SIDE_CLASS);
        relayoutNow();
      }
    },
  };
}
