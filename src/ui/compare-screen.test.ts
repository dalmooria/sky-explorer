// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import shippedConstellations from '../../public/data/constellations.v1.json';
import shippedStars from '../../public/data/stars.v1.json';
import { observability } from '../astro/observability';
import * as differenceModule from '../compare/difference';
import { directionalParticle } from '../compare/difference';
import { loadSkyData, type SkyData, type Star } from '../data/load';
import { PLACES } from '../data/places';
import { DATA_VERSION, type SavedPlace, type SavedState } from '../journal/record';
import { createFakeContext } from '../observe/fake-context';
import { DOT_FOR_DISK_NOTE } from '../observe/draw-planet';
import { DRAWERS, type DrawResult, type ObserveFrame } from '../observe/frame';
import { renderEyepiece } from '../observe/render-eyepiece';
import { equipmentLabel, type Equipment } from '../optics/equipment';
import { SUN_WARNING } from '../targets/descriptions.ko';
import { targetById, TARGETS, type TargetKind } from '../targets/targets';
import type { CompareLayoutInput } from './compare-layout';
import { COMPARE_SAVE_FAIL, composeLines, createCompareScreen, type CompareSaveResult, type CompareScreen, type EyepiecePair } from './compare-screen';
import { APPROX_LABEL } from './observe-screen';
import { createOverlays, type CloseReason, type Overlays } from './overlays';

vi.mock('../compare/difference', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../compare/difference')>();
  return { ...actual, describeDifference: vi.fn(actual.describeDifference) };
});

const sky: SkyData = await loadSkyData((async (input: RequestInfo | URL) => {
  const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
  return new Response(JSON.stringify(body), { status: 200 });
}) as typeof fetch);

const SEOUL = PLACES.find((p) => p.id === 'seoul')!;
const SYDNEY = PLACES.find((p) => p.id === 'sydney')!;
const saved = (p: typeof SEOUL): SavedPlace => ({ id: p.id, nameKo: p.nameKo, latDeg: p.latDeg, lonDeg: p.lonDeg, elevationM: p.elevationM, timeZone: p.timeZone });
/** 서울 21:00, 토성이 높이 떠 있는 어두운 때(아래 시험이 observability 로 확인한다). */
const T_DARK = '2026-11-20T12:00:00.000Z';
/** 서울 정오: 토성은 땅 아래. */
const T_NOON = '2026-11-21T03:00:00.000Z';
/** 서울 정오의 수성: 해에 너무 가깝다. */
const T_MERCURY = '2026-12-20T03:00:00.000Z';
/** 시드니 21:00 (AEDT, UTC+11). */
const T_SYDNEY = '2026-11-20T10:00:00.000Z';
const S70: Equipment = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' };
const S203X: Equipment = { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'xcel-lx-9mm' };
const STARS: Star[] = [{ id: 1, hip: 1, raHours: 1, decDeg: 1, mag: 5, ci: 0.5, pmRaMasYr: 0, pmDecMasYr: 0 }];

function state(over: Partial<SavedState> = {}): SavedState {
  return {
    place: saved(SEOUL), instantIso: T_DARK, equipment: S70, targetId: 'saturn',
    view: { azDeg: 180, altDeg: 30, fovDeg: 70, mode: 'walk' }, zoom: 1, options: { lines: true, names: true },
    data: { ...DATA_VERSION }, ...over,
  };
}
function equipmentPair(targetId: string, iso: string, ea: Equipment = S70, eb: Equipment = S203X, over: Partial<EyepiecePair> = {}): EyepiecePair {
  return { mode: 'equipment', target: targetById(targetId)!, a: state({ targetId, instantIso: iso, equipment: ea }), b: state({ targetId, instantIso: iso, equipment: eb }), saveable: true, ...over };
}

const SIDE_MEASURE: CompareLayoutInput = { viewportW: 1280, viewportH: 720, availW: 1264, availH: 572, fixedRowsH: 120 };
const FLIP_MEASURE: CompareLayoutInput = { viewportW: 360, viewportH: 640, availW: 344, availH: 340, fixedRowsH: 120 };

const ALL_KINDS: TargetKind[] = ['moon', 'planet', 'double', 'openCluster', 'globular', 'nebula', 'galaxy'];
let drawerCalls: Array<{ frame: ObserveFrame; aperture: number }>;
/** 장비의 구경(mm)별 그리기 결과. 없으면 그렸다고 한다. */
let resultByAperture: Map<number, DrawResult>;
const fakeDrawers = (): typeof DRAWERS =>
  Object.fromEntries(
    ALL_KINDS.map((k) => [
      k,
      (_ctx: CanvasRenderingContext2D, frame: ObserveFrame) => {
        drawerCalls.push({ frame, aperture: frame.optics.apertureMm });
        return resultByAperture.get(frame.optics.apertureMm) ?? { notes: [], drew: true };
      },
    ]),
  ) as typeof DRAWERS;

let container: HTMLElement;
let overlays: Overlays;
let screen: CompareScreen;
let rafQueue: Array<FrameRequestCallback | null>;
let render: ReturnType<typeof vi.fn<typeof renderEyepiece>>;
let contexts: Map<HTMLCanvasElement, ReturnType<typeof createFakeContext>>;
let onSave: ReturnType<typeof vi.fn<(pair: EyepiecePair, zoom: 1 | 4 | 16) => CompareSaveResult>>;
let onClosed: ReturnType<typeof vi.fn<(reason: CloseReason, zoom: 1 | 4 | 16) => void>>;
let measure: CompareLayoutInput | null;
let saveResult: CompareSaveResult;

function build(): void {
  container = document.createElement('div');
  document.body.append(container);
  overlays = createOverlays({ container, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
  rafQueue = [];
  drawerCalls = [];
  resultByAperture = new Map();
  contexts = new Map();
  render = vi.fn(renderEyepiece);
  saveResult = { ok: true };
  onSave = vi.fn(() => saveResult);
  onClosed = vi.fn();
  measure = SIDE_MEASURE;
  vi.mocked(differenceModule.describeDifference).mockClear();
  screen = createCompareScreen({
    container, overlays, sky, skyStars: STARS,
    onSave: (p, z) => onSave(p, z),
    onClosed: (r, z) => onClosed(r, z),
    canvasSize: () => ({ width: 300, height: 300 }),
    createContext: (canvas) => {
      let c = contexts.get(canvas);
      if (!c) contexts.set(canvas, (c = createFakeContext()));
      return c.ctx;
    },
    requestFrame: (cb) => rafQueue.push(cb),
    cancelFrame: (id) => void (rafQueue[id - 1] = null),
    render: (...a) => render(...a),
    drawers: fakeDrawers(),
    measure: () => measure,
  });
}
const flush = () => {
  for (let i = 0; i < 5 && rafQueue.some((x) => x); i++) {
    const q = rafQueue.splice(0);
    for (const cb of q) cb?.(0);
  }
};

beforeEach(() => build());
afterEach(() => {
  screen.destroy();
  overlays.destroy();
  document.body.replaceChildren();
});

const root = () => container.querySelector<HTMLElement>('.compare-screen')!;
const panes = () => [...root().querySelectorAll<HTMLElement>('.cs-pane')];
const canvases = () => panes().map((p) => p.querySelector('canvas')!);
const tabs = () => [...root().querySelectorAll<HTMLButtonElement>('[role="tab"]')];
const tablist = () => root().querySelector<HTMLElement>('[role="tablist"]')!;
const byText = (text: string) => [...root().querySelectorAll('button')].find((b) => b.textContent === text);
const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const saveBtn = () => root().querySelector<HTMLButtonElement>('.cs-save-btn');
const zoomBtn = () => root().querySelector<HTMLButtonElement>('.cs-zoom-btn')!;
const lines = () => [...root().querySelectorAll<HTMLElement>('.cs-lines > li')];
const statusText = () => root().querySelector('[role="status"]')!.textContent;
const paneNote = (i: number) => panes()[i].querySelector<HTMLElement>('.cs-pane-note')!;
const visiblePanes = () => panes().filter((p) => !p.hidden);
const inputs = () => render.mock.calls.map((c) => c[2]);
const count = (hay: string, needle: string) => hay.split(needle).length - 1;
function pointer(el: Element, type: string, x: number, y: number, id = 1) {
  const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
  Object.defineProperty(e, 'pointerId', { value: id });
  el.dispatchEvent(e);
}
function swipe(el: Element, dx: number, dy: number) {
  pointer(el, 'pointerdown', 150, 150);
  pointer(el, 'pointerup', 150 + dx, 150 + dy);
}

describe('real data assumptions', () => {
  test('Saturn is well up at Seoul at T_DARK, below at T_NOON; Mercury at T_MERCURY is above the horizon', () => {
    expect(observability(targetById('saturn')!, SEOUL, new Date(T_DARK)).state).toBe('good');
    expect(observability(targetById('saturn')!, SEOUL, new Date(T_NOON)).state).toBe('below');
    expect(observability(targetById('mercury')!, SEOUL, new Date(T_MERCURY)).altDeg).toBeGreaterThan(0);
    expect(observability(targetById('saturn')!, SYDNEY, new Date(T_SYDNEY)).state).not.toBe('below');
  });
});

describe('createCompareScreen: side by side', () => {
  test('registers as a screen that folds the bottom panel, and is hidden until opened', () => {
    expect(root().hidden).toBe(true);
    screen.open(equipmentPair('saturn', T_DARK));
    expect(screen.isOpen()).toBe(true);
    expect(overlays.isOpen('compare-screen')).toBe(true);
    expect(overlays.needsCompactBottom()).toBe(true);
    expect(root().hidden).toBe(false);
  });

  test('both panes call renderEyepiece once with the same target, place, instant and zoom, differing only in equipment', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    flush();
    expect(render).toHaveBeenCalledTimes(2);
    const [a, b] = inputs();
    expect(a.target.id).toBe('saturn');
    expect(b.target.id).toBe('saturn');
    // 기록의 장소(placeOf): 여섯 필드가 목록과 같으면 목록의 Place
    expect(a.place).toBe(SEOUL);
    expect(b.place).toBe(SEOUL);
    expect(a.when.toISOString()).toBe(T_DARK);
    expect(b.when.toISOString()).toBe(T_DARK);
    expect(a.zoom).toBe(1);
    expect(b.zoom).toBe(1);
    expect(a.equipment).toEqual(S70);
    expect(b.equipment).toEqual(S203X);
    // 칸마다 제 캔버스에 그린다
    expect(render.mock.calls[0][0]).toBe(contexts.get(canvases()[0])!.ctx);
    expect(render.mock.calls[1][0]).toBe(contexts.get(canvases()[1])!.ctx);
    expect(render.mock.calls[0][1]).toEqual({ width: 300, height: 300 });
    expect(drawerCalls.map((d) => d.aperture)).toEqual([70, 203]);
  });

  test('each pane has its equipment label and "눈으로 보는 모습(근사)"; there is no tablist; the title names the target', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    expect(root().querySelector('.cs-name')!.textContent).toBe('토성 비교');
    expect(byText('닫기')).toBeDefined();
    expect(panes()).toHaveLength(2);
    expect(visiblePanes()).toHaveLength(2);
    expect(panes()[0].querySelector('.cs-caption')!.textContent).toBe(equipmentLabel(S70));
    expect(panes()[1].querySelector('.cs-caption')!.textContent).toBe(equipmentLabel(S203X));
    for (const p of panes()) expect(p.querySelector('.cs-approx')!.textContent).toBe(APPROX_LABEL);
    expect(tablist().hidden).toBe(true);
    for (const p of panes()) expect(p.getAttribute('role')).toBeNull();
  });

  test('the canvas size follows the device pixel ratio and the transform is set before drawing', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    const c = canvases()[0];
    expect(c.width).toBe(300 * (window.devicePixelRatio || 1));
    expect(c.style.width).toBe('300px');
    const log = contexts.get(c)!.log;
    expect(log.calls.findIndex((x) => x.op === 'setTransform')).toBeLessThan(log.calls.findIndex((x) => x.op === 'clearRect'));
  });

  test('focus goes to the title on open', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    expect(document.activeElement).toBe(root().querySelector('.cs-name'));
  });

  test('redraws only on request: no animation loop after the first draw', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    flush();
    const n = render.mock.calls.length;
    flush();
    expect(rafQueue.filter(Boolean)).toHaveLength(0);
    expect(render.mock.calls.length).toBe(n);
  });

  test('a window resize redraws both panes once on the next frame', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    flush();
    render.mockClear();
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new Event('resize'));
    expect(render).not.toHaveBeenCalled();
    flush();
    expect(render).toHaveBeenCalledTimes(2);
  });
});

describe('createCompareScreen: zoom (D8)', () => {
  test('starts at a.zoom; one button cycles 1 → 4 → 16 → 1 and redraws both panes at the same zoom', () => {
    screen.open(equipmentPair('saturn', T_DARK, S70, S203X, {}));
    flush();
    expect(zoomBtn().textContent).toBe('가까이 보기');
    render.mockClear();
    click(zoomBtn());
    flush();
    expect(render).toHaveBeenCalledTimes(2);
    expect(inputs().map((i) => i.zoom)).toEqual([4, 4]);
    click(zoomBtn());
    flush();
    expect(inputs().slice(2).map((i) => i.zoom)).toEqual([16, 16]);
    click(zoomBtn());
    flush();
    expect(inputs().slice(4).map((i) => i.zoom)).toEqual([1, 1]);
  });

  test('a pair saved at zoom 16 opens at 16', () => {
    const p = equipmentPair('saturn', T_DARK);
    p.a.zoom = 16;
    p.b.zoom = 16;
    screen.open(p);
    flush();
    expect(inputs().map((i) => i.zoom)).toEqual([16, 16]);
  });

  test('in flip mode the zoom redraws both panes too (the hidden one is drawn, still hidden)', () => {
    measure = FLIP_MEASURE;
    screen.open(equipmentPair('saturn', T_DARK));
    flush();
    render.mockClear();
    click(zoomBtn());
    flush();
    expect(render).toHaveBeenCalledTimes(2);
    expect(inputs().map((i) => i.equipment)).toEqual([S70, S203X]);
    expect(inputs().map((i) => i.zoom)).toEqual([4, 4]);
    expect(panes()[1].hidden).toBe(true);
  });
});

describe('createCompareScreen: flip', () => {
  beforeEach(() => {
    measure = FLIP_MEASURE;
  });

  test('both panes are drawn (the hidden one at the same size); tabs "처음" and "바꾼 뒤" control the panels', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    flush();
    expect(render).toHaveBeenCalledTimes(2);
    expect(inputs().map((i) => i.equipment)).toEqual([S70, S203X]);
    expect(render.mock.calls[1][0]).toBe(contexts.get(canvases()[1])!.ctx);
    expect(render.mock.calls[1][1]).toEqual(render.mock.calls[0][1]);
    expect(canvases()[1].width).toBe(canvases()[0].width);
    expect(tablist().hidden).toBe(false);
    expect(tabs().map((t) => t.textContent)).toEqual(['처음', '바꾼 뒤']);
    expect(tabs().map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false']);
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1]);
    tabs().forEach((t, i) => {
      expect(t.getAttribute('aria-controls')).toBe(panes()[i].id);
      expect(panes()[i].getAttribute('role')).toBe('tabpanel');
      expect(panes()[i].getAttribute('aria-labelledby')).toBe(t.id);
    });
    expect(panes()[0].hidden).toBe(false);
    expect(panes()[1].hidden).toBe(true);
    for (const t of tabs()) expect(t.className).toContain('ctl-btn');
  });

  test('clicking the second tab shows that pane without redrawing (it was already drawn)', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    flush();
    render.mockClear();
    click(tabs()[1]);
    expect(panes()[0].hidden).toBe(true);
    expect(panes()[1].hidden).toBe(false);
    expect(tabs().map((t) => t.getAttribute('aria-selected'))).toEqual(['false', 'true']);
    expect(tabs().map((t) => t.tabIndex)).toEqual([-1, 0]);
    flush();
    expect(render).not.toHaveBeenCalled();
  });

  test('the hidden side\'s "하늘이 밝아서 안 보여." is in the list while "처음" is selected', () => {
    resultByAperture.set(203, { notes: [{ text: '하늘이 밝아서 안 보여.', basis: 'assumed', role: 'visibility' }], drew: false });
    screen.open(equipmentPair('saturn', T_DARK));
    expect(tabs()[0].getAttribute('aria-selected')).toBe('true');
    expect(panes()[1].hidden).toBe(true);
    expect(lines().map((l) => l.textContent)).toContain(`${equipmentLabel(S203X)}: 하늘이 밝아서 안 보여. 가정`);
  });

  test('Left and Right arrows on a focused tab switch and move the focus; arrows elsewhere do nothing', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    tabs()[0].focus();
    const right = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    tabs()[0].dispatchEvent(right);
    expect(right.defaultPrevented).toBe(true);
    expect(panes()[1].hidden).toBe(false);
    expect(document.activeElement).toBe(tabs()[1]);
    tabs()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    expect(panes()[0].hidden).toBe(false);
    expect(document.activeElement).toBe(tabs()[0]);
    // 다른 곳의 화살표
    const other = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    zoomBtn().dispatchEvent(other);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    expect(other.defaultPrevented).toBe(false);
    expect(panes()[0].hidden).toBe(false);
  });

  test('a horizontal swipe over 40px on the pane switches; a mostly vertical or short one does not', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    const area = root().querySelector('.cs-panes')!;
    flush();
    swipe(area, -30, 0);
    expect(panes()[0].hidden).toBe(false);
    swipe(area, -60, 80);
    expect(panes()[0].hidden).toBe(false);
    swipe(area, -60, 10);
    expect(panes()[1].hidden).toBe(false);
    flush();
    swipe(area, 60, -5);
    expect(panes()[0].hidden).toBe(false);
    flush();
    // 두 칸은 열 때 모두 그렸고, 넘기기는 다시 그리지 않는다
    expect(inputs().map((i) => i.equipment)).toEqual([S70, S203X]);
  });

  test('a swipe does nothing in side mode', () => {
    measure = SIDE_MEASURE;
    screen.open(equipmentPair('saturn', T_DARK));
    swipe(root().querySelector('.cs-panes')!, -80, 0);
    expect(visiblePanes()).toHaveLength(2);
  });

  test('the approximate label stays under the visible pane', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    const shown = visiblePanes();
    expect(shown).toHaveLength(1);
    expect(shown[0].querySelector('.cs-approx')!.textContent).toBe(APPROX_LABEL);
  });
});

describe('createCompareScreen: computed sentences', () => {
  test('Saturn, 70mm·20mm vs 203mm·X-Cel: the difference lines show with their basis words, at most six lines', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    flush();
    const pair = equipmentPair('saturn', T_DARK);
    const expected = differenceModule.describeDifference({ subject: { type: 'target', id: 'saturn' }, varies: 'equipment', aim: null, a: pair.a, b: pair.b }, sky);
    expect(expected.lines.length).toBeGreaterThan(0);
    const list = root().querySelector('.cs-lines')!;
    expect(list.getAttribute('role')).toBe('list');
    expect(lines().length).toBeLessThanOrEqual(6);
    const BASIS = { calculated: '계산', cited: '출처 있음', derived: '근사', assumed: '가정' } as const;
    expected.lines.forEach((l, i) => {
      expect(lines()[i].textContent).toBe(`${l.text} ${BASIS[l.basis]}`);
      expect(lines()[i].querySelector('.os-row-basis')!.textContent).toBe(BASIS[l.basis]);
    });
  });

  test('the difference follows the screen zoom (describeDifference gets the current zoom on both sides)', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    click(zoomBtn());
    flush();
    const last = vi.mocked(differenceModule.describeDifference).mock.calls.at(-1)![0];
    expect(last.a.zoom).toBe(4);
    expect(last.b.zoom).toBe(4);
    expect(last).toMatchObject({ subject: { type: 'target', id: 'saturn' }, varies: 'equipment', aim: null });
  });

  test('each side with a tier sentence adds "{장비 이름}: {문장}" with its basis', () => {
    resultByAperture.set(70, { notes: [{ text: '작은 원판이 보여.', basis: 'derived', role: 'tier' }, { text: '크기 안내', role: 'size' }], drew: true });
    resultByAperture.set(203, { notes: [{ text: '고리가 뚜렷해.', basis: 'assumed', role: 'tier' }], drew: true });
    screen.open(equipmentPair('saturn', T_DARK));
    flush();
    const texts = lines().map((l) => l.textContent);
    expect(texts).toContain(`${equipmentLabel(S70)}: 작은 원판이 보여. 근사`);
    expect(texts).toContain(`${equipmentLabel(S203X)}: 고리가 뚜렷해. 가정`);
    expect(texts.length).toBeLessThanOrEqual(6);
  });

  test('composeLines keeps at most six lines and drops the tier lines first', () => {
    const d = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `d${i}`, basis: 'calculated' as const }));
    const t = [{ text: 't0' }, { text: 't1' }];
    expect(composeLines(d(2), t, null).map((l) => l.text)).toEqual(['d0', 'd1', 't0', 't1']);
    expect(composeLines(d(5), t, null).map((l) => l.text)).toEqual(['d0', 'd1', 'd2', 'd3', 'd4', 't0']);
    expect(composeLines(d(6), t, null).map((l) => l.text)).toEqual(['d0', 'd1', 'd2', 'd3', 'd4', 'd5']);
    expect(composeLines(d(8), t, null)).toHaveLength(6);
    expect(composeLines([], t, '메모').map((l) => l.text)).toEqual(['t0', 't1', '메모']);
    expect(composeLines(d(5), t, '메모').map((l) => l.text)).toEqual(['d0', 'd1', 'd2', 'd3', 'd4', '메모']);
  });

  test('without sky data there are no difference lines and nothing throws', () => {
    screen.destroy();
    overlays.destroy();
    container.remove();
    container = document.createElement('div');
    document.body.append(container);
    overlays = createOverlays({ container, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
    screen = createCompareScreen({
      container, overlays, skyStars: STARS, onSave, onClosed,
      canvasSize: () => ({ width: 300, height: 300 }), createContext: () => createFakeContext().ctx,
      requestFrame: (cb) => rafQueue.push(cb), cancelFrame: () => {}, drawers: fakeDrawers(), measure: () => SIDE_MEASURE,
    });
    expect(() => screen.open(equipmentPair('saturn', T_DARK))).not.toThrow();
    expect(container.querySelectorAll('.cs-lines > li')).toHaveLength(0);
  });
});

describe('createCompareScreen: too close to the Sun (Review Focus 3)', () => {
  test('Mercury at Seoul 2026-12-20T03:00Z: neither pane draws, SUN_WARNING once, no lines, save disabled', () => {
    screen.open(equipmentPair('mercury', T_MERCURY));
    flush();
    expect(drawerCalls).toHaveLength(0);
    expect(render).toHaveBeenCalledTimes(2); // 빈 원은 그린다
    for (const c of canvases()) {
      const draws = contexts.get(c)!.log.draws();
      expect(draws.length).toBeGreaterThan(0);
      expect(draws.every((d) => d.op === 'stroke' || d.op === 'clearRect')).toBe(true);
    }
    expect(count(root().textContent ?? '', SUN_WARNING)).toBe(1);
    expect(lines()).toHaveLength(0);
    expect(saveBtn()!.getAttribute('aria-disabled')).toBe('true');
    click(saveBtn()!);
    expect(onSave).not.toHaveBeenCalled();
    for (let i = 0; i < 2; i++) expect(paneNote(i).textContent).toBe('');
  });

  test('records mode: if only one side is too close to the Sun, neither pane draws', () => {
    const pair: EyepiecePair = {
      mode: 'records', target: targetById('mercury')!, saveable: false,
      a: state({ targetId: 'mercury', instantIso: T_MERCURY }),
      b: state({ targetId: 'mercury', instantIso: '2026-12-20T12:00:00.000Z' }),
    };
    screen.open(pair);
    flush();
    expect(drawerCalls).toHaveLength(0);
    expect(count(root().textContent ?? '', SUN_WARNING)).toBe(1);
  });
});

describe('createCompareScreen: one side not visible', () => {
  test('below the horizon (equipment mode): both panes say "땅 아래에 있어서 안 보여." and save is disabled', () => {
    screen.open(equipmentPair('saturn', T_NOON));
    flush();
    expect(drawerCalls).toHaveLength(0);
    expect(paneNote(0).textContent).toBe('땅 아래에 있어서 안 보여.');
    expect(paneNote(1).textContent).toBe('땅 아래에 있어서 안 보여.');
    expect(saveBtn()!.getAttribute('aria-disabled')).toBe('true');
    click(saveBtn()!);
    expect(onSave).not.toHaveBeenCalled();
  });

  test('records mode with only one side below: only that pane says so and saving stays possible', () => {
    const pair: EyepiecePair = { mode: 'records', target: targetById('saturn')!, saveable: true, a: state(), b: state({ instantIso: T_NOON }) };
    screen.open(pair);
    flush();
    expect(paneNote(0).textContent).toBe('');
    expect(paneNote(1).textContent).toBe('땅 아래에 있어서 안 보여.');
    expect(drawerCalls).toHaveLength(1);
    expect(saveBtn()!.getAttribute('aria-disabled')).toBeNull();
  });

  test('"하늘이 밝아서 안 보여." with one instrument only: that pane shows it, the list names it, and saving works', () => {
    resultByAperture.set(70, { notes: [{ text: '하늘이 밝아서 안 보여.', basis: 'assumed', role: 'visibility' }], drew: false });
    screen.open(equipmentPair('saturn', T_DARK));
    flush();
    expect(paneNote(0).textContent).toBe('하늘이 밝아서 안 보여.');
    expect(paneNote(1).textContent).toBe('');
    expect(lines().map((l) => l.textContent)).toContain(`${equipmentLabel(S70)}: 하늘이 밝아서 안 보여. 가정`);
    expect(saveBtn()!.getAttribute('aria-disabled')).toBeNull();
    click(saveBtn()!);
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});

describe('createCompareScreen: saving', () => {
  test('"도감에 기록" calls onSave(pair, zoom) once; success announces and turns the button into "기록했어"', () => {
    const pair = equipmentPair('saturn', T_DARK);
    screen.open(pair);
    click(zoomBtn());
    flush();
    const btn = saveBtn()!;
    expect(btn.textContent).toBe('도감에 기록');
    expect(btn.className).toContain('ctl-btn');
    click(btn);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0]).toBe(pair);
    expect(onSave.mock.calls[0][1]).toBe(4);
    expect(statusText()).toBe('비교를 도감에 기록했어!');
    expect(btn.textContent).toBe('기록했어');
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    click(btn);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  test('changing the zoom after saving re-enables the button and clears the message', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    click(saveBtn()!);
    click(zoomBtn());
    expect(saveBtn()!.textContent).toBe('도감에 기록');
    // 새 확대로 다시 그리기 전에는 꺼져 있다(고칠 차례 B: 저장하는 것은 보인 것)
    expect(saveBtn()!.getAttribute('aria-disabled')).toBe('true');
    expect(statusText()).toBe('');
    flush();
    expect(saveBtn()!.getAttribute('aria-disabled')).toBeNull();
    click(saveBtn()!);
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onSave.mock.calls[1][1]).toBe(4);
  });

  test('reopening resets the saved state', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    click(saveBtn()!);
    screen.close();
    screen.open(equipmentPair('saturn', T_DARK));
    expect(saveBtn()!.textContent).toBe('도감에 기록');
    expect(statusText()).toBe('');
  });

  test.each([
    ['full', '도감이 가득 찼어. 내보낸 뒤 오래된 기록을 지워 줘.'],
    ['storage', '저장하지 못했어. 브라우저의 저장 공간을 확인해 줘.'],
    ['newer', '더 새로운 앱의 도감이라 여기서는 기록할 수 없어.'],
    ['invalid', '이 비교는 기록할 수 없어.'],
  ] as const)('failure "%s" is announced and the button stays usable', (reason, text) => {
    saveResult = { ok: false, reason };
    screen.open(equipmentPair('saturn', T_DARK));
    click(saveBtn()!);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(statusText()).toBe(text);
    expect(COMPARE_SAVE_FAIL[reason]).toBe(text);
    expect(saveBtn()!.textContent).toBe('도감에 기록');
    expect(saveBtn()!.getAttribute('aria-disabled')).toBeNull();
  });

  test('saveable: false has no button and shows the note as a plain line', () => {
    screen.open(equipmentPair('saturn', T_DARK, S70, S203X, { saveable: false, note: '이 두 기록은 장소가 달라.' }));
    expect(saveBtn()).toBeNull();
    expect(byText('도감에 기록')).toBeUndefined();
    expect(root().querySelector('.cs-note')!.textContent).toBe('이 두 기록은 장소가 달라.');
    expect(root().querySelector<HTMLElement>('.cs-note')!.hidden).toBe(false);
  });
});

describe('createCompareScreen: records mode', () => {
  const pair = (): EyepiecePair => ({
    mode: 'records', target: targetById('saturn')!, saveable: false, note: '두 기록을 나란히 봐.',
    a: state(),
    b: state({ place: saved(SYDNEY), instantIso: T_SYDNEY, equipment: S203X }),
  });

  test('each pane is drawn with its own place, instant and equipment; describeDifference is not called', () => {
    screen.open(pair());
    flush();
    expect(render).toHaveBeenCalledTimes(2);
    const [a, b] = inputs();
    expect(a.place).toBe(SEOUL);
    expect(a.when.toISOString()).toBe(T_DARK);
    expect(a.equipment).toEqual(S70);
    expect(b.place).toBe(SYDNEY);
    expect(b.when.toISOString()).toBe(T_SYDNEY);
    expect(b.equipment).toEqual(S203X);
    expect(differenceModule.describeDifference).not.toHaveBeenCalled();
  });

  test('captions give the place, the local date-time in the record\'s own time zone and the equipment', () => {
    screen.open(pair());
    expect(panes()[0].querySelector('.cs-caption')!.textContent).toBe(`서울 · 2026-11-20 21:00 · ${equipmentLabel(S70)}`);
    expect(panes()[1].querySelector('.cs-caption')!.textContent).toBe(`${SYDNEY.nameKo} · 2026-11-20 21:00 · ${equipmentLabel(S203X)}`);
  });

  test('the list has only the tier lines and the note', () => {
    resultByAperture.set(203, { notes: [{ text: '고리가 뚜렷해.', basis: 'assumed', role: 'tier' }], drew: true });
    screen.open(pair());
    flush();
    expect(lines().map((l) => l.textContent)).toEqual([`${equipmentLabel(S203X)}: 고리가 뚜렷해. 가정`, '두 기록을 나란히 봐.']);
  });

  test('strings from a record are text, never markup', () => {
    const p = pair();
    p.a.place.nameKo = '<img src=x onerror=alert(1)>';
    p.note = '<b>메모</b>';
    screen.open(p);
    expect(root().querySelectorAll('img, b')).toHaveLength(0);
    expect(panes()[0].querySelector('.cs-caption')!.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(root().textContent).toContain('<b>메모</b>');
  });
});

describe('createCompareScreen: closing', () => {
  test('닫기 closes with "user" and the current zoom; the coordinator knows it is closed', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    click(zoomBtn());
    click(byText('닫기')!);
    expect(screen.isOpen()).toBe(false);
    expect(root().hidden).toBe(true);
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(onClosed).toHaveBeenCalledWith('user', 4);
    expect(overlays.isOpen('compare-screen')).toBe(false);
  });

  test('onClosed runs after the coordinator was told (it can open another screen)', () => {
    onClosed.mockImplementation(() => {
      expect(overlays.isOpen('compare-screen')).toBe(false);
    });
    screen.open(equipmentPair('saturn', T_DARK));
    click(byText('닫기')!);
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  test('Escape closes with "user"', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(onClosed).toHaveBeenCalledWith('user', 1);
  });

  test('another screen replacing it closes with "replaced"; close("parent") with "parent"', () => {
    const other = overlays.register('other', 'screen', () => {});
    screen.open(equipmentPair('saturn', T_DARK));
    other.opened();
    expect(onClosed).toHaveBeenCalledWith('replaced', 1);
    other.closed();
    screen.open(equipmentPair('saturn', T_DARK));
    screen.close('parent');
    expect(onClosed).toHaveBeenLastCalledWith('parent', 1);
  });

  test('a pending frame is cancelled on close and nothing draws while closed', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    click(zoomBtn());
    screen.close();
    render.mockClear();
    flush();
    window.dispatchEvent(new Event('resize'));
    flush();
    expect(render).not.toHaveBeenCalled();
  });

  test('every target in the data can be opened without throwing', () => {
    for (const t of TARGETS) {
      if (t.id === 'sun') continue;
      screen.open(equipmentPair(t.id, T_DARK));
      flush();
      screen.close();
    }
    expect(onClosed).toHaveBeenCalled();
  });
});

describe('createCompareScreen: pictures drawn larger than true (fix round 1)', () => {
  const LINE_B = '그림은 보이도록 크게 그린 거라서, 크기는 위의 숫자로 견줘 봐.';
  function openReal(pair: EyepiecePair, zoomClicks = 0) {
    screen.destroy();
    overlays.destroy();
    container.remove();
    container = document.createElement('div');
    document.body.append(container);
    overlays = createOverlays({ container, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
    screen = createCompareScreen({
      container, overlays, sky, skyStars: sky.stars, onSave, onClosed,
      canvasSize: () => ({ width: 300, height: 300 }), createContext: () => createFakeContext().ctx,
      requestFrame: (cb) => rafQueue.push(cb), cancelFrame: () => {}, measure: () => SIDE_MEASURE,
    });
    screen.open(pair);
    for (let i = 0; i < zoomClicks; i++) {
      click(container.querySelector('.cs-zoom-btn')!);
      flush();
    }
    return [...container.querySelectorAll<HTMLElement>('.cs-lines > li')].map((l) => l.textContent);
  }

  test('Saturn 70mm·20mm vs 203mm·X-Cel at zoom 1: both enlarged notes per side and the new line right after the size sentence', () => {
    const texts = openReal(equipmentPair('saturn', T_DARK));
    expect(texts[0]).toMatch(/^토성의 원판은 /);
    expect(texts[1]).toBe(`${LINE_B} 가정`);
    expect(texts).toContain(`${equipmentLabel(S70)}: 실제 크기보다 크게 그렸어. 가정`);
    expect(texts).toContain(`${equipmentLabel(S203X)}: 실제 크기보다 크게 그렸어. 가정`);
    expect(texts.length).toBeLessThanOrEqual(6);
  });

  test('Saturn at zoom 16: not enlarged, no new line', () => {
    const texts = openReal(equipmentPair('saturn', T_DARK), 2);
    expect(texts.some((t) => t!.startsWith(LINE_B))).toBe(false);
    expect(texts.some((t) => t!.includes('실제 크기보다 크게 그렸어.'))).toBe(false);
  });

  test('Neptune at zoom 16, 70mm·20mm vs 130mm·X-Cel: the 130mm picture is still drawn larger than true, so the line is there', () => {
    expect(observability(targetById('neptune')!, SEOUL, new Date(T_DARK)).state).not.toBe('below');
    const S130X: Equipment = { kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'xcel-lx-9mm' };
    const texts = openReal(equipmentPair('neptune', T_DARK, S70, S130X), 2);
    expect(texts[1]).toBe(`${LINE_B} 가정`);
    expect(texts).toContain(`${equipmentLabel(S130X)}: 이 장비로는 작은 원판으로 보이지만, 이 화면에서는 점으로 그렸어. 가정`);
  });

  test('Neptune at zoom 16, 70mm·20mm vs 203mm·X-Cel: neither drawer says "drawn larger", so no line (the rule follows the drawers\' notes)', () => {
    const texts = openReal(equipmentPair('neptune', T_DARK), 2);
    expect(texts.some((t) => t!.startsWith(LINE_B))).toBe(false);
  });

  test('the Moon (never enlarged) and the Pleiades (no enlarged note) have no new line', () => {
    expect(openReal(equipmentPair('moon', T_DARK)).some((t) => t!.startsWith(LINE_B))).toBe(false);
    const bino: Equipment = { kind: 'binocular', binocularId: 'cometron-7x50' };
    expect(openReal(equipmentPair('pleiades', T_DARK, bino, S203X)).some((t) => t!.startsWith(LINE_B))).toBe(false);
  });

  test('composeLines drops enlarged notes first, then tier notes, never the difference lines', () => {
    const d = (n: number) => Array.from({ length: n }, (_, i) => ({ text: `d${i}`, basis: 'calculated' as const }));
    const t = [{ text: 't0' }, { text: 't1' }];
    const e = [{ text: 'e0' }, { text: 'e1' }];
    expect(composeLines(d(2), t, null, e).map((l) => l.text)).toEqual(['d0', 'd1', 't0', 't1', 'e0', 'e1']);
    expect(composeLines(d(3), t, null, e).map((l) => l.text)).toEqual(['d0', 'd1', 'd2', 't0', 't1', 'e0']);
    expect(composeLines(d(5), t, null, e).map((l) => l.text)).toEqual(['d0', 'd1', 'd2', 'd3', 'd4', 't0']);
  });
});

describe('createCompareScreen: canvas label particle', () => {
  test('"…20mm로", "…9mm로", "쌍안경 7x50으로", "맨눈으로"', () => {
    const bino: Equipment = { kind: 'binocular', binocularId: 'cometron-7x50' };
    screen.open(equipmentPair('saturn', T_DARK, S70, S203X));
    expect(canvases()[0].getAttribute('aria-label')).toBe('토성, 70mm 굴절 망원경 · 20mm로 본 모습(근사)');
    expect(canvases()[1].getAttribute('aria-label')).toBe('토성, 203mm 반사 망원경 · X-Cel LX 9mm로 본 모습(근사)');
    screen.close();
    screen.open(equipmentPair('saturn', T_DARK, bino, { kind: 'eye' }));
    expect(canvases()[0].getAttribute('aria-label')).toBe('토성, 쌍안경 7x50으로 본 모습(근사)');
    expect(canvases()[1].getAttribute('aria-label')).toBe('토성, 맨눈으로 본 모습(근사)');
  });

  test.each([
    ['서울', '로'], ['달', '로'], ['맨눈', '으로'], ['20mm', '로'], ['7x50', '으로'], ['7x51', '로'], ['13', '으로'], ['16', '으로'], ['100', '으로'], ['LX', '로'], ['NGC', '로'], ['M', '으로'], ['L', '로'],
  ])('directionalParticle(%s) = %s', (w, p) => {
    expect(directionalParticle(w)).toBe(p);
  });
});

describe('createCompareScreen: the text rows fit beside the panes (task 17 fix round 1)', () => {
  // DOM 배치가 없는 jsdom 에서 높이를 꾸며 넣는다: 줄마다 정해진 높이, 관측창은 --cs-side.
  const AVAIL_H = 572;
  const AVAIL_W = 1264;
  const hiddenChain = (el: Element | null): boolean => {
    for (let e = el; e; e = e.parentElement) if ((e as HTMLElement).hidden) return true;
    return false;
  };
  const sideOf = (el: Element) => parseInt((el.closest('.compare-screen') as HTMLElement).style.getPropertyValue('--cs-side') || '240', 10);
  function fakeHeight(el: HTMLElement): number {
    if (hiddenChain(el)) return 0;
    const c = el.classList;
    if (c.contains('cs-head')) return 44;
    if (c.contains('cs-warn')) return 40;
    if (c.contains('cs-buttons')) return 44;
    if (c.contains('cs-lines')) {
      const n = el.querySelectorAll('li').length;
      return n === 0 ? 0 : n * 22 + (n - 1) * 4;
    }
    if (c.contains('cs-canvas-wrap')) return sideOf(el);
    if (c.contains('cs-pane')) {
      const note = el.querySelector<HTMLElement>('.cs-pane-note')!;
      return 18 + 4 + sideOf(el) + (note.hidden ? 0 : 4 + 20) + 4 + 18;
    }
    if (c.contains('cs-panes')) return Math.max(0, ...[...el.querySelectorAll<HTMLElement>('.cs-pane')].map(fakeHeight));
    return 0;
  }
  const saved: Record<string, PropertyDescriptor | undefined> = {};
  beforeEach(() => {
    for (const k of ['offsetHeight', 'clientHeight', 'clientWidth']) saved[k] = Object.getOwnPropertyDescriptor(HTMLElement.prototype, k);
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get(this: HTMLElement) { return fakeHeight(this); } });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get(this: HTMLElement) { return this.classList.contains('cs-body') ? AVAIL_H : 0; } });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get(this: HTMLElement) { return this.classList.contains('cs-body') ? AVAIL_W : 0; } });
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true });
    // 배치를 DOM 에서 재는 화면(measure·canvasSize 를 넘기지 않는다)
    screen.destroy();
    overlays.destroy();
    container.remove();
    container = document.createElement('div');
    document.body.append(container);
    overlays = createOverlays({ container, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
    screen = createCompareScreen({
      container, overlays, sky, skyStars: STARS, onSave, onClosed,
      createContext: (canvas) => {
        let c = contexts.get(canvas);
        if (!c) contexts.set(canvas, (c = createFakeContext()));
        return c.ctx;
      },
      requestFrame: (cb) => rafQueue.push(cb), cancelFrame: () => {}, render: (...a) => render(...a), drawers: fakeDrawers(),
    });
  });
  afterEach(() => {
    for (const [k, d] of Object.entries(saved)) {
      if (d) Object.defineProperty(HTMLElement.prototype, k, d);
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
    }
  });
  const contentHeight = () => {
    const body = root().querySelector<HTMLElement>('.cs-body')!;
    const rows = [...body.children].filter((el) => !hiddenChain(el)) as HTMLElement[];
    return rows.reduce((s, el) => s + fakeHeight(el), 0) + 6 * (rows.length - 1);
  };
  const lineCount = () => root().querySelectorAll('.cs-lines > li').length;
  const side = () => sideOf(root());

  test('records with a note (3 lines): everything fits in side mode', () => {
    resultByAperture.set(70, { notes: [{ text: '단계 70', basis: 'derived', role: 'tier' }], drew: true });
    resultByAperture.set(203, { notes: [{ text: '단계 203', basis: 'derived', role: 'tier' }], drew: true });
    screen.open({ ...equipmentPair('saturn', T_DARK), mode: 'records', saveable: false, note: '두 기록은 장비만 달라.' });
    flush();
    expect(root().classList.contains('cs-side')).toBe(true);
    expect(lineCount()).toBe(3);
    expect(side()).toBeGreaterThanOrEqual(200);
    expect(contentHeight()).toBeLessThanOrEqual(AVAIL_H);
  });

  test('an equipment comparison with six lines including the note: everything fits in side mode', () => {
    for (const ap of [70, 203]) {
      resultByAperture.set(ap, { notes: [{ text: `단계 ${ap}`, basis: 'derived', role: 'tier' }, { text: DOT_FOR_DISK_NOTE, basis: 'assumed', role: 'enlarged' }], drew: true });
    }
    screen.open({ ...equipmentPair('saturn', T_DARK), saveable: false, note: '기록한 비교를 다시 보고 있어.' });
    flush();
    expect(lineCount()).toBe(6);
    expect(root().classList.contains('cs-side')).toBe(true);
    expect(side()).toBeGreaterThanOrEqual(200);
    expect(contentHeight()).toBeLessThanOrEqual(AVAIL_H);
  });
});

/** 다른 의존성으로 화면을 새로 만든다(조율자도 새로). */
function rebuild(over: Partial<Parameters<typeof createCompareScreen>[0]>): void {
  screen.destroy();
  overlays.destroy();
  container.remove();
  container = document.createElement('div');
  document.body.append(container);
  overlays = createOverlays({ container, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
  screen = createCompareScreen({
    container, overlays, sky, skyStars: STARS,
    onSave: (p, z) => onSave(p, z), onClosed: (r, z) => onClosed(r, z),
    canvasSize: () => ({ width: 300, height: 300 }),
    createContext: () => createFakeContext().ctx,
    requestFrame: (cb) => rafQueue.push(cb), cancelFrame: (id) => void (rafQueue[id - 1] = null),
    drawers: fakeDrawers(), measure: () => measure,
    ...over,
  });
}

describe('createCompareScreen: saving only what was drawn (고칠 차례 B)', () => {
  test('zoom then an immediate save click: no onSave; after the frame the button is on and saves the drawn zoom', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    expect(saveBtn()!.getAttribute('aria-disabled')).toBeNull();
    click(zoomBtn());
    expect(saveBtn()!.getAttribute('aria-disabled')).toBe('true');
    click(saveBtn()!);
    expect(onSave).not.toHaveBeenCalled();
    flush();
    const drawn = render.mock.calls.at(-1)![2].zoom;
    expect(drawn).toBe(4);
    expect(saveBtn()!.getAttribute('aria-disabled')).toBeNull();
    click(saveBtn()!);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][1]).toBe(drawn);
  });

  test('a redraw pending for another reason (resize) also turns saving off until it is drawn', () => {
    screen.open(equipmentPair('saturn', T_DARK));
    window.dispatchEvent(new Event('resize'));
    expect(saveBtn()!.getAttribute('aria-disabled')).toBe('true');
    click(saveBtn()!);
    expect(onSave).not.toHaveBeenCalled();
    flush();
    expect(saveBtn()!.getAttribute('aria-disabled')).toBeNull();
  });

  test('a pane with no 2D context: saving stays off', () => {
    let n = 0;
    rebuild({ createContext: () => (n++ === 0 ? createFakeContext().ctx : null) }); // 둘째 칸은 그릴 수 없다
    screen.open(equipmentPair('saturn', T_DARK));
    flush();
    expect(saveBtn()!.getAttribute('aria-disabled')).toBe('true');
    click(saveBtn()!);
    expect(onSave).not.toHaveBeenCalled();
  });

  test('a drawer that throws: saving stays off for that render', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      rebuild({ drawers: { ...fakeDrawers(), planet: () => { throw new Error('boom'); } } });
      screen.open(equipmentPair('saturn', T_DARK));
      expect(saveBtn()!.getAttribute('aria-disabled')).toBe('true');
      click(saveBtn()!);
      expect(onSave).not.toHaveBeenCalled();
    } finally {
      err.mockRestore();
    }
  });
});

describe('createCompareScreen: a deleted record can be saved again (고칠 차례 B)', () => {
  function withJournal() {
    const ids = new Set<string>();
    const listeners = new Set<() => void>();
    const journal = {
      all: () => [...ids].map((id) => ({ id }) as unknown as import('../journal/record').JournalRecord),
      subscribe(l: () => void) {
        listeners.add(l);
        return () => void listeners.delete(l);
      },
      remove(id: string) {
        ids.delete(id);
        for (const l of [...listeners]) l();
      },
    };
    let seq = 0;
    const save = vi.fn((): CompareSaveResult & { id?: string } => {
      const id = `rec${++seq}`;
      ids.add(id);
      return { ok: true, id };
    });
    rebuild({ journal, onSave: () => save() });
    return { journal, ids, listeners, save };
  }

  test('save → delete that record while the screen is open → the button is on again and saves a new record', () => {
    const j = withJournal();
    screen.open(equipmentPair('saturn', T_DARK));
    click(saveBtn()!);
    expect(j.save).toHaveBeenCalledTimes(1);
    expect(saveBtn()!.textContent).toBe('기록했어');
    expect(saveBtn()!.getAttribute('aria-disabled')).toBe('true');
    j.journal.remove('rec1');
    expect(saveBtn()!.textContent).toBe('도감에 기록');
    expect(saveBtn()!.getAttribute('aria-disabled')).toBeNull();
    expect(statusText()).toBe('');
    click(saveBtn()!);
    expect(j.save).toHaveBeenCalledTimes(2);
    expect(j.ids.size).toBe(1);
  });

  test('another record removed: still "기록했어"; closing unsubscribes', () => {
    const j = withJournal();
    screen.open(equipmentPair('saturn', T_DARK));
    click(saveBtn()!);
    j.ids.add('other');
    j.journal.remove('other');
    expect(saveBtn()!.textContent).toBe('기록했어');
    expect(j.listeners.size).toBe(1);
    screen.close();
    expect(j.listeners.size).toBe(0);
  });
});
