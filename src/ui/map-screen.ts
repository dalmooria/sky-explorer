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
}

const LIGHT_LABEL = { day: '낮', twilight: '해 질 녘이나 새벽', night: '밤' } as const;

function latText(latDeg: number): string {
  return `${latDeg >= 0 ? '북위' : '남위'} ${Math.abs(latDeg).toFixed(1)}°`;
}

export function createMapScreen(deps: MapScreenDeps): MapScreen {
  const { container, store, places } = deps;
  const area = deps.mapArea ?? (() => ({ width: wrap.clientWidth, height: wrap.clientHeight }));
  const createContext = deps.createContext ?? ((c: HTMLCanvasElement) => c.getContext('2d'));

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
  cardEl.setAttribute('aria-live', 'polite');
  const candidatesEl = div('map-candidates');
  candidatesEl.setAttribute('role', 'group');
  candidatesEl.setAttribute('aria-label', '가까운 도시들');
  const listEl = div('map-list');
  listEl.setAttribute('role', 'group');
  listEl.setAttribute('aria-label', '도시 목록');
  side.append(cardEl, candidatesEl, listEl);
  body.append(wrap, side);
  root.append(head, body);
  container.append(root);

  // ---- 상태
  let isOpen = false;
  let mine: Place | null = null;
  let selected: Place | null = null;
  let rect: MapRect = fitMap(1, 1);
  let lastDrawMs = NaN;
  let lastDrawPlaceId = '';
  const ctx = createContext(canvas);

  const allPlaces = (): Place[] => (mine ? [mine, ...places] : [...places]);

  function layout(): void {
    const a = area();
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.style.width = `${a.width}px`;
    canvas.style.height = `${a.height}px`;
    canvas.width = Math.max(1, Math.round(a.width * dpr));
    canvas.height = Math.max(1, Math.round(a.height * dpr));
    ctx?.setTransform?.(dpr, 0, 0, dpr, 0, 0);
    if (ctx) ctx.imageSmoothingEnabled = false;
    rect = fitMap(a.width, a.height);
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
  function renderCard(): void {
    cardEl.replaceChildren();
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
    const name = document.createElement('h3');
    name.className = 'map-card-name';
    name.textContent = selected.nameKo;
    const time = document.createElement('p');
    time.className = 'map-card-time';
    time.textContent = `현지 시각 ${l.month}월 ${l.day}일 ${pad2(l.hour)}:${pad2(l.minute)}`;
    const light = document.createElement('p');
    light.className = 'map-card-light';
    light.textContent = LIGHT_LABEL[cellShade(alt)];
    const lat = document.createElement('p');
    lat.className = 'map-card-lat';
    lat.textContent = latText(selected.latDeg);
    cardEl.append(name, time, light, lat);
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

  function renderList(): void {
    const currentId = store.get().place.id;
    listEl.replaceChildren();
    for (const p of allPlaces()) {
      const b = button('ctl-btn ctl-item map-city', p.nameKo);
      if (p.id === currentId) b.setAttribute('aria-current', 'true');
      b.addEventListener('click', () => select(p));
      listEl.append(b);
    }
  }

  function showCandidates(list: readonly Place[]): void {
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
    layout();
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
    deps.onOpenChange?.(false);
  }

  const onKey = (e: KeyboardEvent) => {
    // 날짜 고르기가 먼저 Escape 를 받았으면(preventDefault) 지도는 닫지 않는다.
    if (e.key === 'Escape' && isOpen && !e.defaultPrevented) {
      e.preventDefault();
      close();
    }
  };
  document.addEventListener('keydown', onKey);

  const onResize = () => {
    if (!isOpen) return;
    layout();
    draw();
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
    renderCard(); // 현지 시각과 낮·밤은 순간이 바뀔 때마다 새로 쓴다.
    renderList();
    if (c.place.id !== lastDrawPlaceId || Math.abs(c.instant.getTime() - lastDrawMs) > MAP_REDRAW_MS) draw();
  });

  return {
    open,
    close,
    isOpen: () => isOpen,
    setMyPlace(p) {
      mine = p;
      if (selected && !allPlaces().some((x) => x.id === selected!.id)) selected = null;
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
      root.remove();
    },
  };
}
