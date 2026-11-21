import { describeDifference, toPlace, type DifferenceLine } from '../compare/difference';
import type { SkyData, Star } from '../data/load';
import type { SaveResult } from '../journal/journal-store';
import type { SavedState } from '../journal/record';
import { DRAWERS, ZOOM_STEPS, type DrawInput, type Note, type Zoom } from '../observe/frame';
import { planEyepiece, renderEyepiece, type EyepieceInput, type EyepieceResult } from '../observe/render-eyepiece';
import { equipmentLabel } from '../optics/equipment';
import type { Basis } from '../optics/optics';
import { SUN_WARNING } from '../targets/descriptions.ko';
import type { Target } from '../targets/targets';
import { instantToLocal } from '../time/zoned';
import { compareLayout, type CompareLayout, type CompareLayoutInput } from './compare-layout';
import { button, div, pad2 } from './dom';
import { APPROX_LABEL, BASIS_TEXT, RECORD_FAIL } from './observe-screen';
import type { CloseReason, Overlays } from './overlays';

/**
 * 비교 화면: 같은 대상을 두 관측창으로 나란히(넓은 화면) 또는 넘겨 가며(좁은 화면) 본다.
 * - equipment: 같은 장소·순간·확대에서 장비만 다른 쌍(부르는 쪽이 normalizePair 로 맞춘다). 저장할 수 있다.
 * - records: 저장된 두 관측 기록을 나란히 놓는다(맞추지 않는다). 다른 점 문장(describeDifference)은 만들지 않는다.
 * 그리기는 늘 각 쪽의 장소·순간·장비로 한다. 확대는 두 쪽이 같은 값 하나다(처음은 a 의 확대).
 * 조건 저장소는 읽지 않는다: 그림은 받은 쌍에서만 나온다(조건이 바뀌면 앱이 이 화면을 닫는다).
 * 다시 그리기는 열 때, 확대, 탭 넘기기, 크기 바뀜에만 다음 프레임에 한 번 한다(애니메이션 고리가 없다).
 */

export interface EyepiecePair {
  mode: 'equipment' | 'records';
  target: Target;
  a: SavedState;
  b: SavedState;
  saveable: boolean;
  note?: string;
}

/** 저장 결과. invalid: 기록 공장이 이 쌍으로 비교 기록을 만들지 못했다. */
export type CompareSaveResult = SaveResult | { ok: false; reason: 'invalid' };

export interface CompareScreen {
  open(pair: EyepiecePair): void;
  /** 기본 까닭은 'user'. 앱은 조건이 바뀌어 닫을 때 'parent' 로 닫는다(관측 화면으로 돌아가지 않는다). */
  close(reason?: CloseReason): void;
  isOpen(): boolean;
  destroy(): void;
}

export interface CompareScreenDeps {
  container: HTMLElement;
  overlays: Pick<Overlays, 'register'>;
  /** 다른 점 문장의 계산에 쓴다. 없으면 다른 점 문장을 만들지 않는다. */
  sky?: SkyData;
  skyStars: readonly Star[];
  /** "도감에 기록"을 누를 때 한 번. 지금의 확대를 함께 준다. */
  onSave(pair: EyepiecePair, zoom: Zoom): CompareSaveResult;
  /** 닫힌 뒤(조율자에도 알린 뒤) 한 번. 닫을 때의 확대를 준다. */
  onClosed(reason: CloseReason, zoom: Zoom): void;
  /** 관측창의 CSS 크기. 기본은 배치가 정한 한 변. jsdom 에서는 배치가 없으므로 시험이 바꿔 끼운다. */
  canvasSize?: () => { width: number; height: number };
  createContext?: (canvas: HTMLCanvasElement) => CanvasRenderingContext2D | null;
  createLayer?: DrawInput['createLayer'];
  requestFrame?: (cb: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
  drawers?: typeof DRAWERS;
  /** 관측창 한 장을 그리는 함수(시험이 엿본다). */
  render?: typeof renderEyepiece;
  /** 배치에 쓸 크기를 잰다(없으면 DOM 에서). 재지 못하면 null. */
  measure?: () => CompareLayoutInput | null;
}

const BELOW_TEXT = '땅 아래에 있어서 안 보여.';
const SAVE_TEXT = '도감에 기록';
const SAVED_TEXT = '기록했어';
const SAVE_OK = '비교를 도감에 기록했어!';
export const COMPARE_SAVE_FAIL: Record<Extract<CompareSaveResult, { ok: false }>['reason'], string> = {
  ...RECORD_FAIL,
  invalid: '이 비교는 기록할 수 없어.',
};
const TAB_TEXT = ['처음', '바꾼 뒤'] as const;
const ZOOM_BUTTON: Record<Zoom, string> = { 1: '가까이 보기', 4: '더 가까이', 16: '실제 크기로' };
/** 문장은 모두 합쳐 여섯 줄까지. */
export const MAX_LINES = 6;
/** 배치에서 글 칸에 남겨 두는 높이(이보다 길면 본문이 스크롤한다). */
const LINES_RESERVE_PX = 88;
const GAP_PX = 6;
/** 가로로 이만큼 넘게 밀면 넘긴다. */
const SWIPE_PX = 40;

export interface ComposedLine {
  text: string;
  basis?: Basis;
  kind: 'difference' | 'tier' | 'note';
}

/** 다른 점 문장, 쪽마다의 단계 문장, 메모를 여섯 줄 안에 넣는다. 넘치면 단계 문장을 뒤에서부터 먼저 뺀다. */
export function composeLines(diff: readonly DifferenceLine[], tier: ReadonlyArray<{ text: string; basis?: Basis }>, note: string | null): ComposedLine[] {
  const d: ComposedLine[] = diff.map((l) => ({ text: l.text, basis: l.basis, kind: 'difference' }));
  const t: ComposedLine[] = tier.map((l) => ({ text: l.text, basis: l.basis, kind: 'tier' }));
  const n: ComposedLine[] = note ? [{ text: note, kind: 'note' }] : [];
  while (d.length + t.length + n.length > MAX_LINES && t.length > 0) t.pop();
  return [...d, ...t, ...n].slice(0, MAX_LINES);
}

/** 그 쪽의 단계 안내: 그리지 못했으면 보이지 않는 까닭(그리는 함수의 안내), 그렸으면 단계 문장. */
function tierNote(r: EyepieceResult | null): Note | null {
  if (!r || r.blocked || r.failed) return null;
  if (!r.drew) return r.notes.find((n) => n.role === 'visibility') ?? r.notes[0] ?? null;
  return r.notes.find((n) => n.role === 'tier') ?? null;
}

function localText(s: SavedState): string {
  const l = instantToLocal(s.place.timeZone, new Date(s.instantIso));
  return `${l.year}-${pad2(l.month)}-${pad2(l.day)} ${pad2(l.hour)}:${pad2(l.minute)}`;
}

const setText = (el: HTMLElement, text: string): void => {
  if (el.textContent !== text) el.textContent = text;
};

let idCounter = 0;

interface Pane {
  el: HTMLElement;
  caption: HTMLElement;
  canvas: HTMLCanvasElement;
  zoomBadge: HTMLElement;
  note: HTMLElement;
  tab: HTMLButtonElement;
  ctx: CanvasRenderingContext2D | null;
  ctxTried: boolean;
}

export function createCompareScreen(deps: CompareScreenDeps): CompareScreen {
  const { container } = deps;
  const requestFrame = deps.requestFrame ?? ((cb) => window.requestAnimationFrame(cb));
  const cancelFrame = deps.cancelFrame ?? ((id) => window.cancelAnimationFrame(id));
  const render = deps.render ?? renderEyepiece;
  const drawers = deps.drawers ?? DRAWERS;
  const uid = `cs${++idCounter}`;

  // ---- 뼈대
  const root = div('compare-screen');
  root.hidden = true;
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', '비교 화면');
  const body = div('cs-body');

  const head = div('cs-head');
  const nameEl = document.createElement('h2');
  nameEl.className = 'cs-name';
  nameEl.tabIndex = -1;
  const closeBtn = button('ctl-btn cs-close', '닫기');
  head.append(nameEl, closeBtn);

  const warnEl = document.createElement('p');
  warnEl.className = 'cs-warn';
  warnEl.hidden = true;

  const tablist = div('cs-tabs');
  tablist.setAttribute('role', 'tablist');
  tablist.setAttribute('aria-label', '비교할 두 모습');
  tablist.hidden = true;

  const panesEl = div('cs-panes');
  const panes: Pane[] = [0, 1].map((i) => {
    const el = div('cs-pane');
    el.id = `${uid}-pane-${i}`;
    const caption = document.createElement('p');
    caption.className = 'cs-caption';
    const wrap = div('cs-canvas-wrap');
    const canvas = document.createElement('canvas');
    canvas.className = 'cs-canvas';
    canvas.setAttribute('role', 'img');
    const zoomBadge = document.createElement('span');
    zoomBadge.className = 'cs-zoom';
    zoomBadge.hidden = true;
    wrap.append(canvas, zoomBadge);
    const note = document.createElement('p');
    note.className = 'cs-pane-note';
    note.hidden = true;
    const approx = document.createElement('p');
    approx.className = 'cs-approx';
    approx.textContent = APPROX_LABEL;
    el.append(caption, wrap, note, approx);
    const tab = button('ctl-btn cs-tab', TAB_TEXT[i]);
    tab.id = `${uid}-tab-${i}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', el.id);
    tablist.append(tab);
    panesEl.append(el);
    return { el, caption, canvas, zoomBadge, note, tab, ctx: null, ctxTried: false };
  });

  const buttons = div('cs-buttons');
  const zoomBtn = button('ctl-btn cs-zoom-btn', ZOOM_BUTTON[1]);
  const saveBtn = button('ctl-btn cs-save-btn', SAVE_TEXT);
  // 읽어 주는 장치가 새 글을 알리려면 알림 영역이 늘 그려져 있어야 한다: 바깥 영역은 두고 안쪽 상자만 켜고 끈다.
  const statusEl = div('cs-status');
  statusEl.setAttribute('role', 'status');
  statusEl.setAttribute('aria-live', 'polite');
  const statusBox = document.createElement('p');
  statusBox.className = 'cs-status-text';
  statusBox.hidden = true;
  statusEl.append(statusBox);
  buttons.append(zoomBtn, saveBtn, statusEl);

  const linesEl = document.createElement('ul');
  linesEl.className = 'cs-lines';
  linesEl.setAttribute('role', 'list');

  body.append(head, warnEl, tablist, panesEl, buttons, linesEl);
  root.append(body);
  container.append(root);

  // ---- 상태
  let isOpen = false;
  let pair: EyepiecePair | null = null;
  let zoom: Zoom = 1;
  let selected = 0;
  let pending: number | null = null;
  let saved = false;
  /** 쪽마다 막힘(지평선 아래, 해 가까이). 확대와 크기에 따라 바뀌지 않아 열 때 한 번 구한다. */
  let blocked: Array<'below' | 'sun' | null> = [null, null];
  /** 쪽마다 지금 확대로 마지막에 그린 결과(넘기기에서 아직 보지 않은 쪽은 null). */
  let results: Array<EyepieceResult | null> = [null, null];
  let layoutState: CompareLayout = { mode: 'side', side: 200, scroll: false };
  let layoutDirty = true;
  let drawerFailureLogged = false;

  const sideStates = (): [SavedState, SavedState] => [pair!.a, pair!.b];
  const sunAny = () => blocked.includes('sun');

  // ---- 배치
  function viewport(): { w: number; h: number } {
    return { w: root.clientWidth || window.innerWidth || 0, h: root.clientHeight || window.innerHeight || 0 };
  }
  function measureBox(): CompareLayoutInput | null {
    const W = body.clientWidth;
    const H = body.clientHeight;
    if (!W || !H) return null;
    const v = viewport();
    const paneExtra = Math.max(...panes.map((p) => p.el.offsetHeight - (p.canvas.parentElement as HTMLElement).offsetHeight));
    const shown = [head, warnEl, tablist, buttons].filter((el) => !el.hidden);
    const fixed = shown.reduce((s, el) => s + el.offsetHeight, 0) + Math.max(0, paneExtra) + Math.min(linesEl.offsetHeight, LINES_RESERVE_PX);
    return { viewportW: v.w, viewportH: v.h, availW: W, availH: H, fixedRowsH: fixed + (shown.length + 1) * GAP_PX };
  }
  function layout(): void {
    const m = (deps.measure ?? measureBox)();
    const v = viewport();
    layoutState = compareLayout(m ?? { viewportW: v.w, viewportH: v.h, availW: 0, availH: 0, fixedRowsH: 0 });
    applyMode();
    root.classList.toggle('cs-scroll', layoutState.scroll);
    root.style.setProperty('--cs-side', `${layoutState.side}px`);
  }
  function applyMode(): void {
    const flip = layoutState.mode === 'flip';
    root.classList.toggle('cs-flip', flip);
    root.classList.toggle('cs-side', !flip);
    tablist.hidden = !flip;
    panes.forEach((p, i) => {
      const on = i === selected;
      p.tab.setAttribute('aria-selected', String(on));
      p.tab.tabIndex = on ? 0 : -1;
      if (flip) {
        p.el.setAttribute('role', 'tabpanel');
        p.el.setAttribute('aria-labelledby', p.tab.id);
        p.el.hidden = !on;
      } else {
        p.el.removeAttribute('role');
        p.el.removeAttribute('aria-labelledby');
        p.el.hidden = false;
      }
    });
  }
  const visibleIndices = (): number[] => (layoutState.mode === 'flip' ? [selected] : [0, 1]);

  // ---- 그리기
  const canvasSize = deps.canvasSize ?? (() => ({ width: layoutState.side, height: layoutState.side }));
  let layerFactory: DrawInput['createLayer'] | null | undefined = deps.createLayer;
  function getLayerFactory(): DrawInput['createLayer'] {
    if (layerFactory === undefined) {
      if (deps.createContext) layerFactory = null;
      else {
        const probe = document.createElement('canvas').getContext('2d');
        layerFactory = probe
          ? (w, h) => {
              const c = document.createElement('canvas');
              c.width = w;
              c.height = h;
              const lctx = c.getContext('2d');
              if (!lctx) throw new Error('layer canvas has no 2d context');
              return { ctx: lctx, source: c };
            }
          : null;
      }
    }
    return layerFactory ?? undefined;
  }
  function getContext(p: Pane): CanvasRenderingContext2D | null {
    if (!p.ctxTried) {
      p.ctxTried = true;
      p.ctx = deps.createContext ? deps.createContext(p.canvas) : p.canvas.getContext('2d');
    }
    return p.ctx;
  }
  function sizeCanvas(c: HTMLCanvasElement, w: number, h: number): number {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const bw = Math.round(w * dpr);
    const bh = Math.round(h * dpr);
    if (c.width !== bw) c.width = bw;
    if (c.height !== bh) c.height = bh;
    c.style.width = `${w}px`;
    c.style.height = `${h}px`;
    return dpr;
  }
  function inputFor(s: SavedState): EyepieceInput {
    return {
      target: pair!.target, place: toPlace(s.place), when: new Date(s.instantIso), equipment: s.equipment, zoom, skyStars: deps.skyStars,
      // 어느 한쪽이라도 해 가까이면 두 쪽 모두 그리는 함수를 부르지 않는다(빈 원만)
      drawers: sunAny() ? {} : drawers,
      onDrawerError: (err) => {
        if (drawerFailureLogged) return;
        drawerFailureLogged = true;
        console.error(err);
      },
    };
  }

  function renderAll(): void {
    if (!pair) return;
    if (layoutDirty) {
      const before = layoutState.mode;
      layout();
      // 탭 줄이 보이거나 숨으면 고정 줄 높이가 바뀐다: 한 번 더 잰다
      if (layoutState.mode !== before) layout();
      layoutDirty = false;
    }
    const states = sideStates();
    const px = canvasSize();
    for (const i of visibleIndices()) {
      const p = panes[i];
      const context = px.width >= 1 && px.height >= 1 ? getContext(p) : null;
      if (!context) continue;
      const dpr = sizeCanvas(p.canvas, px.width, px.height);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      const r = render(context, px, { ...inputFor(states[i]), createLayer: getLayerFactory() });
      if (!r.failed) drawerFailureLogged = false;
      results[i] = r;
    }
    syncText();
  }

  function syncText(): void {
    if (!pair) return;
    const states = sideStates();
    const sun = sunAny();
    setText(warnEl, sun ? SUN_WARNING : '');
    warnEl.hidden = !sun;
    panes.forEach((p, i) => {
      let note = '';
      if (!sun && blocked[i] === 'below') note = BELOW_TEXT;
      else if (!sun && results[i] && !results[i]!.drew) note = tierNote(results[i])?.text ?? '';
      setText(p.note, note);
      p.note.hidden = note === '';
      setText(p.zoomBadge, `확대 ${zoom}배`);
      p.zoomBadge.hidden = zoom === 1;
    });
    setText(zoomBtn, ZOOM_BUTTON[zoom]);

    // 문장
    let diff: DifferenceLine[] = [];
    if (pair.mode === 'equipment' && !sun && deps.sky) {
      const d = describeDifference(
        { subject: { type: 'target', id: pair.target.id }, varies: 'equipment', aim: null, a: { ...states[0], zoom }, b: { ...states[1], zoom } },
        deps.sky,
      );
      if (d.blocked === null) diff = d.lines;
    }
    const tier: Array<{ text: string; basis?: Basis }> = [];
    if (!sun) {
      states.forEach((s, i) => {
        if (blocked[i]) return;
        const n = tierNote(results[i]);
        if (n) tier.push({ text: `${equipmentLabel(s.equipment)}: ${n.text}`, basis: n.basis });
      });
    }
    const composed = composeLines(diff, tier, pair.note ?? null);
    const sig = JSON.stringify(composed);
    if (linesEl.dataset.sig !== sig) {
      linesEl.dataset.sig = sig;
      linesEl.replaceChildren(
        ...composed.map((l) => {
          const li = document.createElement('li');
          li.className = l.kind === 'note' ? 'cs-line cs-note' : 'cs-line';
          li.append(l.text);
          if (l.basis) {
            const b = document.createElement('span');
            b.className = 'os-row-basis';
            b.textContent = BASIS_TEXT[l.basis];
            li.append(' ', b);
          }
          return li;
        }),
      );
    }
    linesEl.hidden = composed.length === 0;
    syncSave();
  }

  function canSave(): boolean {
    return !!pair && pair.saveable && !sunAny() && !(blocked[0] === 'below' && blocked[1] === 'below');
  }
  function syncSave(): void {
    // 저장할 수 없는 쌍에는 단추가 없다(숨기지 않고 뺀다)
    if (pair?.saveable && !saveBtn.isConnected) buttons.insertBefore(saveBtn, statusEl);
    else if (!pair?.saveable && saveBtn.isConnected) saveBtn.remove();
    setText(saveBtn, saved ? SAVED_TEXT : SAVE_TEXT);
    if (canSave() && !saved) saveBtn.removeAttribute('aria-disabled');
    else saveBtn.setAttribute('aria-disabled', 'true');
  }
  function setStatus(text: string): void {
    setText(statusBox, text);
    statusBox.hidden = text === '';
    statusEl.classList.toggle('has-text', text !== '');
  }

  function markDirty(): void {
    if (!isOpen || pending !== null) return;
    pending = requestFrame(() => {
      pending = null;
      if (isOpen) renderAll();
    });
  }

  // ---- 단추
  zoomBtn.addEventListener('click', () => {
    if (!isOpen) return;
    zoom = ZOOM_STEPS[(ZOOM_STEPS.indexOf(zoom) + 1) % ZOOM_STEPS.length];
    results = [null, null];
    saved = false;
    setStatus('');
    syncText();
    markDirty();
  });
  saveBtn.addEventListener('click', () => {
    if (!isOpen || !pair || saved || !canSave()) return; // 꺼져 있다
    const r = deps.onSave(pair, zoom);
    if (r.ok) {
      saved = true;
      setStatus(SAVE_OK);
    } else {
      setStatus(COMPARE_SAVE_FAIL[r.reason]);
    }
    syncSave();
  });
  closeBtn.addEventListener('click', () => close('user'));

  // ---- 넘기기: 탭, 화살표, 밀기
  function select(i: number, focusTab = false): void {
    if (layoutState.mode !== 'flip') return;
    const next = ((i % 2) + 2) % 2;
    if (next !== selected) {
      selected = next;
      applyMode();
      syncText();
      markDirty();
    }
    if (focusTab) panes[selected].tab.focus();
  }
  panes.forEach((p, i) => p.tab.addEventListener('click', () => select(i)));
  tablist.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (!(e.target instanceof HTMLElement) || e.target.getAttribute('role') !== 'tab') return;
    e.preventDefault();
    select(selected + (e.key === 'ArrowRight' ? 1 : -1), true);
  });
  let swipeStart: { id: number; x: number; y: number } | null = null;
  panesEl.addEventListener('pointerdown', (e) => {
    swipeStart = layoutState.mode === 'flip' ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
  });
  panesEl.addEventListener('pointerup', (e) => {
    const s = swipeStart;
    swipeStart = null;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    // 세로로 더 많이 밀었으면 스크롤이다
    if (Math.abs(dx) <= SWIPE_PX || Math.abs(dy) >= Math.abs(dx)) return;
    select(selected + (dx < 0 ? 1 : -1));
  });
  panesEl.addEventListener('pointercancel', () => {
    swipeStart = null;
  });

  // ---- 열고 닫기
  const overlay = deps.overlays.register('compare-screen', 'screen', (reason) => close(reason), { compactBottom: true });

  function open(next: EyepiecePair): void {
    pair = next;
    zoom = (ZOOM_STEPS as readonly number[]).includes(next.a.zoom) ? next.a.zoom : 1;
    selected = 0;
    saved = false;
    results = [null, null];
    drawerFailureLogged = false;
    layoutDirty = true;
    setStatus('');
    blocked = [next.a, next.b].map((s) => planEyepiece({ width: 0, height: 0 }, { ...baseInput(s) }).blocked);
    setText(nameEl, `${next.target.nameKo} 비교`);
    root.setAttribute('aria-label', `${next.target.nameKo} 비교`);
    panes.forEach((p, i) => {
      const s = i === 0 ? next.a : next.b;
      const label = equipmentLabel(s.equipment);
      setText(p.caption, next.mode === 'records' ? `${s.place.nameKo} · ${localText(s)} · ${label}` : label);
      p.canvas.setAttribute('aria-label', `${next.target.nameKo}, ${label}으로 본 모습(근사)`);
    });
    const wasOpen = isOpen;
    isOpen = true;
    root.hidden = false;
    renderAll();
    if (!isOpen) return;
    body.scrollTop = 0;
    nameEl.focus();
    if (!wasOpen) {
      overlay.opened(); // 아래 판이 접혀 크기가 바뀌면 크기 감시가 다시 그린다
      startObservers();
    }
  }
  function baseInput(s: SavedState): EyepieceInput {
    return { target: pair!.target, place: toPlace(s.place), when: new Date(s.instantIso), equipment: s.equipment, zoom, skyStars: deps.skyStars };
  }

  function close(reason: CloseReason = 'user'): void {
    if (!isOpen) return;
    isOpen = false;
    if (pending !== null) {
      cancelFrame(pending);
      pending = null;
    }
    stopObservers();
    swipeStart = null;
    root.hidden = true;
    const z = zoom;
    pair = null;
    results = [null, null];
    setStatus('');
    overlay.closed();
    deps.onClosed(reason, z);
  }

  let resizeObserver: ResizeObserver | null = null;
  const onResize = () => {
    layoutDirty = true;
    markDirty();
  };
  function startObservers(): void {
    window.addEventListener('resize', onResize);
    if (typeof ResizeObserver === 'function' && !resizeObserver) {
      resizeObserver = new ResizeObserver(onResize);
      resizeObserver.observe(root);
    }
  }
  function stopObservers(): void {
    window.removeEventListener('resize', onResize);
    resizeObserver?.disconnect();
    resizeObserver = null;
  }

  return {
    open,
    close: (reason) => close(reason ?? 'user'),
    isOpen: () => isOpen,
    destroy() {
      if (pending !== null) cancelFrame(pending);
      pending = null;
      stopObservers();
      isOpen = false;
      pair = null;
      overlay.closed();
      root.remove();
    },
  };
}
