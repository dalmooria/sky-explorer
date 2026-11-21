import { sunAltitudeFrom, subsolarPoint } from '../astro/subsolar';
import type { Place } from '../astro/types';
import { cellShade, drawMap, type MapMarker } from '../map/map-render';
import { pickCity } from '../map/pick-city';
import { fitMap, type MapRect } from '../map/projection';
import type { ConditionStore } from '../state/conditions';
import { instantToLocal } from '../time/zoned';
import { button, div, pad2 } from './dom';

/** P18: 순간이 이만큼 넘게 바뀌어야 지도를 다시 그린다. */
export const MAP_REDRAW_MS = 60_000;
/** 이보다 많이 움직인 눌렀다 뗌은 끌기라서 도시를 고르지 않는다. */
const DRAG_PX = 8;

export interface MapScreen {
  open(): void;
  close(): void;
  isOpen(): boolean;
  /** 내 위치를 받았을 때(작업 11) 지도에 점과 목록 항목을 더한다. null 이면 지운다. */
  setMyPlace(place: Place | null): void;
  destroy(): void;
}

export interface MapScreenDeps {
  container: HTMLElement;
  store: ConditionStore;
  places: readonly Place[];
  onMyLocation: () => void;
  onTravel: (place: Place) => void;
  onOpenChange?: (open: boolean) => void;
  /** 지도 캔버스가 쓸 수 있는 CSS 크기. 기본은 캔버스 부모의 clientWidth/clientHeight. */
  mapArea?: () => { width: number; height: number };
  createContext?: (canvas: HTMLCanvasElement) => CanvasRenderingContext2D | null;
  /** 기기 픽셀 비율. 기본은 window.devicePixelRatio. 어느 쪽이든 MAX_MAP_PIXEL_RATIO 를 넘지 않는다. */
  pixelRatio?: () => number;
}

/** 지도 캔버스의 픽셀 비율 상한(3배 화면에서 9배 픽셀을 그리지 않게). */
export const MAX_MAP_PIXEL_RATIO = 2;
/** 지도가 열려 있는 동안 지도 밑에 가려지는 조작 도구: 탭으로 닿지 않게 inert 로 둔다. */
const COVERED_SELECTOR = '.ctl-top-right, .explore-hint';

const LIGHT_LABEL = { day: '낮', twilight: '해 질 녘이나 새벽', night: '밤' } as const;

function timeText(l: { month: number; day: number; hour: number; minute: number }): string {
  return `${l.month}월 ${l.day}일 ${pad2(l.hour)}:${pad2(l.minute)}`;
}

function latText(latDeg: number): string {
  return `${latDeg >= 0 ? '북위' : '남위'} ${Math.abs(latDeg).toFixed(1)}°`;
}

export function createMapScreen(deps: MapScreenDeps): MapScreen {
  const { container, store, places } = deps;
  const area = deps.mapArea ?? (() => ({ width: wrap.clientWidth, height: wrap.clientHeight }));
  const createContext = deps.createContext ?? ((c: HTMLCanvasElement) => c.getContext('2d'));
  const pixelRatio = () => Math.min(MAX_MAP_PIXEL_RATIO, Math.max(1, deps.pixelRatio?.() ?? (window.devicePixelRatio || 1)));

  // ---- 뼈대
  const root = div('map-screen');
  root.hidden = true;
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', '세계 지도');
  const head = div('map-head');
  const title = document.createElement('h2');
  title.className = 'map-title';
  title.textContent = '세계 지도';
  const myBtn = button('ctl-btn map-mine-btn', '내 위치');
  myBtn.addEventListener('click', () => deps.onMyLocation());
  const closeBtn = button('ctl-btn map-close', '닫기');
  closeBtn.addEventListener('click', () => close());
  head.append(title, myBtn, closeBtn);

  const body = div('map-body');
  const wrap = div('map-canvas-wrap');
  const canvas = document.createElement('canvas');
  canvas.className = 'map-canvas';
  canvas.setAttribute('aria-label', '세계 지도. 아래 목록에서도 도시를 고를 수 있어.');
  wrap.append(canvas);

  const side = div('map-side');
  const cardEl = div('map-card');
  // 읽어 주는 알림은 고른 도시가 바뀔 때만: 순간이 흐르며 바뀌는 글자(.map-card)에는 aria-live 를 달지 않는다.
  const statusEl = div('map-status');
  statusEl.setAttribute('role', 'status');
  statusEl.setAttribute('aria-live', 'polite');
  let announcedId: string | null = null;
  const candidatesEl = div('map-candidates');
  candidatesEl.setAttribute('role', 'group');
  candidatesEl.setAttribute('aria-label', '가까운 도시들');
  const listEl = div('map-list');
  listEl.setAttribute('role', 'group');
  listEl.setAttribute('aria-label', '도시 목록');
  // 카드와 후보는 스크롤하지 않는 자리(.map-pick)에, 30곳 목록만 따로 스크롤한다: 고른 도시의 카드와 단추가 늘 보인다.
  const pick = div('map-pick');
  pick.append(statusEl, cardEl, candidatesEl);
  side.append(pick, listEl);
  body.append(wrap, side);
  root.append(head, body);
  container.append(root);

  // ---- 상태
  let isOpen = false;
  const inerted: HTMLElement[] = [];
  let mine: Place | null = null;
  let selected: Place | null = null;
  let rect: MapRect = fitMap(1, 1);
  let lastDrawMs = NaN;
  let lastDrawPlaceId = '';
  const ctx = createContext(canvas);

  const allPlaces = (): Place[] => (mine ? [mine, ...places] : [...places]);

  let laidOut = { width: -1, height: -1, dpr: -1 };
  /** 지도 크기를 다시 읽어 캔버스에 맞춘다. 크기가 그대로면(force 가 아니면) 아무것도 하지 않는다. */
  function relayout(force: boolean): boolean {
    const a = area();
    const dpr = pixelRatio();
    if (!force && a.width === laidOut.width && a.height === laidOut.height && dpr === laidOut.dpr) return false;
    laidOut = { width: a.width, height: a.height, dpr };
    canvas.style.width = `${a.width}px`;
    canvas.style.height = `${a.height}px`;
    canvas.width = Math.max(1, Math.round(a.width * dpr));
    canvas.height = Math.max(1, Math.round(a.height * dpr));
    ctx?.setTransform?.(dpr, 0, 0, dpr, 0, 0);
    if (ctx) ctx.imageSmoothingEnabled = false;
    rect = fitMap(a.width, a.height);
    return true;
  }

  function draw(): void {
    const c = store.get();
    lastDrawMs = c.instant.getTime();
    lastDrawPlaceId = c.place.id;
    if (!ctx) return;
    const markers: MapMarker[] = allPlaces().map((p) => ({
      place: p,
      selected: selected?.id === p.id,
      current: c.place.id === p.id,
      mine: mine !== null && p.id === mine.id,
    }));
    drawMap(ctx, rect, c.instant, markers);
  }

  // ---- 카드와 목록
  let timeEl: HTMLElement | null = null;
  let lightEl: HTMLElement | null = null;
  let cardKey = '';
  /** 카드를 새로 짓는 것은 고른 도시나 지금 있는 도시가 바뀔 때만. 순간만 바뀌면 글자만 고친다. */
  function renderCard(): void {
    cardKey = `${selected?.id ?? ''}|${store.get().place.id}`;
    timeEl = lightEl = null;
    cardEl.replaceChildren();
    if ((selected?.id ?? null) !== announcedId) {
      announcedId = selected?.id ?? null;
      statusEl.textContent = selected ? selected.nameKo : '';
    }
    if (!selected) {
      const hint = document.createElement('p');
      hint.className = 'map-card-hint';
      hint.textContent = '지도나 목록에서 도시를 골라 봐.';
      cardEl.append(hint);
      return;
    }
    const c = store.get();
    const l = instantToLocal(selected.timeZone, c.instant);
    const alt = sunAltitudeFrom(subsolarPoint(c.instant), selected.latDeg, selected.lonDeg);
    const info = div('map-card-info');
    const name = document.createElement('h3');
    name.className = 'map-card-name';
    name.textContent = selected.nameKo;
    const line = document.createElement('p');
    line.className = 'map-card-line';
    const part = (cls: string, text: string) => {
      const el = document.createElement('span');
      el.className = cls;
      el.textContent = text;
      return el;
    };
    const time = part('map-card-time', timeText(l));
    const light = part('map-card-light', LIGHT_LABEL[cellShade(alt)]);
    const lat = part('map-card-lat', latText(selected.latDeg));
    line.append(time, ' · ', light, ' · ', lat);
    info.append(name, line);
    timeEl = time;
    lightEl = light;
    cardEl.append(info);
    if (selected.id === c.place.id) {
      const here = document.createElement('p');
      here.className = 'map-here';
      here.textContent = '지금 여기 있어';
      cardEl.append(here);
    } else {
      const target = selected;
      const go = button('ctl-btn map-go', '여기로 이동');
      go.addEventListener('click', () => {
        close();
        deps.onTravel(target);
      });
      cardEl.append(go);
    }
  }

  const listKeyOf = () => `${store.get().place.id}|${mine ? `${mine.id}|${mine.latDeg}|${mine.lonDeg}` : ''}`;
  let listKey = '';
  /** 순간이 바뀔 때: 같은 노드의 글자만 바꾼다(누르는 중인 단추와 초점, 읽어 주는 장치를 건드리지 않는다). */
  function updateCardTexts(): void {
    if (!selected || !timeEl || !lightEl) return;
    const c = store.get();
    const l = instantToLocal(selected.timeZone, c.instant);
    const alt = sunAltitudeFrom(subsolarPoint(c.instant), selected.latDeg, selected.lonDeg);
    const t = timeText(l);
    const lt = LIGHT_LABEL[cellShade(alt)];
    if (timeEl.textContent !== t) timeEl.textContent = t;
    if (lightEl.textContent !== lt) lightEl.textContent = lt;
  }

  function renderList(): void {
    const currentId = store.get().place.id;
    listKey = listKeyOf();
    listEl.replaceChildren();
    for (const p of allPlaces()) {
      const b = button('ctl-btn ctl-item map-city', p.nameKo);
      if (p.id === currentId) b.setAttribute('aria-current', 'true');
      b.addEventListener('click', () => select(p));
      listEl.append(b);
    }
  }

  let shown: Place[] = [];
  function showCandidates(list: readonly Place[]): void {
    shown = [...list];
    candidatesEl.replaceChildren();
    for (const p of list) {
      const b = button('ctl-btn ctl-item map-candidate', p.nameKo);
      b.addEventListener('click', () => select(p));
      candidatesEl.append(b);
    }
  }

  function select(p: Place | null): void {
    selected = p;
    showCandidates([]);
    renderCard();
    if (isOpen) draw();
  }

  // ---- 지도에서 고르기
  let down: { x: number; y: number } | null = null;
  canvas.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('pointerup', (e) => {
    const start = down;
    down = null;
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > DRAG_PX) return;
    const box = canvas.getBoundingClientRect();
    const found = pickCity(rect, allPlaces(), e.clientX - box.left, e.clientY - box.top);
    if (found.length === 1) select(found[0]);
    else if (found.length > 1) {
      selected = null;
      renderCard();
      showCandidates(found);
      draw();
    } else select(null);
  });
  canvas.addEventListener('pointercancel', () => {
    down = null;
  });

  // ---- 열고 닫기
  function open(): void {
    if (isOpen) return;
    isOpen = true;
    root.hidden = false;
    for (const el of container.querySelectorAll<HTMLElement>(COVERED_SELECTOR)) {
      if (!el.hasAttribute('inert')) {
        el.setAttribute('inert', '');
        inerted.push(el);
      }
    }
    relayout(true);
    renderList();
    renderCard();
    draw();
    closeBtn.focus();
    deps.onOpenChange?.(true);
  }
  function close(): void {
    if (!isOpen) return;
    isOpen = false;
    root.hidden = true;
    for (const el of inerted) el.removeAttribute('inert');
    inerted.length = 0;
    deps.onOpenChange?.(false);
  }

  const onKey = (e: KeyboardEvent) => {
    // 날짜 고르기가 먼저 Escape 를 받았으면(preventDefault) 지도는 닫지 않는다.
    // 주의: controls 의 Escape 처리기가 이것보다 먼저 등록돼 있어야 한다(main.ts 에서 createControls 가 먼저).
    if (e.key === 'Escape' && isOpen && !e.defaultPrevented) {
      e.preventDefault();
      close();
    }
  };
  document.addEventListener('keydown', onKey);

  const onResize = () => {
    if (!isOpen) return;
    if (relayout(false)) draw(); // 크기가 그대로면(열 때 관찰자가 한 번 더 부르는 경우 등) 다시 그리지 않는다.
  };
  window.addEventListener('resize', onResize);
  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserver === 'function') {
    observer = new ResizeObserver(onResize);
    observer.observe(wrap);
  }

  renderList();
  renderCard();

  const unsubscribe = store.subscribe((c) => {
    if (!isOpen) return;
    if (cardKey !== `${selected?.id ?? ''}|${c.place.id}`) renderCard();
    else updateCardTexts();
    if (listKey !== listKeyOf()) renderList();
    if (c.place.id !== lastDrawPlaceId || Math.abs(c.instant.getTime() - lastDrawMs) > MAP_REDRAW_MS) draw();
  });

  return {
    open,
    close,
    isOpen: () => isOpen,
    setMyPlace(p) {
      const old = mine;
      mine = p;
      // 내 위치를 새로 받으면 같은 id 의 옛 객체를 새 것으로 갈아 끼운다(카드의 좌표·시각, 이동 대상이 새 값을 따른다).
      const rebind = (x: Place): Place | null => (old && x === old ? p : x);
      if (selected) selected = rebind(selected);
      if (selected && !allPlaces().some((x) => x.id === selected!.id)) selected = null;
      if (shown.length) {
        const next = shown.map(rebind).filter((x): x is Place => x !== null);
        if (next.some((x, i) => x !== shown[i]) || next.length !== shown.length) showCandidates(next);
      }
      renderList();
      if (isOpen) {
        renderCard();
        draw();
      }
    },
    destroy() {
      unsubscribe();
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      observer?.disconnect();
      for (const el of inerted) el.removeAttribute('inert');
      root.remove();
    },
  };
}
