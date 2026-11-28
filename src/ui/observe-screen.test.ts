// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Observability, ObservabilityInfo } from '../astro/observability';
import type { Suggestion } from '../astro/suggest';
import type { Star } from '../data/load';
import { bodyState } from '../astro/bodies';
import type { BodyId } from '../astro/types';
import { PLACES } from '../data/places';
import { createFakeContext } from '../observe/fake-context';
import { DRAWERS, type DrawInput, type DrawResult, type Note, type NoteRole, type ObserveFrame } from '../observe/frame';
import { allEquipment, NAKED_EYE, type Equipment } from '../optics/equipment';
import { opticsOf } from '../optics/optics';
import { createConditionStore, type ConditionStore } from '../state/conditions';
import { localToInstant } from '../time/zoned';
import { SUN_WARNING } from '../targets/descriptions.ko';
import { TARGETS, type TargetKind } from '../targets/targets';
import { createOverlays, type Overlays } from './overlays';
import { APPROX_LABEL, createObserveScreen, REAL_DATA_NOTE, withScreenNote, type ObserveScreen } from './observe-screen';
import { STATE_TEXT } from './target-sheet';
import type { SaveResult } from '../journal/journal-store';

/** 판정과 제안을 시험이 정할 수 있게 감싼다. 정하지 않으면 진짜 계산으로 넘긴다. */
const mocks = vi.hoisted(() => ({
  obs: null as null | ((id: string) => ObservabilityInfo),
  suggest: null as null | ((id: string) => Suggestion | null),
  clear: null as null | ((id: string) => Date | null),
  suggestCalls: 0,
  clearCalls: [] as number[],
  tables: 0,
}));
vi.mock('../astro/observability', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../astro/observability')>();
  return {
    ...actual,
    observability: (t: { id: string }, ...rest: [never, never]) => (mocks.obs ? mocks.obs(t.id) : actual.observability(t as never, ...rest)),
  };
});
vi.mock('../astro/suggest', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../astro/suggest')>();
  return {
    ...actual,
    createSkyTable: (...a: unknown[]) => {
      mocks.tables++;
      return (actual.createSkyTable as (...x: unknown[]) => unknown)(...a);
    },
    suggest: (t: { id: string }, ...rest: unknown[]) => {
      mocks.suggestCalls++;
      return mocks.suggest ? mocks.suggest(t.id) : (actual.suggest as (...a: unknown[]) => Suggestion | null)(t, ...rest);
    },
    suggestClearOfSun: (t: { id: string }, _p: unknown, _f: unknown, fieldDeg: number, ...rest: unknown[]) => {
      mocks.clearCalls.push(fieldDeg);
      return mocks.clear ? mocks.clear(t.id) : (actual.suggestClearOfSun as (...a: unknown[]) => Date | null)(t, _p, _f, fieldDeg, ...rest);
    },
  };
});

/** 크기 자료가 없는 가짜 대상: 각지름(천체)도, 크기도, 이중성 간격도 없다. 실제 대상 목록에는 그런 대상이 없어서 만들어 넣는다. */
const NO_SIZE_ID = vi.hoisted(() => 'no-size-fixture');
vi.mock('../targets/targets', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../targets/targets')>();
  const fixture = {
    id: NO_SIZE_ID, nameKo: '크기 없는 가짜', kind: 'galaxy', position: { raHours: 5, decDeg: 20 },
    mag: 9, magBand: 'V', sizeArcmin: null, firstFour: false, source: 'test', sourceUrl: '', licence: '', checked: '',
  } as import('../targets/targets').Target;
  return { ...actual, targetById: (id: string) => (id === NO_SIZE_ID ? fixture : actual.targetById(id)) };
});

const info = (state: Observability, extra: Partial<ObservabilityInfo> = {}): ObservabilityInfo => ({
  state, moonlit: false, altDeg: 40, azDeg: 180, sunAltDeg: -40, sunSeparationDeg: 120, ...extra,
});

const T0 = new Date('2026-11-20T12:00:00Z'); // 서울 21:00
const SEOUL = PLACES.find((p) => p.id === 'seoul')!;
const SYDNEY = PLACES.find((p) => p.id === 'sydney')!;
const SCOPE_70: Equipment = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' };
const SCOPE_130: Equipment = { kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'starsense-130-25mm' };
const SCOPE_5SE: Equipment = { kind: 'scope', scopeId: 'nexstar-5se', eyepieceId: 'nexstar-5se-25mm' };
const BINO: Equipment = { kind: 'binocular', binocularId: 'cometron-7x50' };
const STARS: Star[] = [{ id: 1, hip: 1, raHours: 1, decDeg: 1, mag: 5, ci: 0.5, pmRaMasYr: 0, pmDecMasYr: 0 }];

let store: ConditionStore;
let overlays: Overlays;
let screen: ObserveScreen;
let container: HTMLElement;
let fake: ReturnType<typeof createFakeContext>;
let rafQueue: Array<FrameRequestCallback | null>;
let drawn: Array<{ frame: ObserveFrame; input: DrawInput; clip: boolean }>;
let drawerResult: DrawResult;
let onOpenList: ReturnType<typeof vi.fn<() => void>>;
let onOpenMap: ReturnType<typeof vi.fn<() => void>>;
let onGoTo: ReturnType<typeof vi.fn<(instant: Date) => void>>;
let sceneActive: boolean[];
let size: { width: number; height: number };
/** 제안을 다시 구하는 간격을 재는 시계(ms)와, 기다린 뒤의 예약(시험이 돌린다). */
let clock: number;
let timers: Array<{ fn: () => void; ms: number; cancelled: boolean }>;
const runTimers = () => {
  for (const t of timers.splice(0)) if (!t.cancelled) t.fn();
};

const ALL_KINDS: TargetKind[] = ['moon', 'planet', 'double', 'openCluster', 'globular', 'nebula', 'galaxy'];
const drawers = (): typeof DRAWERS =>
  Object.fromEntries(
    ALL_KINDS.map((k) => [
      k,
      (_ctx: CanvasRenderingContext2D, frame: ObserveFrame, input: DrawInput) => {
        drawn.push({ frame, input, clip: fake.log.clipActive() });
        return drawerResult;
      },
    ]),
  );

function build(opts: { equipment?: Equipment; targetId?: string | null; drawers?: typeof DRAWERS; extra?: Partial<Parameters<typeof createObserveScreen>[0]> } = {}): void {
  mocks.obs = null; mocks.suggest = null; mocks.clear = null; mocks.suggestCalls = 0; mocks.clearCalls = []; mocks.tables = 0;
  container = document.createElement('div');
  document.body.append(container);
  sceneActive = [];
  overlays = createOverlays({ container, setSceneActive: (a) => sceneActive.push(a), setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
  store = createConditionStore({ place: SEOUL, instant: T0, equipment: opts.equipment ?? NAKED_EYE, targetId: opts.targetId === undefined ? 'saturn' : opts.targetId });
  fake = createFakeContext();
  rafQueue = [];
  drawn = [];
  drawerResult = { notes: [] };
  size = { width: 300, height: 300 };
  clock = 0;
  timers = [];
  onOpenList = vi.fn<() => void>(); onOpenMap = vi.fn<() => void>(); onGoTo = vi.fn<(instant: Date) => void>();
  screen = createObserveScreen({
    container, store, overlays, skyStars: STARS,
    onGoTo, onOpenMap, onOpenList,
    canvasSize: () => size,
    createContext: () => fake.ctx,
    requestFrame: (cb) => rafQueue.push(cb),
    cancelFrame: (id) => void (rafQueue[id - 1] = null),
    drawers: opts.drawers ?? drawers(),
    now: () => clock,
    schedule: (fn, ms) => {
      const t = { fn, ms, cancelled: false };
      timers.push(t);
      return () => void (t.cancelled = true);
    },
    ...opts.extra,
  });
}
/** 진짜 그리기를 감싸 프레임과 그리기가 돌려준 안내를 적는다. */
let realNotes: Note[] = [];
let realDrew: boolean | undefined;
const recordingRealDrawers = (): typeof DRAWERS =>
  Object.fromEntries(
    ALL_KINDS.map((k) => [
      k,
      (ctx: CanvasRenderingContext2D, frame: ObserveFrame, input: DrawInput) => {
        drawn.push({ frame, input, clip: fake.log.clipActive() });
        const r = DRAWERS[k]!(ctx, frame, input);
        realNotes = r.notes;
        realDrew = r.drew;
        return r;
      },
    ]),
  );
/** 예약된 프레임을 한 번 돌린다. */
const runFrame = () => {
  const q = rafQueue.splice(0);
  for (const cb of q) cb?.(0);
};
const pendingFrames = () => rafQueue.filter((c) => c !== null).length;

beforeEach(() => build());
afterEach(() => {
  screen.destroy();
  overlays.destroy();
  document.body.replaceChildren();
});

const root = () => container.querySelector<HTMLElement>('.observe-screen')!;
const q = <T extends Element = HTMLElement>(sel: string) => root().querySelector<T>(sel)!;
const btn = (text: string) => [...root().querySelectorAll('button')].find((b) => b.textContent === text)!;
const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const scrollText = () => q('.os-scroll').textContent ?? '';
const guideText = () => q('.os-guidance').textContent ?? '';

describe('열기', () => {
  test('대상이 있으면 화면 요소가 모두 나온다', () => {
    screen.open();
    expect(screen.isOpen()).toBe(true);
    expect(root().hidden).toBe(false);
    expect(q('canvas.os-canvas')).toBeTruthy();
    expect(q('.os-name').textContent).toBe('토성');
    expect(q('.os-approx').textContent).toBe(APPROX_LABEL);
    expect(q('.os-equip').textContent).toBe('맨눈');
    expect(q('.os-easy-text').textContent).toBe('맨눈으로 본 하늘이야.');
    for (const label of ['가까이 보기', '수치 보기', '다른 대상', '닫기']) expect(btn(label), label).toBeTruthy();
    expect(btn('가까이 보기').classList.contains('ctl-btn')).toBe(true);
    expect(overlays.isOpen('observe-screen')).toBe(true);
    expect(overlays.needsCompactBottom()).toBe(true);
    expect(sceneActive.at(-1)).toBe(false);
  });
  test('열자마자 한 번 그린다(프레임을 기다리지 않는다)', () => {
    screen.open();
    expect(drawn).toHaveLength(1);
    expect(pendingFrames()).toBe(0);
  });
  test('대상이 없으면 열자마자 onOpenList 가 불리고 화면은 열리지 않는다', () => {
    screen.destroy();
    overlays.destroy();
    document.body.replaceChildren();
    build({ targetId: null });
    screen.open();
    expect(onOpenList).toHaveBeenCalledTimes(1);
    expect(screen.isOpen()).toBe(false);
    expect(overlays.isOpen('observe-screen')).toBe(false);
    expect(root().hidden).toBe(true);
  });
  test('닫기 단추와 Escape 로 닫는다', () => {
    screen.open();
    click(btn('닫기'));
    expect(screen.isOpen()).toBe(false);
    expect(root().hidden).toBe(true);
    expect(overlays.isOpen()).toBe(false);
    screen.open();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(screen.isOpen()).toBe(false);
  });
  test('"다른 대상" 은 onOpenList 를 부른다', () => {
    screen.open();
    click(btn('다른 대상'));
    expect(onOpenList).toHaveBeenCalledTimes(1);
  });
  test('다른 화면이 열리면 밀려나 닫힌다(그리기도 멈춘다)', () => {
    screen.open();
    const other = overlays.register('other', 'screen', () => {});
    other.opened();
    expect(screen.isOpen()).toBe(false);
    drawn.length = 0;
    store.setInstant(new Date(T0.getTime() + 60_000));
    expect(pendingFrames()).toBe(0);
  });
});

describe('쉬운 설명', () => {
  const easy = () => q('.os-easy-text').textContent;
  test.each([
    ['맨눈', NAKED_EYE, '맨눈으로 본 하늘이야.'],
    ['쌍안경', BINO, '7배로 보고 있어. 보이는 하늘의 폭은 달 13개쯤이야.'],
    ['70AZ 20mm', SCOPE_70, '45배로 보고 있어. 보이는 하늘의 폭은 달 2개쯤이야.'],
  ])('%s', (_n, eq, want) => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ equipment: eq });
    screen.open();
    expect(easy()).toBe(want);
  });
  test('실제 시야가 0.5° 보다 좁으면 "달 하나보다 좁아", 0.75° 쯤이면 "달 하나쯤이야"', () => {
    screen.open();
    store.setEquipment({ kind: 'scope', scopeId: 'nexstar-5se', eyepieceId: 'xcel-lx-9mm' }); // 9.5mm/1250mm ≈ 0.44°
    runFrame();
    expect(opticsOf({ kind: 'scope', scopeId: 'nexstar-5se', eyepieceId: 'xcel-lx-9mm' }).trueFovDeg).toBeLessThan(0.5);
    expect(easy()).toMatch(/^139배로 보고 있어\. 보이는 하늘의 폭은 달 하나보다 좁아\.$/);
    store.setEquipment({ kind: 'scope', scopeId: 'nexstar-5se', eyepieceId: 'nexstar-5se-25mm' }); // 50/50 = 1°
    runFrame();
    expect(easy()).toBe('50배로 보고 있어. 보이는 하늘의 폭은 달 2개쯤이야.');
  });
  test('폭이 달 1개로 반올림되면 "달 하나쯤이야"', () => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    // 70AZ 10mm: 90배, 50/90 = 0.556° → 1.1 → 1
    build({ equipment: { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-10mm' } });
    screen.open();
    expect(q('.os-easy-text').textContent).toBe('90배로 보고 있어. 보이는 하늘의 폭은 달 하나쯤이야.');
  });
});

describe('확대 (R5)', () => {
  test('1 → 4 → 16 → 1, 글자와 단추 이름', () => {
    screen.open();
    expect(q('.os-zoom').hidden).toBe(true);
    click(btn('가까이 보기'));
    runFrame();
    expect(q('.os-zoom').hidden).toBe(false);
    expect(q('.os-zoom').textContent).toBe('확대 4배');
    expect(q('.os-zoom-btn').textContent).toBe('더 가까이');
    expect(drawn.at(-1)!.frame.zoom).toBe(4);
    click(q('.os-zoom-btn'));
    runFrame();
    expect(q('.os-zoom').textContent).toBe('확대 16배');
    expect(q('.os-zoom-btn').textContent).toBe('실제 크기로');
    expect(drawn.at(-1)!.frame.zoom).toBe(16);
    click(q('.os-zoom-btn'));
    runFrame();
    expect(q('.os-zoom').hidden).toBe(true);
    expect(q('.os-zoom-btn').textContent).toBe('가까이 보기');
    expect(drawn.at(-1)!.frame.zoom).toBe(1);
  });
  test('zoom() 은 다시 그리기 전에도 지금의 확대를 준다(장비가 바뀌면 바로 1)', () => {
    screen.open();
    expect(screen.zoom()).toBe(1);
    click(btn('가까이 보기'));
    expect(screen.snapshot()).toBeNull(); // 아직 다시 그리지 않았다
    expect(screen.zoom()).toBe(4);
    store.setEquipment(SCOPE_70);
    expect(screen.zoom()).toBe(1);
  });
  test('장비나 대상이 바뀌면 실제 크기로 돌아간다', () => {
    mocks.obs = () => info('good');
    screen.open();
    click(q('.os-zoom-btn'));
    runFrame();
    store.setEquipment(SCOPE_70);
    runFrame();
    expect(drawn.at(-1)!.frame.zoom).toBe(1);
    expect(q('.os-zoom-btn').textContent).toBe('가까이 보기');
    click(q('.os-zoom-btn'));
    click(q('.os-zoom-btn'));
    runFrame();
    expect(drawn.at(-1)!.frame.zoom).toBe(16);
    store.setTarget('jupiter');
    runFrame();
    expect(drawn.at(-1)!.frame.zoom).toBe(1);
  });
  test('순간·장소만 바뀌면 확대는 그대로다', () => {
    screen.open();
    click(q('.os-zoom-btn'));
    store.setInstant(new Date(T0.getTime() + 3600_000));
    runFrame();
    expect(drawn.at(-1)!.frame.zoom).toBe(4);
  });
});

describe('수치', () => {
  const rows = () => Object.fromEntries([...root().querySelectorAll('.os-row')].map((r) => [r.querySelector('.os-row-label')!.textContent!, { value: r.querySelector('.os-row-value')!.textContent!, basis: r.querySelector('.os-row-basis')!.textContent!, el: r }]));
  const open = () => click(btn('수치 보기'));
  const buildWith = (eq: Equipment, id = 'saturn') => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ equipment: eq, targetId: id });
    screen.open();
    open();
  };

  test('처음에는 접혀 있고, 단추로 펼치고 접는다', () => {
    screen.open();
    expect(q('.os-numbers').hidden).toBe(true);
    expect(q('.os-numbers-btn').getAttribute('aria-expanded')).toBe('false');
    open();
    expect(q('.os-numbers').hidden).toBe(false);
    expect(q('.os-numbers-btn').getAttribute('aria-expanded')).toBe('true');
    click(q('.os-numbers-btn'));
    expect(q('.os-numbers').hidden).toBe(true);
  });
  test('전문용어 줄은 이름 아래에 쉬운 뜻을 늘 보인다(10-8): 표에 있는 여덟 줄만, 이름 글은 그대로', () => {
    buildWith(SCOPE_70);
    const want: Record<string, string> = {
      '배율': '몇 배로 크게 보이는지야.',
      '실제 시야': '한 번에 보이는 하늘의 폭이야.',
      '구경': '빛이 들어오는 렌즈나 거울의 지름이야. 맨눈은 눈동자의 지름이야.',
      '사출동공': '접안렌즈에서 나오는 빛다발의 굵기야.',
      '집광력': '눈의 몇 배만큼 빛을 모으는지야.',
      '분해능': '가까이 붙은 두 점을 갈라 볼 수 있는 가장 작은 간격이야.',
      '한계 등급': '볼 수 있는 가장 어두운 별의 밝기야. 숫자가 클수록 어두운 별이야.',
      '최대 유효 배율': '이보다 높이면 커지기만 하고 더 또렷해지지 않는 배율이야.',
    };
    const r = rows();
    for (const [label, row] of Object.entries(r)) {
      const m = row.el.querySelector<HTMLElement>('.os-row-meaning');
      if (label in want) {
        expect(m?.textContent, label).toBe(want[label]);
        expect(m!.hidden, label).toBe(false);
      } else {
        expect(m, label).toBeNull();
      }
    }
    for (const label of Object.keys(want)) expect(r[label], label).toBeTruthy();
    // 뜻이 없는 줄은 그대로다
    for (const label of ['가장 작은 세부', '지금 하늘에서의 한계 등급', '상의 방향', '대상의 밝기', '대상의 겉보기 크기']) expect(r[label], label).toBeTruthy();
  });
  test('쉬운 뜻은 이중성의 "별 사이 간격"으로 바뀌는 크기 줄에는 붙지 않는다', () => {
    buildWith(NAKED_EYE, 'albireo');
    expect(rows()['별 사이 간격'].el.querySelector('.os-row-meaning')).toBeNull();
  });
  test('70AZ 20mm: 줄마다 값과 근거(계산 / 출처 있음 / 근사 / 가정)', () => {
    buildWith(SCOPE_70);
    const r = rows();
    expect(r['배율']).toMatchObject({ value: '45배', basis: '계산' });
    expect(r['실제 시야'].value).toMatch(/^1\.11° \(67′\)$/);
    expect(r['실제 시야'].basis).toBe('가정'); // 동봉 접안렌즈의 겉보기 시야를 50°로 가정(R2)
    expect(r['구경']).toMatchObject({ value: '70mm', basis: '출처 있음' });
    expect(r['사출동공']).toMatchObject({ value: '1.6mm', basis: '계산' });
    expect(r['집광력']).toMatchObject({ basis: '근사' }); // 가정한 동공 7mm 로 나눈다
    expect(r['집광력'].value).toBe('눈의 100배');
    expect(r['분해능']).toMatchObject({ value: '1.97″', basis: '계산' });
    expect(r['가장 작은 세부']).toMatchObject({ basis: '근사' });
    expect(r['한계 등급']).toMatchObject({ value: '11.7등급', basis: '근사' });
    expect(r['지금 하늘에서의 한계 등급'].basis).toBe('가정');
    expect(r['지금 하늘에서의 한계 등급'].value).toMatch(/^\d+\.\d등급$/);
    expect(r['최대 유효 배율']).toMatchObject({ value: '140배', basis: '근사' });
    expect(r['상의 방향']).toMatchObject({ value: '바로 선 상', basis: '근사' });
    expect(r['대상의 겉보기 크기'].basis).toBe('계산');
    expect(r['대상의 겉보기 크기'].value).toMatch(/″/);
    expect(q('.os-numbers').textContent).toContain(REAL_DATA_NOTE);
  });
  test('글자 그대로의 값(손으로 계산): 70AZ·20mm, 쌍안경 7x50, 맨눈', () => {
    // 70AZ·20mm: 900/20 = 45배, 50°/45 = 1.111°, 70/45 = 1.56mm, (70/7)² = 100, 138/70 = 1.971″,
    // max(1.971, 120/45 = 2.667) = 2.67″, 7.5 + 5·log10(7) = 11.73, 2 × 70 = 140
    const want70: Record<string, string> = {
      '배율': '45배', '실제 시야': '1.11° (67′)', '구경': '70mm', '사출동공': '1.6mm', '집광력': '눈의 100배',
      '분해능': '1.97″', '가장 작은 세부': '2.67″', '한계 등급': '11.7등급', '최대 유효 배율': '140배', '상의 방향': '바로 선 상',
    };
    // 쌍안경 7x50: 7배, 6.6°, 50/7 = 7.14mm, (50/7)² = 51.0, 138/50 = 2.76″, max(2.76, 120/7 = 17.14) = 17.1″,
    // 7.5 + 5·log10(5) = 10.99, 2 × 50 = 100
    const wantBino: Record<string, string> = {
      '배율': '7배', '실제 시야': '6.60° (396′)', '구경': '50mm', '사출동공': '7.1mm', '집광력': '눈의 51배',
      '분해능': '2.76″', '가장 작은 세부': '17.1″', '한계 등급': '11.0등급', '최대 유효 배율': '100배', '상의 방향': '바로 선 상',
    };
    // 맨눈: 관례값(동공 7mm, 시력 120″, 6.5등급)
    const wantEye: Record<string, string> = {
      '배율': '1배', '실제 시야': '60.00° (3600′)', '구경': '눈동자 7mm', '사출동공': '7.0mm', '집광력': '눈의 1배',
      '분해능': '120″', '가장 작은 세부': '120″', '한계 등급': '6.5등급', '최대 유효 배율': '맨눈이라 해당 없어', '상의 방향': '바로 선 상',
    };
    for (const [eq, want] of [[SCOPE_70, want70], [BINO, wantBino], [NAKED_EYE, wantEye]] as const) {
      buildWith(eq);
      const r = rows();
      for (const [label, value] of Object.entries(want)) expect(r[label].value, `${JSON.stringify(eq)} ${label}`).toBe(value);
    }
  });
  test('X-Cel 9mm 의 실제 시야는 시야 조리개 식이라 "계산"', () => {
    buildWith({ kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'xcel-lx-9mm' });
    expect(rows()['실제 시야'].basis).toBe('계산');
  });
  test('쌍안경: 실제 시야는 출처 있음, 사출동공 옆에 R3 의 문장', () => {
    buildWith(BINO);
    const r = rows();
    expect(r['실제 시야']).toMatchObject({ value: '6.60° (396′)', basis: '출처 있음' });
    // 배율과 구경은 제조사 값, 집광력은 가정한 동공으로 나눈 근사(전체 검토 고침 4)
    expect(r['배율']).toMatchObject({ value: '7배', basis: '출처 있음' });
    expect(r['구경']).toMatchObject({ value: '50mm', basis: '출처 있음' });
    expect(r['집광력']).toMatchObject({ value: '눈의 51배', basis: '근사' });
    expect(r['사출동공']).toMatchObject({ value: '7.1mm', basis: '계산' });
    expect(r['사출동공'].el.textContent).toContain('눈동자보다 넓어서 일부는 눈에 들어오지 않아.');
    expect(r['상의 방향'].value).toBe('바로 선 상');
  });
  test('눈동자보다 좁은 사출동공에는 그 문장이 없다', () => {
    buildWith(SCOPE_70);
    expect(rows()['사출동공'].el.textContent).not.toContain('눈동자보다 넓어서');
  });
  test('맨눈: 구경 "눈동자 7mm"(가정), 분해능과 한계 등급은 가정', () => {
    buildWith(NAKED_EYE);
    const r = rows();
    expect(r['구경']).toMatchObject({ value: '눈동자 7mm', basis: '가정' });
    // 가정한 동공과 시력에서 나온 값도 가정(전체 검토 고침 4)
    expect(r['사출동공']).toMatchObject({ value: '7.0mm', basis: '가정' });
    expect(r['집광력']).toMatchObject({ value: '눈의 1배', basis: '가정' });
    expect(r['가장 작은 세부']).toMatchObject({ value: '120″', basis: '가정' });
    // 값이 아니라 "해당 없어"라는 말이라 근거를 달지 않는다(재검토 N5)
    expect(r['최대 유효 배율']).toMatchObject({ value: '맨눈이라 해당 없어', basis: '' });
    expect(r['분해능']).toMatchObject({ basis: '가정' });
    expect(r['한계 등급']).toMatchObject({ value: '6.5등급', basis: '가정' });
    expect(r['실제 시야']).toMatchObject({ value: '60.00° (3600′)', basis: '가정' });
    expect(r['배율']).toMatchObject({ value: '1배', basis: '계산' });
  });
  test('상의 방향 글자', () => {
    buildWith(SCOPE_5SE);
    expect(rows()['상의 방향'].value).toBe('좌우가 뒤집힌 상');
    buildWith(SCOPE_130);
    expect(rows()['상의 방향'].value).toBe('위아래와 좌우가 모두 뒤집힌 상');
  });
  test('대상의 겉보기 크기: 행성과 달은 각지름, 성단은 장축(출처 있음), 합성 값은 근사, 이중성은 가장 넓은 간격, 자료 없으면 안내', () => {
    buildWith(NAKED_EYE, 'saturn');
    expect(rows()['대상의 겉보기 크기']).toMatchObject({ basis: '계산' });
    expect(rows()['대상의 겉보기 크기'].value).toMatch(/^\d+(\.\d)?″$/);
    buildWith(NAKED_EYE, 'moon');
    expect(rows()['대상의 겉보기 크기'].value).toMatch(/″/);
    buildWith(NAKED_EYE, 'pleiades');
    expect(rows()['대상의 겉보기 크기']).toMatchObject({ value: '150′', basis: '출처 있음' });
    buildWith(NAKED_EYE, 'double-cluster');
    expect(rows()['대상의 겉보기 크기']).toMatchObject({ value: '41.5′', basis: '근사' });
    const dbl = TARGETS.find((t) => t.id === 'albireo')!;
    const widest = Math.max(...dbl.double!.components.map((c) => c.sepArcsec));
    buildWith(NAKED_EYE, 'albireo');
    expect(rows()['대상의 겉보기 크기']).toBeUndefined(); // 간격은 크기가 아니다
    expect(rows()['별 사이 간격']).toMatchObject({ basis: '출처 있음' });
    expect(rows()['별 사이 간격'].value).toContain(String(Math.round(widest * 10) / 10).replace(/\.0$/, ''));
    expect(rows()['별 사이 간격'].value).toMatch(/″ \(\d{4}년에 잰 값\)$/); // 잰 해를 함께 쓴다(R14)
    buildWith(NAKED_EYE, 'pleiades'); // 다른 대상으로 가면 이름이 돌아온다
    expect(rows()['대상의 겉보기 크기']).toBeDefined();
    expect(rows()['별 사이 간격']).toBeUndefined();
  });
  test('대상의 밝기: 자료의 등급은 출처 있음, 행성과 달은 그때의 계산, 밝기 자료가 없는 성단은 안내(근거 없음). 줄은 겉보기 크기/별 사이 간격 바로 앞', () => {
    buildWith(NAKED_EYE, 'pleiades');
    expect(rows()['대상의 밝기']).toMatchObject({ value: '1.2등급', basis: '출처 있음' });
    buildWith(NAKED_EYE, 'albireo');
    expect(rows()['대상의 밝기']).toMatchObject({ value: '주별 3.2등급', basis: '출처 있음' });
    buildWith(NAKED_EYE, 'epsilon-lyrae');
    expect(rows()['대상의 밝기']).toMatchObject({ value: '주별 5.2등급', basis: '출처 있음' });
    for (const id of ['hyades', 'jewel-box', 'double-cluster']) {
      buildWith(NAKED_EYE, id);
      expect(TARGETS.find((t) => t.id === id)!.mag, id).toBeNull();
      expect(rows()['대상의 밝기'], id).toMatchObject({ value: '이 대상은 밝기 자료가 없어', basis: '' });
    }
    buildWith(NAKED_EYE, 'carina-nebula');
    expect(rows()['대상의 밝기']).toMatchObject({ value: '3.0등급 (B 대역)', basis: '출처 있음' }); // B 등급을 V 등급처럼 보이지 않는다
    // 달과 행성: 그 순간의 계산값(서울 2026-11-20 21:00), 음수는 가운데 줄표(−)
    const shown = (id: string) => {
      const m = bodyState(id as BodyId, SEOUL, T0).magnitude;
      return `${m < 0 ? '−' : ''}${Math.abs(m).toFixed(1)}등급`;
    };
    for (const id of ['saturn', 'moon', 'venus', 'jupiter']) {
      buildWith(NAKED_EYE, id);
      expect(rows()['대상의 밝기'], id).toMatchObject({ value: shown(id), basis: '계산' });
    }
    expect(shown('jupiter').startsWith('−')).toBe(true); // 음수를 실제로 지나간다
    expect(shown('moon').startsWith('−')).toBe(true);
    // 줄 순서: 상의 방향 → 대상의 밝기 → 대상의 겉보기 크기(이중성은 별 사이 간격)
    for (const id of ['pleiades', 'albireo']) {
      buildWith(NAKED_EYE, id);
      const labels = [...root().querySelectorAll('.os-row-label')].map((e) => e.textContent);
      const i = labels.indexOf('대상의 밝기');
      expect(labels.slice(i - 1, i + 2)).toEqual(['상의 방향', '대상의 밝기', id === 'albireo' ? '별 사이 간격' : '대상의 겉보기 크기']);
    }
  });
  test('크기 자료가 없는 대상은 "이 대상은 크기 자료가 없어"(근거 없음)', () => {
    buildWith(NAKED_EYE, NO_SIZE_ID);
    expect(q('.os-name').textContent).toBe('크기 없는 가짜');
    expect(rows()['대상의 겉보기 크기']).toMatchObject({ value: '이 대상은 크기 자료가 없어', basis: '' });
    expect(rows()['별 사이 간격']).toBeUndefined();
  });
});

describe('상의 방향 안내', () => {
  // 9-24: 뒤집혀 보이면 그 이유를 한 문장 더한다(설계 9절의 사실만: 뉴턴식은 180° 회전, 대각 거울은 좌우 반전). 바로 선 상은 문장이 없다.
  const SCOPE_8: Equipment = { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'starsense-8-25mm' };
  const ROTATED = '이 망원경은 위아래와 좌우가 모두 뒤집혀 보여. 거울이 빛을 모으면 위아래와 좌우가 함께 뒤집히거든.';
  test.each([
    [SCOPE_70, null], // 굴절: 바로 선 상을 주는 대각 프리즘(equipment.ts)
    [BINO, null],
    [NAKED_EYE, null],
    [SCOPE_5SE, '이 망원경은 좌우가 뒤집혀 보여. 비스듬한 거울에 한 번 비치면 좌우가 바뀌거든.'],
    [SCOPE_130, ROTATED],
    [SCOPE_8, ROTATED],
  ])('%j', (eq, want) => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ equipment: eq });
    screen.open();
    const note = q('.os-orient');
    if (want === null) expect(note.hidden).toBe(true);
    else {
      expect(note.hidden).toBe(false);
      expect(q('.os-orient-text').textContent).toBe(want);
      expect(note.querySelector('.os-row-basis')!.textContent).toBe('근사');
      expect(q('.os-scroll').contains(note)).toBe(true);
    }
  });
});

describe('볼 수 없을 때', () => {
  test('below: 그리는 함수가 불리지 않고 상태 문장과 제안의 글·단추가 보인다', () => {
    mocks.obs = () => info('below', { altDeg: -20 });
    // 같은 날 밤(2시간 뒤)
    mocks.suggest = () => ({ kind: 'goTo', instant: new Date('2026-11-20T14:00:00Z'), quality: 'good', withinDay: true });
    screen.open();
    expect(drawn).toHaveLength(0);
    expect(guideText()).toContain(STATE_TEXT.below);
    const go = q<HTMLButtonElement>('.os-goto');
    expect(go.hidden).toBe(false);
    expect(go.textContent).toBe('보기 좋은 시간으로 이동');
    click(go);
    expect(onGoTo).toHaveBeenCalledWith(new Date('2026-11-20T14:00:00Z'));
  });
  test('below 이고 오늘은 어려우면 글이 보이고, 지금 이 도시에서 못 뜨면 "다른 도시 살펴보기"', () => {
    mocks.obs = () => info('below', { altDeg: -20 });
    mocks.suggest = () => ({ kind: 'neverRises' });
    screen.open();
    expect(guideText()).toContain('여기서는 볼 수 없어. 다른 도시로 가 볼까?');
    expect(q('.os-goto').hidden).toBe(true);
    const city = q<HTMLButtonElement>('.os-city');
    expect(city.hidden).toBe(false);
    click(city);
    expect(onOpenMap).toHaveBeenCalledTimes(1);
  });
  test('tooBright: 그리되 상태 문장과 이동 단추가 보인다', () => {
    mocks.obs = () => info('tooBright', { sunAltDeg: 20, sunSeparationDeg: 90 });
    mocks.suggest = () => ({ kind: 'goTo', instant: new Date('2026-11-21T10:00:00Z'), quality: 'ok', withinDay: true });
    screen.open();
    expect(drawn).toHaveLength(1);
    expect(guideText()).toContain(STATE_TEXT.tooBright);
    expect(q('.os-goto').textContent).toBe('볼 수 있는 시간으로 이동');
    expect(q('.os-goto').hidden).toBe(false);
  });
  test('ok 이고 다른 날에 더 잘 보이면 "지금 볼 수 있어."와 "다른 날에는 더 잘 보여."가 보이고 "오늘은 보기 어려워."는 없다', () => {
    const at = new Date('2026-11-25T14:00:00Z');
    mocks.obs = () => info('ok');
    mocks.suggest = () => ({ kind: 'goTo', instant: at, quality: 'good', withinDay: false });
    screen.open();
    expect(q('.os-state-ok').textContent).toBe('지금 볼 수 있어.');
    expect(q('.os-state-ok').hidden).toBe(false);
    expect(guideText()).toContain('다른 날에는 더 잘 보여.');
    expect(guideText()).not.toContain('오늘은 보기 어려워.');
    expect(q('.os-goto').textContent).toBe('더 잘 보이는 날로 이동');
    click(q('.os-goto'));
    expect(onGoTo).toHaveBeenCalledWith(at);
  });
  test('ok 인데 제안이 더 나을 게 없으면(quality ok) 글도 단추도 없다', () => {
    mocks.obs = () => info('ok');
    mocks.suggest = () => ({ kind: 'goTo', instant: new Date('2026-11-21T10:00:00Z'), quality: 'ok', withinDay: true });
    screen.open();
    expect(q('.os-goto').hidden).toBe(true);
  });
  test('good 이면 제안이 없고 상태 문장만', () => {
    mocks.obs = () => info('good');
    screen.open();
    expect(scrollText()).toContain(STATE_TEXT.good);
    expect(q('.os-goto').hidden).toBe(true);
    expect(mocks.suggestCalls).toBe(0);
  });
});

describe('해 가까이 (R22)', () => {
  const near = () => info('ok', { sunAltDeg: 30, sunSeparationDeg: 3 });
  test('그리는 함수가 불리지 않고 SUN_WARNING 이 보이고, 이동할 순간이 있으면 단추', () => {
    mocks.obs = near;
    mocks.clear = () => new Date('2026-11-21T11:00:00Z');
    screen.open();
    expect(drawn).toHaveLength(0);
    expect(q('.os-warn').textContent).toBe(SUN_WARNING);
    const go = q<HTMLButtonElement>('.os-goto');
    expect(go.hidden).toBe(false);
    expect(go.textContent).toBe('해에서 멀어진 때로 이동');
    click(go);
    expect(onGoTo).toHaveBeenCalledWith(new Date('2026-11-21T11:00:00Z'));
  });
  test('순간이 없으면 단추 없이 경고만', () => {
    mocks.obs = near;
    mocks.clear = () => null;
    screen.open();
    expect(q('.os-warn').textContent).toBe(SUN_WARNING);
    expect(q('.os-goto').hidden).toBe(true);
  });
  test('경고는 평소에는 숨는다', () => {
    mocks.obs = () => info('good');
    screen.open();
    expect(q('.os-warn').textContent).toBe('');
    expect(q('.os-warn').hidden).toBe(true);
  });
  test('확대해 보이는 폭이 좁아져도 판정은 실제 시야(확대 1)로 한다', () => {
    // 맨눈: 실제 시야 60° → 한계 max(15, 35) = 35°. 간격 20° 는 가깝다. 확대 16 의 보이는 폭 3.75° 였다면 15° 라 가깝지 않다.
    mocks.obs = () => info('ok', { sunAltDeg: 30, sunSeparationDeg: 20 });
    mocks.clear = () => null;
    screen.open();
    expect(drawn).toHaveLength(0);
    click(q('.os-zoom-btn'));
    click(q('.os-zoom-btn'));
    runFrame();
    expect(drawn).toHaveLength(0);
    expect(q('.os-warn').textContent).toBe(SUN_WARNING);
    expect(mocks.clearCalls.every((f) => f === 60)).toBe(true);
  });
  test('해가 진 뒤(해 고도 ≤ −1°)에는 간격이 가까워도 경고가 없다', () => {
    mocks.obs = () => info('ok', { sunAltDeg: -5, sunSeparationDeg: 3 });
    mocks.suggest = () => null;
    screen.open();
    expect(drawn).toHaveLength(1);
    expect(q('.os-warn').textContent).toBe('');
    expect(q('.os-warn').hidden).toBe(true);
  });
});

describe('그리는 함수', () => {
  test('화면 밖 그림판: 넘겨준 것을 그리는 함수에 그대로 준다. 바꿔 낀 2D 그리기만 있으면(캔버스 없음) 주지 않는다', () => {
    const createLayer = vi.fn((w: number, h: number) => ({ ctx: createFakeContext().ctx, source: { width: w, height: h } as unknown as CanvasImageSource }));
    build({ extra: { createLayer } });
    screen.open();
    expect(drawn[0].input.createLayer).toBe(createLayer);
    screen.destroy();
    build();
    screen.open();
    expect(drawn[0].input.createLayer).toBeUndefined();
  });

  test('프레임과 입력: 관측창으로 잘린 상태에서 불리고, 대상·장소·순간·별을 받는다', () => {
    screen.open();
    const d = drawn[0];
    expect(d.clip).toBe(true);
    expect(fake.log.clipActive()).toBe(false); // 끝난 뒤에는 풀려 있다
    expect(d.input.target.id).toBe('saturn');
    expect(d.input.place).toBe(SEOUL);
    expect(d.input.when).toEqual(T0);
    expect(d.input.skyStars).toBe(STARS);
    expect(d.frame.radiusPx).toBe(146);
    expect(d.frame.optics.trueFovDeg).toBe(60);
    expect(Number.isFinite(d.frame.zenithAngleDeg)).toBe(true);
    expect(d.frame.limitingMag).toBeLessThanOrEqual(6.5);
    expect(fake.log.drawnOutside(150, 150, 146 + 1)).toEqual([]);
  });
  test('상의 방향은 장비의 것이다', () => {
    store.setEquipment(SCOPE_5SE);
    screen.open();
    expect(drawn.at(-1)!.frame.optics.orientation).toBe('mirrored');
  });
  test('notes 가 화면에 나오고 근거가 있으면 근거와 함께 나온다', () => {
    drawerResult = { notes: [{ text: '고리가 보여.' }, { text: '이 크기에서는 틈이 안 보여.', basis: 'derived' }] };
    screen.open();
    const notes = q('.os-notes');
    expect(notes.textContent).toContain('고리가 보여.');
    expect(notes.textContent).toContain('이 크기에서는 틈이 안 보여.');
    expect(notes.textContent).toContain('근사');
    expect(q('.os-scroll').contains(notes)).toBe(true);
  });
  test('그릴 수 없는 종류: 준비 중 안내와 이름, 수치만 보이고 오류가 없다', () => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ drawers: {} });
    expect(() => screen.open()).not.toThrow();
    expect(scrollText()).toContain('이 대상의 관측 화면은 아직 준비 중이야.');
    expect(q('.os-name').textContent).toBe('토성');
    click(btn('수치 보기'));
    expect(q('.os-numbers').hidden).toBe(false);
    expect(q('.os-numbers').textContent).toContain('배율');
  });
  test('기본 drawers(DRAWERS)에는 해를 그리는 길이 없다', () => {
    expect(Object.keys(DRAWERS)).not.toContain('sun');
    for (const k of Object.keys(DRAWERS)) expect(ALL_KINDS).toContain(k as TargetKind);
  });
  test('2D 컨텍스트를 못 얻어도 글은 나온다', () => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    container = document.createElement('div');
    document.body.append(container);
    overlays = createOverlays({ container, setSceneActive: () => {}, setInputActive: () => {}, coveredByScreen: () => [], coveredByModal: () => [] });
    store = createConditionStore({ place: SEOUL, instant: T0, targetId: 'saturn' });
    screen = createObserveScreen({ container, store, overlays, skyStars: STARS, onGoTo, onOpenMap, onOpenList, canvasSize: () => size, createContext: () => null, drawers: drawers() });
    expect(() => screen.open()).not.toThrow();
    expect(q('.os-easy-text').textContent).toBe('맨눈으로 본 하늘이야.');
  });
});

describe('조건을 따라간다', () => {
  beforeEach(() => {
    mocks.obs = () => info('good'); // 어느 대상·장소에서도 그리도록
    screen.open();
  });

  test('순간·장소·장비·대상이 바뀌면 다시 그리고 글자가 바뀐다', () => {
    const n0 = drawn.length;
    store.setInstant(new Date(T0.getTime() + 600_000));
    runFrame();
    expect(drawn).toHaveLength(n0 + 1);
    expect(drawn.at(-1)!.input.when).toEqual(store.get().instant);
    store.setPlace(SYDNEY);
    runFrame();
    expect(drawn.at(-1)!.input.place.id).toBe('sydney');
    store.setEquipment(SCOPE_70);
    runFrame();
    expect(q('.os-equip').textContent).toBe('70mm 굴절 망원경 · 20mm');
    expect(q('.os-easy-text').textContent).toContain('45배로');
    expect(drawn.at(-1)!.frame.optics.magnification).toBe(45);
    store.setTarget('jupiter');
    runFrame();
    expect(q('.os-name').textContent).toBe('목성');
    expect(drawn.at(-1)!.input.target.id).toBe('jupiter');
  });
  test('순간만 바뀔 때는 버튼 노드가 그대로다', () => {
    const before = [...root().querySelectorAll('button')];
    store.setInstant(new Date(T0.getTime() + 600_000));
    runFrame();
    store.setInstant(new Date(T0.getTime() + 1200_000));
    runFrame();
    const after = [...root().querySelectorAll('button')];
    expect(after).toEqual(before);
    after.forEach((b, i) => expect(b).toBe(before[i]));
  });
  test('한 프레임에 여러 번 바뀌어도 한 번만 그린다', () => {
    const n0 = drawn.length;
    store.setInstant(new Date(T0.getTime() + 60_000));
    store.setInstant(new Date(T0.getTime() + 120_000));
    store.setEquipment(SCOPE_70);
    click(q('.os-zoom-btn'));
    expect(pendingFrames()).toBe(1);
    runFrame();
    expect(drawn).toHaveLength(n0 + 1);
    expect(pendingFrames()).toBe(0);
  });
  test('닫혀 있으면 그리지 않는다', () => {
    click(btn('닫기'));
    drawn.length = 0;
    store.setInstant(new Date(T0.getTime() + 60_000));
    store.setEquipment(SCOPE_70);
    expect(pendingFrames()).toBe(0);
    runFrame();
    expect(drawn).toHaveLength(0);
  });
  test('닫으면 예약된 프레임이 취소되고, 다시 열면 바로 그린다', () => {
    store.setInstant(new Date(T0.getTime() + 60_000));
    expect(pendingFrames()).toBe(1);
    click(btn('닫기'));
    expect(pendingFrames()).toBe(0);
    screen.open();
    expect(drawn.length).toBeGreaterThan(1);
  });
  test('대상이 비면(null) 화면이 닫힌다', () => {
    store.setTarget(null);
    runFrame();
    expect(screen.isOpen()).toBe(false);
  });
});

describe('제안 다시 계산하기 (시트와 같은 때)', () => {
  beforeEach(() => {
    mocks.obs = () => info('below', { altDeg: -20 });
    mocks.suggest = () => ({ kind: 'goTo', instant: new Date(T0.getTime() + 3600_000), quality: 'good', withinDay: true });
    screen.open();
  });
  test('열 때 한 번, 순간만 바뀌면 다시 계산하지 않는다', () => {
    expect(mocks.suggestCalls).toBe(1);
    store.setInstant(new Date(T0.getTime() + 600_000));
    runFrame();
    store.setInstant(new Date(T0.getTime() + 1200_000));
    runFrame();
    expect(mocks.suggestCalls).toBe(1);
  });
  test('대상이 바뀌면, 장소가 바뀌면, 상태가 바뀌면 다시 계산한다', () => {
    store.setTarget('jupiter');
    runFrame();
    expect(mocks.suggestCalls).toBe(2);
    store.setPlace(SYDNEY);
    runFrame();
    expect(mocks.suggestCalls).toBe(3);
    mocks.obs = () => info('tooBright', { sunAltDeg: 10 });
    clock += 1000; // 상태만 바뀌면 1초에 한 번까지(재생 중에 매 프레임 구하지 않게)
    store.setInstant(new Date(T0.getTime() + 300_000));
    runFrame();
    expect(mocks.suggestCalls).toBe(4);
  });
  test('기억한 순간이 과거가 되면 다시 계산한다', () => {
    clock += 1000;
    store.setInstant(new Date(T0.getTime() + 3600_000 + 60_000));
    runFrame();
    expect(mocks.suggestCalls).toBe(2);
  });
  test('다시 열면 다시 계산한다', () => {
    click(btn('닫기'));
    screen.open();
    expect(mocks.suggestCalls).toBe(2);
  });
  test('장소마다 하늘 표는 하나만 만든다', () => {
    // suggest 를 가짜로 바꿨으므로 표는 이 화면이 만든 것만 센다
    const t = mocks.tables;
    expect(t).toBe(1);
    store.setTarget('jupiter');
    runFrame();
    expect(mocks.tables).toBe(1);
    store.setPlace(SYDNEY);
    runFrame();
    expect(mocks.tables).toBe(2);
  });
});

describe('배치', () => {
  test('읽어야 하는 안내는 스크롤 밖, 쉬운 설명·방향 안내·그리는 함수의 안내·수치는 스크롤 안, 관측창과 단추 줄은 그 밖', () => {
    mocks.obs = () => info('below', { altDeg: -20 });
    mocks.suggest = () => ({ kind: 'goTo', instant: new Date('2026-11-21T14:00:00Z'), quality: 'good', withinDay: true });
    store.setEquipment(SCOPE_130);
    screen.open();
    const scroll = q('.os-scroll');
    const guide = q('.os-guidance');
    for (const sel of ['.os-easy', '.os-orient', '.os-notes', '.os-numbers']) expect(scroll.contains(q(sel)), sel).toBe(true);
    expect(q('.os-body').contains(q('.os-warn'))).toBe(true); // 해 경고는 안내 칸 밖의 고정 줄
    expect(guide.contains(q('.os-warn'))).toBe(false);
    expect(scroll.contains(q('.os-warn'))).toBe(false);
    for (const sel of ['.os-state', '.os-suggest', '.os-goto', '.os-city']) {
      expect(guide.contains(q(sel)), sel).toBe(true);
      expect(scroll.contains(q(sel)), sel).toBe(false);
    }
    for (const sel of ['canvas.os-canvas', '.os-zoom-btn', '.os-approx', '.os-numbers-btn', '.os-name', '.os-equip', '.os-close']) {
      expect(scroll.contains(q(sel)), sel).toBe(false);
      expect(guide.contains(q(sel)), sel).toBe(false);
    }
  });
  test('DOM 순서: 이름 줄, 관측창, 근사 표시, 안내, 단추 줄, 스크롤 영역', () => {
    screen.open();
    const order = [...q('.os-body').children].map((c) => c.className.split(' ')[0]);
    expect(order).toEqual(['os-head', 'os-canvas-wrap', 'os-approx', 'os-warn', 'os-guidance', 'os-buttons', 'os-scroll']);
  });
  test('안내 칸은 비어 있으면 숨고, 볼 수 있다는 문장은 스크롤 칸에 있다', () => {
    mocks.obs = () => info('good');
    screen.open();
    expect(q('.os-guidance').hidden).toBe(true);
    expect(q('.os-scroll').contains(q('.os-state-ok'))).toBe(true);
    expect(q('.os-state-ok').textContent).toBe(STATE_TEXT.good);
    mocks.obs = () => info('below', { altDeg: -5 });
    mocks.suggest = () => null;
    store.setInstant(new Date(T0.getTime() + 60_000));
    runFrame();
    expect(q('.os-guidance').hidden).toBe(false);
    expect(q('.os-state').textContent).toBe(STATE_TEXT.below);
    expect(q('.os-state-ok').hidden).toBe(true);
  });
  test('캔버스의 뒷면 크기는 CSS 크기 × 기기 픽셀 비율(최대 2): 비율 3 이어도 2 배', () => {
    const had = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    Object.defineProperty(window, 'devicePixelRatio', { value: 3, configurable: true });
    try {
      screen.open();
      const c = q<HTMLCanvasElement>('canvas.os-canvas');
      expect(c.width).toBe(600);
      expect(c.height).toBe(600);
      expect(c.style.width).toBe('300px');
      expect(fake.log.calls.find((x) => x.op === 'setTransform')!.args).toEqual([2, 0, 0, 2, 0, 0]);
    } finally {
      if (had) Object.defineProperty(window, 'devicePixelRatio', had);
      else delete (window as { devicePixelRatio?: number }).devicePixelRatio;
    }
  });
  test('비율 1.5 는 그대로 1.5 배', () => {
    const had = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    Object.defineProperty(window, 'devicePixelRatio', { value: 1.5, configurable: true });
    try {
      screen.open();
      expect(q<HTMLCanvasElement>('canvas.os-canvas').width).toBe(450);
    } finally {
      if (had) Object.defineProperty(window, 'devicePixelRatio', had);
      else delete (window as { devicePixelRatio?: number }).devicePixelRatio;
    }
  });
  test('창 크기가 바뀌면 한 프레임만 예약하고, 그때 크기를 다시 재서 다시 그린다', () => {
    screen.open();
    const n0 = drawn.length;
    size = { width: 240, height: 240 };
    window.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new Event('resize'));
    expect(pendingFrames()).toBe(1);
    runFrame();
    expect(drawn).toHaveLength(n0 + 1);
    expect(q<HTMLCanvasElement>('canvas.os-canvas').style.width).toBe('240px');
    expect(drawn.at(-1)!.frame.radiusPx).toBe(116);
  });
  test('크기 감시(ResizeObserver)가 불리면 기다리지 않고 바로 다시 재서 그린다', () => {
    const had = (globalThis as { ResizeObserver?: unknown }).ResizeObserver;
    let notify: () => void = () => {};
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
      constructor(cb: () => void) { notify = cb; }
      observe() {}
      disconnect() {}
    };
    try {
      screen.open();
      const n0 = drawn.length;
      size = { width: 260, height: 260 };
      notify();
      expect(drawn).toHaveLength(n0 + 1);
      expect(q<HTMLCanvasElement>('canvas.os-canvas').style.width).toBe('260px');
      expect(pendingFrames()).toBe(0);
      click(btn('닫기'));
      const n1 = drawn.length;
      notify(); // 닫힌 뒤에는 그리지 않는다
      expect(drawn).toHaveLength(n1);
    } finally {
      (globalThis as { ResizeObserver?: unknown }).ResizeObserver = had;
    }
  });
});

describe('안내와 상태', () => {
  test.each(['good', 'ok'] as const)('해 가까이(%s): 상태 문장과 일반 제안은 숨고 해 경고와 이동 단추만 보인다', (state) => {
    mocks.obs = () => info(state, { sunAltDeg: 30, sunSeparationDeg: 3 });
    mocks.clear = () => new Date('2026-11-21T11:00:00Z');
    mocks.suggest = () => ({ kind: 'goTo', instant: new Date('2026-11-21T14:00:00Z'), quality: 'good', withinDay: true });
    screen.open();
    expect(q('.os-warn').textContent).toBe(SUN_WARNING);
    expect(q('.os-goto').textContent).toBe('해에서 멀어진 때로 이동');
    expect(q('.os-state').hidden).toBe(true);
    expect(q('.os-state-ok').hidden).toBe(true);
    expect(root().textContent).not.toContain(STATE_TEXT.good);
    expect(root().textContent).not.toContain(STATE_TEXT.ok);
    expect(q('.os-suggest').hidden).toBe(true);
    expect(mocks.suggestCalls).toBe(0);
  });
});

describe('안내(notes)', () => {
  test('다시 열면 지난 대상의 안내가 남지 않는다', () => {
    mocks.obs = () => info('good');
    drawerResult = { notes: [{ text: '노트A', basis: 'derived' }] };
    screen.open();
    expect(q('.os-notes').textContent).toContain('노트A');
    click(btn('닫기'));
    drawerResult = { notes: [] };
    store.setTarget('jupiter');
    screen.open();
    expect(q('.os-notes').children).toHaveLength(0);
    expect(q('.os-notes').textContent).toBe('');
  });
  test('열려 있는 채 대상이 바뀌어도 안내는 그 대상의 것이다', () => {
    mocks.obs = () => info('good');
    drawerResult = { notes: [{ text: '노트A' }] };
    screen.open();
    drawerResult = { notes: [] };
    store.setTarget('jupiter');
    runFrame();
    expect(q('.os-notes').textContent).toBe('');
  });
});

describe('그리는 함수가 던질 때', () => {
  test('save/restore 가 맞고, 준비 중 글을 보이고, 화면은 계속 쓸 수 있고, 다음 그리기에서 다시 해 본다(오류는 한 번만 남긴다)', () => {
    mocks.obs = () => info('good');
    let calls = 0;
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    const thrower = (ctx: CanvasRenderingContext2D) => {
      calls++;
      ctx.save(); // 던지기 전에 자기 save 를 하나 더 했다면 그건 그리는 함수의 몫이다: 여기서는 하지 않는다
      ctx.restore();
      throw new Error('boom');
    };
    build({ drawers: Object.fromEntries(ALL_KINDS.map((k) => [k, thrower])) });
    mocks.obs = () => info('good');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(() => screen.open()).not.toThrow();
      const count = (op: string) => fake.log.calls.filter((c) => c.op === op).length;
      expect(count('save')).toBe(count('restore'));
      expect(fake.log.clipActive()).toBe(false);
      expect(q('.os-pending').hidden).toBe(false);
      expect(q('.os-pending').textContent).toBe('이 대상의 관측 화면은 아직 준비 중이야.');
      expect(err).toHaveBeenCalledTimes(1);
      store.setInstant(new Date(T0.getTime() + 60_000));
      runFrame();
      expect(calls).toBe(2); // 다시 해 봤다
      expect(count('save')).toBe(count('restore'));
      expect(err).toHaveBeenCalledTimes(1); // 같은 오류를 또 남기지 않는다
      click(btn('가까이 보기')); // 화면은 계속 쓸 수 있다
      runFrame();
      expect(q('.os-zoom').textContent).toBe('확대 4배');
      expect(q('.os-numbers-btn')).toBeTruthy();
    } finally {
      err.mockRestore();
    }
  });
  test('나중에 잘 그려지면 준비 중 글이 사라진다', () => {
    mocks.obs = () => info('good');
    let fail = true;
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ drawers: Object.fromEntries(ALL_KINDS.map((k) => [k, () => { if (fail) throw new Error('x'); return { notes: [] }; }])) });
    mocks.obs = () => info('good');
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    screen.open();
    expect(q('.os-pending').hidden).toBe(false);
    fail = false;
    store.setInstant(new Date(T0.getTime() + 60_000));
    runFrame();
    expect(q('.os-pending').hidden).toBe(true);
    err.mockRestore();
  });
});

describe('수치 단추와 배치 (N1)', () => {
  const MEASURE = { availW: 344, availH: 408, fixedRowsH: 106, warnH: 0, guidanceH: 0, wide: false };
  function buildLayout(result: (i: { numbersOpen: boolean }) => { side: number; tight: boolean; sideBySide?: boolean }, measure = MEASURE) {
    const calls: Array<{ numbersOpen: boolean; wide: boolean }> = [];
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({
      extra: {
        measure: () => measure,
        layout: (i) => {
          calls.push({ numbersOpen: i.numbersOpen, wide: i.wide });
          return { sideBySide: i.wide, ...result(i) };
        },
      },
    });
    mocks.obs = () => info('good');
    return calls;
  }

  test('수치를 열면 배치를 numbersOpen 으로 다시 풀고, 접으면 다시 푼다', () => {
    const calls = buildLayout(() => ({ side: 220, tight: false }));
    screen.open();
    expect(calls.at(-1)!.numbersOpen).toBe(false);
    const n = calls.length;
    click(btn('수치 보기'));
    expect(q('.os-numbers').hidden).toBe(false);
    expect(calls.length).toBe(n + 1);
    expect(calls.at(-1)!.numbersOpen).toBe(true);
    click(btn('수치 접기'));
    expect(q('.os-numbers').hidden).toBe(true);
    expect(calls.length).toBe(n + 2);
    expect(calls.at(-1)!.numbersOpen).toBe(false);
  });
  test('관측창 한 변이 바뀌면 그림을 한 번 예약한다. 같으면 예약하지 않는다', () => {
    buildLayout((i) => ({ side: i.numbersOpen ? 200 : 260, tight: false }));
    screen.open();
    expect(pendingFrames()).toBe(0);
    click(btn('수치 보기'));
    expect(pendingFrames()).toBe(1);
    runFrame();
    expect(root().style.getPropertyValue('--os-side')).toBe('200px');
    buildLayout(() => ({ side: 240, tight: false }));
    screen.open();
    click(btn('수치 보기'));
    expect(pendingFrames()).toBe(0);
  });
  test('tight 이면 .os-tight 를 달고 풀리면 뗀다', () => {
    buildLayout((i) => ({ side: 200, tight: i.numbersOpen }));
    screen.open();
    expect(root().classList.contains('os-tight')).toBe(false);
    click(btn('수치 보기'));
    expect(root().classList.contains('os-tight')).toBe(true);
    click(btn('수치 접기'));
    expect(root().classList.contains('os-tight')).toBe(false);
  });
  test('가로 화면에서 tight 이면 안내가 글 칸 안으로 들어가고(단추 노드는 그대로), 풀리면 제자리로 돌아간다', () => {
    let tight = true;
    buildLayout(() => ({ side: 228, tight }), { ...MEASURE, wide: true });
    mocks.obs = () => info('below', { altDeg: -5 });
    mocks.suggest = () => ({ kind: 'goTo', instant: new Date('2026-11-21T14:00:00Z'), quality: 'good', withinDay: true });
    screen.open();
    const go = q('.os-goto');
    expect(q('.os-scroll').contains(q('.os-guidance'))).toBe(true);
    expect(q('.os-scroll').firstElementChild).toBe(q('.os-guidance'));
    tight = false;
    click(btn('수치 보기'));
    expect(q('.os-scroll').contains(q('.os-guidance'))).toBe(false);
    expect(q('.os-body').contains(q('.os-guidance'))).toBe(true);
    expect(q('.os-goto')).toBe(go);
    expect([...q('.os-body').children].map((c) => c.className.split(' ')[0])).toEqual(['os-head', 'os-canvas-wrap', 'os-approx', 'os-warn', 'os-guidance', 'os-buttons', 'os-scroll']);
  });
  test('세로 화면에서 tight 여도 안내는 그 자리에 있고, 근사 표시는 이름 줄 바로 아래에 붙는 높이 변수를 쓴다', () => {
    buildLayout(() => ({ side: 200, tight: true }));
    screen.open();
    expect(q('.os-body').contains(q('.os-guidance'))).toBe(true);
    expect(root().style.getPropertyValue('--os-head-h')).toMatch(/px$/);
    expect(root().style.getPropertyValue('--os-sticky-h')).toMatch(/px$/);
    expect(root().style.getPropertyValue('--os-warn-h')).toBe('0px');
  });
  test('배치를 재지 못하면(크기 0) 아무것도 바꾸지 않는다', () => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    const calls: unknown[] = [];
    build({ extra: { measure: () => null, layout: (i) => (calls.push(i), { side: 1, tight: true, sideBySide: false }) } });
    screen.open();
    click(btn('수치 보기'));
    expect(calls).toHaveLength(0);
    expect(root().classList.contains('os-tight')).toBe(false);
  });
});

describe('해 경고는 어느 배치에서도 스크롤 밖 (NEW-1)', () => {
  const MEASURE = { availW: 624, availH: 228, fixedRowsH: 106, warnH: 41, guidanceH: 44, wide: true };
  test('가로 merged 에서 수치 보기를 눌러도 경고 문장은 .os-scroll 밖에 있고 보인다(이동 단추는 글 칸 안)', () => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ extra: { measure: () => MEASURE, layout: () => ({ side: 228, tight: true, sideBySide: true }) } });
    mocks.obs = () => info('ok', { sunAltDeg: 30, sunSeparationDeg: 3 });
    mocks.clear = () => new Date('2026-11-21T11:00:00Z');
    screen.open();
    expect(q('.os-scroll').contains(q('.os-guidance'))).toBe(true); // merged
    expect(q('.os-scroll').contains(q('.os-warn'))).toBe(false);
    click(btn('수치 보기'));
    const warn = q('.os-warn');
    expect(q('.os-scroll').contains(warn)).toBe(false);
    expect(warn.hidden).toBe(false);
    expect(warn.textContent).toBe(SUN_WARNING);
    expect(q('.os-body').contains(warn)).toBe(true);
  });
  test('경고의 높이를 배치에 고정 줄로 넘긴다', () => {
    const seen: number[] = [];
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ extra: { measure: () => MEASURE, layout: (i) => (seen.push(i.warnH), { side: 228, tight: false, sideBySide: true }) } });
    screen.open();
    expect(seen.every((h) => h === 41)).toBe(true);
  });
});

describe('높이가 200 에 못 미치는 가로 화면 (NEW-2)', () => {
  test('나란히 하지 않고 세로 배치로 물러나 전체가 스크롤한다(관측창 200)', () => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ extra: { measure: () => ({ availW: 552, availH: 138, fixedRowsH: 110, warnH: 0, guidanceH: 0, wide: true }) } }); // 진짜 observeLayout
    mocks.obs = () => info('good');
    screen.open();
    expect(root().classList.contains('os-landscape')).toBe(false);
    expect(root().classList.contains('os-tight')).toBe(true);
    expect(root().style.getPropertyValue('--os-side')).toBe('200px');
  });
  test('같은 가로 화면이라도 높이가 충분하면 나란히 놓는다', () => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ extra: { measure: () => ({ availW: 1264, availH: 572, fixedRowsH: 106, warnH: 0, guidanceH: 0, wide: true }) } });
    mocks.obs = () => info('good');
    screen.open();
    expect(root().classList.contains('os-landscape')).toBe(true);
    expect(root().classList.contains('os-tight')).toBe(false);
    expect(root().style.getPropertyValue('--os-side')).toBe('572px');
  });
});

describe('기억한 제안이 낡지 않는다 (전체 검토 고침 1)', () => {
  const TROMSO = PLACES.find((p) => p.id === 'tromso')!;
  const local = (p: typeof SEOUL, y: number, mo: number, d: number, h: number, mi = 0) => localToInstant(p.timeZone, { year: y, month: mo, day: d, hour: h, minute: mi });
  const reopen = (place: typeof SEOUL, instant: Date, targetId: string) => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ targetId });
    store.setPlace(place);
    store.setInstant(instant);
    screen.open();
  };
  const go = () => q<HTMLButtonElement>('.os-goto');
  const jump = (when: Date) => {
    clock += 2000; // 사용자가 날짜를 고르는 데는 1초보다 오래 걸린다
    store.setInstant(when);
    runFrame();
  };

  test('트롬쇠, 알비레오, 맨눈: 12월 21일에 열고 6월 21일로 옮기면 "오늘은 보기 어려워."와 9월 1일로 가는 단추', () => {
    reopen(TROMSO, local(TROMSO, 2026, 12, 21, 12), 'albireo');
    expect(go().hidden).toBe(false);
    expect(go().textContent).toBe('보기 좋은 시간으로 이동');
    const june = local(TROMSO, 2026, 6, 21, 12);
    jump(june);
    expect(q('.os-suggest').textContent).toBe('오늘은 보기 어려워.');
    expect(go().textContent).toBe('볼 수 있는 날로 이동');
    click(go());
    const dest = onGoTo.mock.calls.at(-1)![0];
    expect(dest.getTime()).toBeGreaterThan(june.getTime());
    expect(dest.toISOString().slice(0, 16)).toBe('2026-09-01T22:03');
  });

  test('서울, 알비레오: 2100-12-31 23:59 에 열고 2026-11-21 23:59 로 옮기면 "가까운 날에는 보기 어려워."가 남지 않고 11월 22일 18:18 로 가는 단추', () => {
    reopen(SEOUL, local(SEOUL, 2100, 12, 31, 23, 59), 'albireo');
    expect(q('.os-suggest').textContent).toBe('가까운 날에는 보기 어려워.');
    expect(go().hidden).toBe(true);
    const from = local(SEOUL, 2026, 11, 21, 23, 59);
    jump(from);
    expect(q('.os-suggest').textContent).not.toBe('가까운 날에는 보기 어려워.');
    expect(go().hidden).toBe(false);
    click(go());
    expect(onGoTo.mock.calls.at(-1)![0]).toEqual(local(SEOUL, 2026, 11, 22, 18, 18));
  });

  test('서울, 토성: "◀ 하루"(뒤로 하루) 하면 오늘 밤이 아니라 그 날 밤으로 간다', () => {
    reopen(SEOUL, local(SEOUL, 2026, 11, 21, 12), 'saturn');
    click(go());
    const tonight = onGoTo.mock.calls.at(-1)![0];
    const yesterdayNoon = local(SEOUL, 2026, 11, 20, 12);
    jump(yesterdayNoon);
    click(go());
    const dest = onGoTo.mock.calls.at(-1)![0];
    expect(dest.getTime()).toBeGreaterThan(yesterdayNoon.getTime());
    expect(dest.getTime()).toBeLessThan(tonight.getTime() - 12 * 3_600_000);
  });

  test('1초 안에 뒤로 옮기면 다시 구할 때까지 단추를 숨기고, 기다림이 끝나면 맞는 단추가 나온다', () => {
    reopen(TROMSO, local(TROMSO, 2026, 12, 21, 12), 'albireo');
    clock += 100;
    store.setInstant(local(TROMSO, 2026, 6, 21, 12));
    runFrame();
    expect(go().hidden).toBe(true);
    expect(q('.os-suggest').hidden).toBe(true);
    expect(timers.filter((t) => !t.cancelled)).toHaveLength(1);
    clock += 1000;
    runTimers();
    runFrame();
    expect(go().textContent).toBe('볼 수 있는 날로 이동');
  });

  test('재생 100 프레임: 상태가 그대로면 제안은 두 번 이하로 구한다(밤과 한 해 넘겨 보기)', () => {
    mocks.obs = () => info('below', { altDeg: -20 });
    for (const [skyMsPerFrame, answer] of [
      [10_000, { kind: 'goTo', instant: new Date(T0.getTime() + 30 * 86_400_000), quality: 'good', withinDay: false }],
      [4 * 86_400_000 / 60, { kind: 'none' }],
    ] as const) {
      mocks.suggest = () => answer as Suggestion;
      mocks.suggestCalls = 0;
      click(btn('닫기'));
      store.setInstant(T0);
      screen.open();
      for (let i = 1; i <= 100; i++) {
        clock += 16;
        store.setInstant(new Date(T0.getTime() + i * skyMsPerFrame));
        runFrame();
      }
      expect(mocks.suggestCalls, JSON.stringify(answer)).toBeLessThanOrEqual(2);
      expect(mocks.suggestCalls).toBeGreaterThanOrEqual(1);
    }
  });

  test('성질: 아무 순간으로 200번 뛰어도, 보이는 단추는 순간을 앞으로만 옮기고 상태를 나쁘게 하지 않는다(대상 셋)', () => {
    // 가짜 하늘: 대상마다 주기와 위상이 다른 상태의 띠. suggest 는 그 띠에서 처음 good(없으면 ok)인 순간을 찾는다(1분 단위).
    const RANK: Record<Observability, number> = { below: 0, tooBright: 1, ok: 2, good: 3 };
    const MIN = 60_000;
    const model: Record<string, { periodMin: number; phaseMin: number }> = {
      saturn: { periodMin: 1440, phaseMin: 0 },
      albireo: { periodMin: 1436, phaseMin: 300 },
      andromeda: { periodMin: 7 * 1440, phaseMin: 2000 },
    };
    const stateAt = (id: string, ms: number): Observability => {
      const m = model[id];
      const x = (((Math.floor(ms / MIN) + m.phaseMin) % m.periodMin) + m.periodMin) % m.periodMin / m.periodMin;
      return x < 0.4 ? 'below' : x < 0.55 ? 'tooBright' : x < 0.7 ? 'ok' : x < 0.9 ? 'good' : 'ok';
    };
    mocks.obs = (id) => info(stateAt(id, store.get().instant.getTime()), { altDeg: 30 });
    let current = '';
    mocks.suggest = (id) => {
      current = id;
      const from = Math.ceil(store.get().instant.getTime() / MIN) * MIN;
      if (stateAt(id, store.get().instant.getTime()) === 'good') return null;
      for (const want of ['good', 'ok'] as const) {
        for (let ms = from; ms < from + 14 * 1440 * MIN; ms += MIN) {
          const st = stateAt(id, ms);
          if (st === want || (want === 'ok' && st === 'good')) {
            return { kind: 'goTo', instant: new Date(ms), quality: want, withinDay: ms - from <= 1440 * MIN };
          }
        }
      }
      return { kind: 'none' };
    };
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    let pressed = 0;
    for (const id of Object.keys(model)) {
      click(btn('닫기'));
      store.setTarget(id);
      store.setInstant(T0);
      screen.open();
      for (let k = 0; k < 200; k++) {
        clock += 1500;
        const jumpMs = Math.round((rand() - 0.5) * 2 * 20 * 86_400_000);
        store.setInstant(new Date(store.get().instant.getTime() + jumpMs));
        runFrame();
        if (go().hidden) continue;
        const before = store.get().instant.getTime();
        const stateBefore = stateAt(id, before);
        onGoTo.mockClear();
        click(go());
        const dest = onGoTo.mock.calls[0][0] as Date;
        pressed++;
        expect(dest.getTime(), `${id} #${k}`).toBeGreaterThan(before);
        expect(RANK[stateAt(id, dest.getTime())], `${id} #${k}`).toBeGreaterThanOrEqual(RANK[stateBefore]);
        // 단추의 "오늘 안" 말은 갈 곳까지의 거리와 맞다
        const within = dest.getTime() - before <= 1440 * MIN;
        if (within) expect(go().textContent).not.toMatch(/날로 이동$/);
        else expect(go().textContent).toMatch(/날로 이동$/);
      }
    }
    expect(current).not.toBe('');
    expect(pressed).toBeGreaterThan(100);
  });
});

describe('해 가까이: 진짜 하늘 (전체 검토 고침 2)', () => {
  test('서울 2026-12-20 12:00 KST 의 수성(해에서 7.09°): 그리지 않고 해 경고만, 상태 문장이 없다', () => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ targetId: 'mercury' });
    store.setInstant(new Date('2026-12-20T03:00:00Z'));
    screen.open();
    expect(drawn).toHaveLength(0);
    expect(q('.os-warn').hidden).toBe(false);
    expect(q('.os-warn').textContent).toBe(SUN_WARNING);
    expect(q('.os-state').hidden).toBe(true);
    expect(q('.os-state-ok').hidden).toBe(true);
    expect(root().textContent).not.toContain(STATE_TEXT.tooBright);
    // 장비를 바꿔도(쌍안경 15°) 7° 는 가깝다
    store.setEquipment(BINO);
    runFrame();
    expect(drawn).toHaveLength(0);
    expect(q('.os-warn').hidden).toBe(false);
  });
});

describe('쉬운 설명의 근거와 확대 (전체 검토 고침 3·4)', () => {
  const chip = () => q('.os-easy').querySelector('.os-row-basis');
  const zoomNote = () => q('.os-zoom-note');
  const rebuild = (eq: Equipment) => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ equipment: eq });
    screen.open();
  };
  test.each([
    ['70AZ 20mm(동봉 접안렌즈, 겉보기 시야 가정)', SCOPE_70, '가정'],
    ['70AZ X-Cel 9mm(시야 조리개 식)', { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'xcel-lx-9mm' } as Equipment, '근사'],
    ['쌍안경(제조사 시야)', BINO, '근사'],
  ])('"달 N개쯤"에는 근거가 붙는다: %s → %s', (_n, eq, want) => {
    rebuild(eq);
    expect(chip()!.textContent).toBe(want);
    expect(q('.os-easy').textContent).toBe(`${q('.os-easy-text').textContent} ${want}`);
  });
  test('맨눈의 쉬운 설명에는 수가 없어 근거도 없다', () => {
    rebuild(NAKED_EYE);
    expect(chip()).toBeNull();
  });
  test('확대 1/4/16: 시야를 말하는 문장은 그대로(장비의 시야)이고, 확대하면 화면이 그 가운데를 몇 배 키운 것인지 한 문장을 덧붙인다', () => {
    rebuild(SCOPE_70);
    const base = '45배로 보고 있어. 보이는 하늘의 폭은 달 2개쯤이야.';
    expect(q('.os-easy-text').textContent).toBe(base);
    expect(zoomNote().hidden).toBe(true);
    click(btn('가까이 보기'));
    runFrame();
    expect(q('.os-easy-text').textContent).toBe(base);
    expect(zoomNote().hidden).toBe(false);
    expect(zoomNote().textContent).toBe('지금 화면은 그 가운데를 4배 키운 거야.');
    click(q('.os-zoom-btn'));
    runFrame();
    expect(zoomNote().textContent).toBe('지금 화면은 그 가운데를 16배 키운 거야.');
    click(q('.os-zoom-btn'));
    runFrame();
    expect(zoomNote().hidden).toBe(true);
    expect(q('.os-scroll').contains(zoomNote())).toBe(true);
    // 쉬운 설명 바로 다음 줄
    expect(q('.os-easy').nextElementSibling).toBe(zoomNote());
  });
});

describe('이중성: 잰 해 (R14, 전체 검토 고침 5)', () => {
  const yearNote = (y: number) => `별 사이의 거리는 ${y}년에 잰 값이야. 이 날짜에는 조금 달랐을 수 있어.`;
  const rowsNow = () => Object.fromEntries([...root().querySelectorAll('.os-row')].map((r) => [r.querySelector('.os-row-label')!.textContent!, { value: r.querySelector('.os-row-value')!.textContent!, basis: r.querySelector('.os-row-basis')!.textContent! }]));
  const noteItems = () => [...q('.os-notes').querySelectorAll('li')].map((li) => ({ text: li.firstChild!.textContent!, basis: li.querySelector('.os-row-basis')?.textContent ?? '' }));
  const openAt = (id: string, iso: string, eq: Equipment = NAKED_EYE, real = false, result?: DrawResult) => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ targetId: id, equipment: eq, ...(real ? { drawers: recordingRealDrawers() } : {}) });
    if (result) drawerResult = result;
    mocks.obs = () => info('good');
    mocks.suggest = () => null;
    mocks.clear = () => null;
    store.setInstant(new Date(iso));
    screen.open();
  };

  test('"별 사이 간격" 줄에 잰 해를 함께 쓴다: 알비레오 34.3″ (2025년에 잰 값)', () => {
    openAt('albireo', '2026-11-20T12:00:00Z');
    click(btn('수치 보기'));
    expect(rowsNow()['별 사이 간격']).toEqual({ value: '34.3″ (2025년에 잰 값)', basis: '출처 있음' });
    openAt('mizar', '2026-11-20T12:00:00Z');
    click(btn('수치 보기'));
    expect(rowsNow()['별 사이 간격'].value).toBe('716″ (2020년에 잰 값)'); // 가장 넓은 짝(Alcor)의 값과 그 해
  });

  test.each([
    ['2045-07-01T12:00:00Z', false], // 20년: 붙이지 않는다
    ['2046-07-01T12:00:00Z', true], // 21년
    ['2005-07-01T12:00:00Z', false],
    ['2004-07-01T12:00:00Z', true],
  ])('고른 날짜(%s)가 잰 해(2025)와 20년보다 멀면 안내에 한 문장(출처 있음) → %s', (iso, want) => {
    openAt('albireo', iso, NAKED_EYE, false, { notes: [{ text: 'B: 두 별로 갈라져 보여.', basis: 'derived' }], drew: true });
    const n = noteItems();
    if (want) expect(n.at(-1)).toEqual({ text: yearNote(2025), basis: '출처 있음' });
    else expect(n.map((x) => x.text)).not.toContain(yearNote(2025));
    expect(n[0].text).toBe('B: 두 별로 갈라져 보여.');
  });

  test('짝마다 잰 해가 다르면 고른 날짜에서 가장 먼 해를 말한다(거문고자리 엡실론 2011·2025)', () => {
    openAt('epsilon-lyrae', '2040-01-01T12:00:00Z', NAKED_EYE, false, { notes: [], drew: true });
    expect(noteItems().map((x) => x.text)).toContain(yearNote(2011));
    openAt('epsilon-lyrae', '1990-01-01T12:00:00Z', NAKED_EYE, false, { notes: [], drew: true });
    expect(noteItems().map((x) => x.text)).toContain(yearNote(2025));
  });

  test('그리지 않을 때(땅 아래, 해 가까이)와 이중성이 아닌 대상에는 붙이지 않는다', () => {
    openAt('albireo', '1990-01-01T12:00:00Z');
    mocks.obs = () => info('below', { altDeg: -10 });
    store.setInstant(new Date('1990-01-01T12:01:00Z'));
    runFrame();
    expect(q('.os-notes').textContent).not.toContain('잰 값이야');
    mocks.obs = () => info('ok', { sunAltDeg: 20, sunSeparationDeg: 3 });
    mocks.clear = () => null;
    store.setInstant(new Date('1990-01-01T12:02:00Z'));
    runFrame();
    expect(q('.os-notes').textContent).not.toContain('잰 값이야');
    openAt('pleiades', '1990-01-01T12:00:00Z');
    expect(q('.os-notes').textContent).not.toContain('잰 값이야');
  });

  test('낮의 알비레오(서울 1990-06-15 12:00): 그린 별이 없으면 보이지 않는 까닭 한 문장뿐, 잰 해의 문장은 없다 (재검토 N1)', () => {
    openAt('albireo', '1990-06-15T03:00:00Z', NAKED_EYE, true);
    mocks.obs = () => info('tooBright', { sunAltDeg: 60, sunSeparationDeg: 90 });
    store.setInstant(new Date('1990-06-15T03:01:00Z'));
    runFrame();
    expect(realDrew).toBe(false);
    expect(noteItems()).toEqual([{ text: '하늘이 밝아서 안 보여.', basis: '가정' }]);
  });

  test('진짜 그리기 전부(이중성 5 × 장비 12 × 확대 3 × 하늘 2, 1990년): 안내는 다섯 줄 이하, 잰 해의 문장은 짝을 그렸을 때만 있고, 8등급 안내와 "하늘이 밝아서" 문장은 빠지지 않는다', () => {
    const doubles = TARGETS.filter((t) => t.double);
    expect(doubles).toHaveLength(5);
    let six = 0;
    let undrawn = 0;
    for (const t of doubles) {
      for (const eq of allEquipment()) {
        for (const sunAltDeg of [-40, -3]) {
          openAt(t.id, '1990-01-01T12:00:00Z', eq, true);
          mocks.obs = () => info('good', { sunAltDeg });
          for (const z of [1, 4, 16] as const) {
            if (z !== 1) click(q('.os-zoom-btn'));
            store.setInstant(new Date(`1990-01-01T12:0${z === 1 ? 1 : z === 4 ? 2 : 3}:00Z`));
            runFrame();
            expect(drawn.at(-1)!.frame.zoom).toBe(z);
            const raw = realNotes;
            const shownNotes = noteItems().map((x) => x.text);
            const label = `${t.id} ${JSON.stringify(eq)} z${z} sun${sunAltDeg}`;
            expect(shownNotes.length, label).toBeLessThanOrEqual(5);
            if (raw.length === 5) six++;
            if (realDrew === false) undrawn++;
            const far = Math.max(...t.double!.components.map((c) => Math.abs(1990 - c.epochYear)));
            expect(far).toBeGreaterThan(20);
            expect(realDrew, label).toBeTypeOf('boolean');
            expect(shownNotes.some((x) => x.endsWith('잰 값이야. 이 날짜에는 조금 달랐을 수 있어.')), label).toBe(realDrew === true);
            if (!realDrew) expect(shownNotes, label).toEqual(raw.map((n) => n.text));
            for (const keep of raw.filter((n) => n.text.startsWith('이 화면의 별은') || n.text.startsWith('하늘이 밝아서') || n.text.startsWith('이 장비로는') || n.text.startsWith('맨눈으로는'))) {
              expect(shownNotes, label).toContain(keep.text);
            }
          }
        }
      }
    }
    expect(six).toBeGreaterThan(0); // 다섯 줄이 꽉 찬 경우를 실제로 지났다
    expect(undrawn).toBeGreaterThan(0); // 아무것도 그리지 않은 경우(맨눈, 해 −3°)도 지났다
  });
});

describe('배치를 다시 재는 때 (전체 검토 고침 8)', () => {
  const MEASURE = { availW: 344, availH: 408, fixedRowsH: 106, warnH: 0, guidanceH: 0, wide: false };
  function buildCounting() {
    let n = 0;
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ extra: { measure: () => (n++, MEASURE) } });
    return () => n;
  }
  test('안내가 그대로인 순간 100번: 다시 재지 않는다', () => {
    const count = buildCounting();
    mocks.obs = () => info('good');
    screen.open();
    const n0 = count();
    expect(n0).toBeGreaterThanOrEqual(1);
    for (let i = 1; i <= 100; i++) {
      store.setInstant(new Date(T0.getTime() + i * 10_000));
      runFrame();
    }
    expect(drawn.length).toBeGreaterThanOrEqual(100);
    expect(count()).toBe(n0);
  });
  test('안내가 보이거나 글이 바뀌면, 수치를 열면, 창 크기가 바뀌면, 장비 이름이 바뀌면 다시 잰다', () => {
    const count = buildCounting();
    mocks.obs = () => info('good');
    screen.open();
    let n = count();
    mocks.obs = () => info('below', { altDeg: -10 });
    mocks.suggest = () => ({ kind: 'none' });
    store.setInstant(new Date(T0.getTime() + 60_000));
    runFrame();
    expect(count()).toBe(++n); // 안내 칸이 나타났다
    store.setInstant(new Date(T0.getTime() + 120_000));
    runFrame();
    expect(count()).toBe(n); // 그대로
    click(btn('수치 보기'));
    expect(count()).toBe(++n);
    window.dispatchEvent(new Event('resize'));
    runFrame();
    expect(count()).toBe(++n);
    store.setEquipment(SCOPE_70);
    runFrame();
    expect(count()).toBe(++n);
    mocks.obs = () => info('ok', { sunAltDeg: 20, sunSeparationDeg: 3 });
    mocks.clear = () => null;
    store.setInstant(new Date(T0.getTime() + 180_000));
    runFrame();
    expect(count()).toBe(++n); // 해 경고
  });
  test('재지 못했으면(null) 다음 그리기에서 다시 재 본다', () => {
    let ok = false;
    let n = 0;
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ extra: { measure: () => (n++, ok ? MEASURE : null) } });
    mocks.obs = () => info('good');
    screen.open();
    ok = true;
    store.setInstant(new Date(T0.getTime() + 60_000));
    runFrame();
    expect(n).toBe(2);
    expect(root().style.getPropertyValue('--os-side')).not.toBe('');
  });
});

describe('아주 낮은 가로 화면 (전체 검토 고침 9)', () => {
  test('본문 높이 < 200 의 전체 스크롤에서는 .os-short 를 달고(이름 줄은 붙지 않는다), 근사 표시의 높이를 변수로 준다', () => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    let m = { availW: 552, availH: 138, fixedRowsH: 110, warnH: 41, guidanceH: 44, wide: true };
    build({ extra: { measure: () => m } });
    mocks.obs = () => info('ok', { sunAltDeg: 30, sunSeparationDeg: 3 });
    mocks.clear = () => null;
    screen.open();
    expect(root().classList.contains('os-tight')).toBe(true);
    expect(root().classList.contains('os-short')).toBe(true);
    expect(root().style.getPropertyValue('--os-approx-h')).toMatch(/px$/);
    m = { ...m, availW: 624, availH: 228 };
    window.dispatchEvent(new Event('resize'));
    runFrame();
    expect(root().classList.contains('os-short')).toBe(false);
  });
});

describe('안내를 역할로 줄인다 (재검토 N4)', () => {
  const noteItems = () => [...q('.os-notes').querySelectorAll('li')].map((li) => ({ text: li.firstChild!.textContent! }));
  const n = (role: NoteRole, text = role): Note => ({ text, role });
  const extra: Note = { text: 'YEAR', basis: 'cited', role: 'other' };
  const texts = (a: Note[]) => a.map((x) => x.text);
  test('자리가 있으면 빼지 않는다', () => {
    expect(texts(withScreenNote([n('tier'), n('hint')], extra))).toEqual(['tier', 'hint', 'YEAR']);
  });
  test.each([
    [['visibility', 'tier', 'size', 'catalogue', 'hint'], 'hint'],
    [['tier', 'enlarged', 'cited-extra', 'size', 'catalogue'], 'cited-extra'],
    [['tier', 'offscreen', 'enlarged', 'size', 'catalogue'], 'enlarged'],
    [['tier', 'tier', 'offscreen', 'size', 'catalogue'], 'offscreen'],
    [['tier', 'tier', 'tier', 'size', 'catalogue'], 'size'],
  ] as const)('정해진 순서(hint → cited-extra → enlarged → offscreen → size): %j 에서 %s 를 뺀다', (roles, dropped) => {
    const out = withScreenNote(roles.map((r) => n(r)), extra);
    expect(out).toHaveLength(5);
    expect(texts(out)).not.toContain(dropped);
    expect(texts(out).at(-1)).toBe('YEAR');
  });
  test('뺄 것이 없으면(보호된 역할만) 여섯 줄을 보인다: 보이지 않는 까닭, 8등급 안내, 단계 문장, 그 밖은 빼지 않는다', () => {
    const roles = ['visibility', 'catalogue', 'tier', 'other', 'tier'] as const;
    const out = withScreenNote(roles.map((r) => n(r)), extra);
    expect(texts(out)).toEqual([...roles, 'YEAR']);
  });
  test('역할이 없는 안내(옛 그리기)는 보호한다', () => {
    const out = withScreenNote([{ text: 'a' }, { text: 'b' }, { text: 'c' }, { text: 'd' }, { text: 'e' }], extra);
    expect(out).toHaveLength(6);
  });

  test('진짜 그리기 전부(대상 29 × 장비 12 × 확대 1·16 × {밤, 낮, 1900, 2100}): 안내마다 역할이 있고, 다섯 줄 이하(보호된 것만 남으면 여섯), 보호된 안내는 빠지지 않고, 잰 해의 문장은 이중성을 그렸고 20년보다 멀 때만', () => {
    const SKIES = [
      { iso: '2026-11-21T12:00:00Z', sun: -40 },
      { iso: '2026-11-21T03:00:00Z', sun: 30 },
      { iso: '1900-03-01T12:00:00Z', sun: -40 },
      { iso: '2100-03-01T12:00:00Z', sun: -40 },
    ];
    const PROTECTED: NoteRole[] = ['visibility', 'catalogue', 'tier', 'other'];
    const yearOf = (iso: string) => Number(iso.slice(0, 4));
    let cases = 0;
    let withYear = 0;
    let dropped = 0;
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ drawers: recordingRealDrawers() });
    mocks.suggest = () => null;
    mocks.clear = () => null;
    screen.open();
    for (const t of TARGETS) {
      for (const eq of allEquipment()) {
        store.setTarget(t.id);
        store.setEquipment(eq);
        for (const sky of SKIES) {
          mocks.obs = () => info('good', { sunAltDeg: sky.sun, sunSeparationDeg: 120 });
          for (const z of [1, 16] as const) {
            if (z === 16) { click(q('.os-zoom-btn')); click(q('.os-zoom-btn')); }
            store.setInstant(new Date(new Date(sky.iso).getTime() + cases * 1000));
            runFrame();
            const label = `${t.id} ${JSON.stringify(eq)} ${sky.iso} z${z}`;
            expect(drawn.at(-1)!.frame.zoom, label).toBe(z);
            const raw = realNotes;
            for (const r of raw) expect(r.role, `${label}: ${r.text}`).toBeDefined();
            const shownTexts = noteItems().map((x) => x.text);
            const far = t.double ? Math.max(...t.double.components.map((c) => Math.abs(yearOf(sky.iso) - c.epochYear))) > 20 : false;
            const wantYear = !!t.double && realDrew === true && far;
            const hasYear = shownTexts.some((x) => x.endsWith('잰 값이야. 이 날짜에는 조금 달랐을 수 있어.'));
            expect(hasYear, label).toBe(wantYear);
            for (const r of raw.filter((x) => PROTECTED.includes(x.role!))) expect(shownTexts, label).toContain(r.text);
            if (shownTexts.length > 5) expect(raw.every((x) => PROTECTED.includes(x.role!)), label).toBe(true);
            if (hasYear) withYear++;
            dropped += raw.length + (hasYear ? 1 : 0) - shownTexts.length;
            if (z === 16) click(q('.os-zoom-btn'));
            cases++;
          }
        }
      }
    }
    expect(cases).toBe(29 * 12 * 4 * 2);
    expect(withYear).toBeGreaterThan(0);
    expect(dropped).toBeGreaterThan(0); // 줄인 경우를 실제로 지났다
  }, 120_000);
});

describe('해 가까이와 아님이 오가도 1초에 한 번까지 (재검토 N2)', () => {
  test('600 프레임 동안 해 가까이 판정이 5 프레임마다 바뀌어도 제안 계산은 ceil(실제 초) + 2 번 이하', () => {
    let tick = 0;
    mocks.obs = () => (Math.floor(tick / 5) % 2 === 0 ? info('ok', { sunAltDeg: 0.5, sunSeparationDeg: 5 }) : info('tooBright', { sunAltDeg: -0.5, sunSeparationDeg: 50 }));
    mocks.suggest = () => ({ kind: 'goTo', instant: new Date(T0.getTime() - 1), quality: 'good', withinDay: true }); // 늘 지난 답: 매번 다시 구하고 싶게
    mocks.clear = () => null;
    screen.open();
    const start = clock;
    for (tick = 1; tick <= 600; tick++) {
      clock += 16;
      store.setInstant(new Date(T0.getTime() + tick * 20_000));
      runFrame();
    }
    const calls = mocks.suggestCalls + mocks.clearCalls.length;
    expect(calls).toBeLessThanOrEqual(Math.ceil((clock - start) / 1000) + 2);
    expect(calls).toBeGreaterThanOrEqual(2);
  });
  test('장비를 바꾸면(사용자) 기다리지 않고 바로 다시 구한다', () => {
    mocks.obs = () => info('ok', { sunAltDeg: 10, sunSeparationDeg: 10 });
    mocks.clear = () => null;
    screen.open();
    const n = mocks.clearCalls.length;
    store.setEquipment(BINO);
    runFrame();
    expect(mocks.clearCalls.length).toBe(n + 1);
  });
});

describe('관측 화면의 창구 (4단계 작업 9)', () => {
  test('open({ zoom: 16 }) 으로 열면 16배로 그리고, 인자가 없으면 1배', () => {
    screen.open({ zoom: 16 });
    expect(drawn.at(-1)!.frame.zoom).toBe(16);
    expect(q('.os-zoom').textContent).toBe('확대 16배');
    expect(q('.os-zoom-btn').textContent).toBe('실제 크기로'); // 16배일 때의 단추 글(누르면 1배)
    screen.close();
    screen.open();
    expect(drawn.at(-1)!.frame.zoom).toBe(1);
  });
  test('open({ zoom: 4 }) 뒤 장비를 바꾸면 지금처럼 1배로 돌아간다', () => {
    screen.open({ zoom: 4 });
    expect(drawn.at(-1)!.frame.zoom).toBe(4);
    store.setEquipment(BINO);
    runFrame();
    expect(drawn.at(-1)!.frame.zoom).toBe(1);
  });
  test('snapshot: 닫혀 있으면 null, 그린 뒤에는 그 조건·확대·drew', () => {
    expect(screen.snapshot()).toBeNull();
    drawerResult = { notes: [], drew: true };
    mocks.obs = () => info('good');
    screen.open({ zoom: 4 });
    const s = screen.snapshot()!;
    expect(s).toEqual({ conditions: { place: SEOUL, instant: T0, equipment: NAKED_EYE, targetId: 'saturn' }, zoom: 4, drew: true });
    expect(s.conditions.instant).not.toBe(store.get().instant); // 사본
    screen.close();
    expect(screen.snapshot()).toBeNull();
  });
  test('snapshot: 순간을 바꾼 직후(다음 프레임 전)에는 null, 그린 뒤에는 새 순간', () => {
    mocks.obs = () => info('good');
    screen.open();
    expect(screen.snapshot()).not.toBeNull();
    const later = new Date(T0.getTime() + 60_000);
    store.setInstant(later);
    expect(screen.snapshot()).toBeNull();
    runFrame();
    expect(screen.snapshot()!.conditions.instant.getTime()).toBe(later.getTime());
  });
  test('snapshot: 확대를 바꾼 직후에는 null, 장비를 바꾼 직후에도 null', () => {
    screen.open();
    click(btn('가까이 보기'));
    expect(screen.snapshot()).toBeNull();
    runFrame();
    expect(screen.snapshot()!.zoom).toBe(4);
    store.setEquipment(BINO);
    expect(screen.snapshot()).toBeNull();
    runFrame();
    expect(screen.snapshot()).toMatchObject({ zoom: 1, conditions: { equipment: BINO } });
  });
  test('snapshot 의 순간을 바꿔도 저장소와 다음 snapshot 은 그대로다', () => {
    screen.open();
    const s = screen.snapshot()!;
    s.conditions.instant.setTime(0);
    expect(store.get().instant.getTime()).toBe(T0.getTime());
    expect(screen.snapshot()!.conditions.instant.getTime()).toBe(T0.getTime());
  });
  test('그릴 수 없을 때(지평선 아래)는 drew 가 거짓', () => {
    drawerResult = { notes: [], drew: true };
    mocks.obs = () => info('below', { altDeg: -20 });
    mocks.suggest = () => null; // 제안은 이 시험의 일이 아니다
    screen.open();
    expect(drawn).toHaveLength(0);
    expect(screen.snapshot()!.drew).toBe(false);
  });
  test('onRendered: 그릴 때마다 한 번, snapshot 과 같은 모양. 닫혀 있으면 불리지 않는다', () => {
    const seen: unknown[] = [];
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ extra: { onRendered: (s) => seen.push(s) } });
    drawerResult = { notes: [], drew: true };
    mocks.obs = () => info('good');
    screen.open({ zoom: 16 });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual(screen.snapshot());
    expect(seen[0]).toEqual({ conditions: { place: SEOUL, instant: T0, equipment: NAKED_EYE, targetId: 'saturn' }, zoom: 16, drew: true });
    store.setInstant(new Date(T0.getTime() + 60_000));
    store.setInstant(new Date(T0.getTime() + 120_000));
    expect(seen).toHaveLength(1); // 프레임 전에는 그리지 않았다
    runFrame();
    expect(seen).toHaveLength(2);
    expect(seen[1]).toEqual(screen.snapshot());
    screen.close();
    store.setInstant(new Date(T0.getTime() + 180_000));
    runFrame();
    expect(seen).toHaveLength(2);
  });
  test('setHint: 근사 표시 바로 아래 줄에 보이고, 다시 그려도 남고, null 이면 숨고, 닫으면 지워진다', () => {
    screen.open();
    const hint = () => root().querySelector<HTMLElement>('.os-hint')!;
    expect(hint()).toBeTruthy();
    expect(hint().hidden).toBe(true);
    expect(hint().parentElement).toBe(q('.os-approx')); // 근사 표시 줄 안, 글 바로 아래
    expect(hint().previousElementSibling!.textContent).toBe(APPROX_LABEL);
    expect(q('.os-approx').textContent).toBe(APPROX_LABEL); // 비어 있으면 근사 표시 글만
    screen.setHint('<b>토성</b>을 4배로 봐');
    expect(hint().hidden).toBe(false);
    expect(hint().textContent).toBe('<b>토성</b>을 4배로 봐'); // 글로만 넣는다
    expect(hint().children).toHaveLength(0);
    store.setInstant(new Date(T0.getTime() + 60_000));
    runFrame();
    expect(hint().textContent).toBe('<b>토성</b>을 4배로 봐');
    expect(hint().hidden).toBe(false);
    screen.setHint(null);
    expect(hint().hidden).toBe(true);
    screen.setHint('다음에 할 일');
    screen.setHint('');
    expect(hint().hidden).toBe(true);
    screen.setHint('다음에 할 일');
    screen.close();
    expect(hint().hidden).toBe(true);
    expect(hint().textContent).toBe('');
    screen.open();
    expect(hint().hidden).toBe(true);
  });
  test('setHint: 같은 글이면 다시 그리기를 예약하지 않는다(onRendered 에서 불러도 돌고 돌지 않는다)', () => {
    let renders = 0;
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ extra: { onRendered: () => { renders++; screen.setHint('같은 글'); } } });
    screen.open();
    runFrame();
    runFrame();
    runFrame();
    expect(pendingFrames()).toBe(0);
    expect(renders).toBeLessThanOrEqual(2);
  });
  test('setHint: 배치 함수가 받는 고정 줄 높이에 든다(진짜 재기)', () => {
    const H = 20;
    const proto = HTMLElement.prototype;
    const saved = ['offsetHeight', 'clientWidth', 'clientHeight'].map((k) => [k, Object.getOwnPropertyDescriptor(proto, k)] as const);
    // 근사 표시 줄(.os-approx)은 진짜 배치처럼 안에 든 줄들의 높이를 더한 값이다.
    Object.defineProperty(proto, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement): number {
        if (this.hidden) return 0;
        if (this.classList.contains('os-approx')) return [...this.children].reduce((a, c) => a + (c as HTMLElement).offsetHeight, 0);
        return H;
      },
    });
    Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => 400 });
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 700 });
    try {
      const seen: number[] = [];
      screen.destroy(); overlays.destroy(); document.body.replaceChildren();
      build({ extra: { layout: (i) => (seen.push(i.fixedRowsH), { side: 300, tight: false, sideBySide: false }) } });
      screen.open();
      const without = seen.at(-1)!;
      expect(without).toBeGreaterThan(0);
      screen.setHint('다음에 할 일');
      runFrame();
      const withHint = seen.at(-1)!;
      expect(withHint).toBeGreaterThan(without);
      expect(withHint - without).toBeGreaterThanOrEqual(H);
      screen.setHint(null);
      runFrame();
      expect(seen.at(-1)).toBe(without);
    } finally {
      for (const [k, d] of saved) {
        if (d) Object.defineProperty(proto, k, d);
        else delete (proto as unknown as Record<string, unknown>)[k];
      }
    }
  });
  describe('고침 1', () => {
    test('onRendered 가 처음 그리는 중에 닫으면 open 은 거기서 멈춘다: 3D 는 켜져 있고, 듣는 것이 남지 않고, 다시 열 수 있다', () => {
      let closeOnRender = true;
      let renders = 0;
      screen.destroy(); overlays.destroy(); document.body.replaceChildren();
      const added: string[] = [];
      const removed: string[] = [];
      const add = vi.spyOn(window, 'addEventListener').mockImplementation(function (this: Window, type: string) { added.push(type); } as never);
      const remove = vi.spyOn(window, 'removeEventListener').mockImplementation(function (this: Window, type: string) { removed.push(type); } as never);
      try {
        build({ extra: { onRendered: () => { renders++; if (closeOnRender) screen.close(); } } });
        screen.open();
        expect(renders).toBe(1);
        expect(screen.isOpen()).toBe(false);
        expect(root().hidden).toBe(true);
        expect(overlays.isOpen('observe-screen')).toBe(false);
        expect(sceneActive.includes(false) ? sceneActive.at(-1) : true).toBe(true);
        expect(added.filter((t) => t === 'resize')).toHaveLength(0); // 크기 감시를 시작하지 않았다(남은 듣는 함수가 없다)
        expect(pendingFrames()).toBe(0);
        expect(screen.snapshot()).toBeNull();
        closeOnRender = false;
        screen.open();
        expect(screen.isOpen()).toBe(true);
        expect(overlays.isOpen('observe-screen')).toBe(true);
        expect(sceneActive.at(-1)).toBe(false);
        expect(screen.snapshot()).not.toBeNull();
      } finally {
        add.mockRestore();
        remove.mockRestore();
      }
    });
    test('onRendered 가 순간을 바꿔도 곧바로 돌지 않는다(다음 프레임에 한 번)', () => {
      let renders = 0;
      screen.destroy(); overlays.destroy(); document.body.replaceChildren();
      build({ extra: { onRendered: () => { renders++; store.setInstant(new Date(store.get().instant.getTime() + 60_000)); } } });
      mocks.obs = () => info('good');
      screen.open();
      expect(renders).toBe(1);
      expect(pendingFrames()).toBe(1);
      runFrame();
      expect(renders).toBe(2);
    });
    test('snapshot 의 장소를 바꿔도 저장소와 장소 목록은 그대로다', () => {
      screen.open();
      const lat = SEOUL.latDeg;
      const s = screen.snapshot()!;
      s.conditions.place.latDeg = 0;
      expect(store.get().place.latDeg).toBe(lat);
      expect(PLACES.find((p) => p.id === 'seoul')!.latDeg).toBe(lat);
      expect(screen.snapshot()!.conditions.place.latDeg).toBe(lat);
    });
    test('onRendered 로 받은 장소를 바꿔도 저장소는 그대로다', () => {
      const seen: Array<{ conditions: { place: { latDeg: number } } }> = [];
      screen.destroy(); overlays.destroy(); document.body.replaceChildren();
      build({ extra: { onRendered: (s) => seen.push(s) } });
      screen.open();
      seen[0].conditions.place.latDeg = 0;
      expect(store.get().place.latDeg).toBe(SEOUL.latDeg);
    });
    test('안내 한 줄은 읽어 주는 줄이다(aria-live polite)', () => {
      expect(root().querySelector('.os-hint')!.getAttribute('aria-live')).toBe('polite');
    });
  });
});

describe('도감에 기록', () => {
  const REC = '도감에 기록';
  const HINT = '보일 때 기록할 수 있어.';
  const FULL = '도감이 가득 찼어. 내보낸 뒤 오래된 기록을 지워 줘.';
  let onRecord: ReturnType<typeof vi.fn<(s: import('./observe-screen').ObserveSnapshot) => SaveResult>>;
  const withRecord = (result: SaveResult = { ok: true }): void => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    onRecord = vi.fn<(s: import('./observe-screen').ObserveSnapshot) => SaveResult>(() => result);
    build({ extra: { onRecord } });
    mocks.obs = () => info('good');
    drawerResult = { notes: [], drew: true };
  };
  const recBtn = () => btn(REC);
  const disabled = () => recBtn().getAttribute('aria-disabled') === 'true';
  const status = () => q('.os-record-status').textContent ?? '';
  const hintEl = () => q('.os-record-hint');

  test('onRecord 가 없으면 단추가 없다', () => {
    screen.open();
    expect(btn(REC)).toBeUndefined();
    expect(root().querySelector('.os-record-hint')).toBeNull();
  });
  test('단추는 버튼 줄에 있고 ctl-btn 이다', () => {
    withRecord();
    screen.open();
    expect(recBtn().parentElement).toBe(q('.os-buttons'));
    expect(recBtn().classList.contains('ctl-btn')).toBe(true);
  });
  test('그렸으면 켜져 있고 안내는 숨는다', () => {
    withRecord();
    screen.open();
    expect(disabled()).toBe(false);
    expect(recBtn().hasAttribute('aria-describedby')).toBe(false);
    expect(hintEl().hidden).toBe(true);
  });
  test('조건을 바꾼 직후(다시 그리기 전)에는 꺼지고 안내가 aria-describedby 로 이어진다', () => {
    withRecord();
    screen.open();
    store.setInstant(new Date(T0.getTime() + 3600_000));
    expect(disabled()).toBe(true);
    expect(hintEl().hidden).toBe(false);
    expect(hintEl().textContent).toBe(HINT);
    expect(recBtn().getAttribute('aria-describedby')).toBe(hintEl().id);
    expect(hintEl().id).not.toBe('');
    click(recBtn());
    expect(onRecord).not.toHaveBeenCalled();
    runFrame();
    expect(disabled()).toBe(false);
    expect(hintEl().hidden).toBe(true);
  });
  test('확대를 바꾼 직후에도 꺼졌다가 그린 뒤 켜진다', () => {
    withRecord();
    screen.open();
    click(btn('가까이 보기'));
    expect(disabled()).toBe(true);
    runFrame();
    expect(disabled()).toBe(false);
  });
  /** 진짜 막힘 경로: 판정을 바꾸지 않고(mocks.obs = null) 진짜 그리는 함수와 진짜 renderEyepiece 를 쓴다. */
  const realBlocked = (id: string, iso: string): void => {
    withRecord();
    mocks.obs = null;
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    onRecord = vi.fn<(s: import('./observe-screen').ObserveSnapshot) => SaveResult>(() => ({ ok: true }));
    build({ targetId: id, drawers: recordingRealDrawers(), extra: { onRecord } });
    mocks.obs = null;
    store.setInstant(new Date(iso));
  };
  test('지평선 아래(진짜 막힘 경로)에서는 꺼진다: 그리는 함수는 불리지 않는다', () => {
    realBlocked('saturn', '2026-11-22T21:00:00Z'); // 서울 06:00: 토성은 져 있다
    screen.open();
    expect(drawn).toHaveLength(0);
    expect(screen.snapshot()!.drew).toBe(false);
    expect(disabled()).toBe(true);
    expect(hintEl().textContent).toBe(HINT);
    expect(hintEl().hidden).toBe(false);
    click(recBtn());
    expect(onRecord).not.toHaveBeenCalled();
  });
  test('해 가까이(진짜 막힘 경로: 수성, 2026-12-20T03:00Z)에서는 꺼진다', () => {
    realBlocked('mercury', '2026-12-20T03:00:00Z');
    mocks.clear = () => null;
    screen.open();
    expect(drawn).toHaveLength(0);
    expect(disabled()).toBe(true);
    expect(recBtn().getAttribute('aria-describedby')).toBe(hintEl().id);
    click(recBtn());
    expect(onRecord).not.toHaveBeenCalled();
  });
  test('그리는 함수가 던지면(failed) 꺼지고 안내가 보인다', () => {
    withRecord();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      screen.destroy(); overlays.destroy(); document.body.replaceChildren();
      onRecord = vi.fn<(s: import('./observe-screen').ObserveSnapshot) => SaveResult>(() => ({ ok: true }));
      const throwing = Object.fromEntries(ALL_KINDS.map((k) => [k, () => { throw new Error('boom'); }])) as unknown as typeof DRAWERS;
      build({ drawers: throwing, extra: { onRecord } });
      mocks.obs = () => info('good');
      screen.open();
      expect(disabled()).toBe(true);
      expect(hintEl().hidden).toBe(false);
      click(recBtn());
      expect(onRecord).not.toHaveBeenCalled();
    } finally {
      err.mockRestore();
    }
  });
  test.each([
    ['그림판이 없다', () => null, { width: 300, height: 300 }],
    ['캔버스 크기가 0 이다', undefined, { width: 0, height: 0 }],
  ])('%s: 보이는 대상이어도 단추는 꺼지고 "보일 때" 안내는 나오지 않는다', (_n, ctxFn, sz) => {
    withRecord();
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    onRecord = vi.fn<(s: import('./observe-screen').ObserveSnapshot) => SaveResult>(() => ({ ok: true }));
    build({ extra: { onRecord, ...(ctxFn ? { createContext: ctxFn } : {}), canvasSize: () => sz } });
    mocks.obs = () => info('good');
    screen.open();
    expect(disabled()).toBe(true);
    expect(hintEl().hidden).toBe(true);
    expect(recBtn().hasAttribute('aria-describedby')).toBe(false);
    click(recBtn());
    expect(onRecord).not.toHaveBeenCalled();
  });
  test('"안 보여"(아무것도 그리지 못함)에서는 꺼진다', () => {
    withRecord();
    drawerResult = { notes: [], drew: false };
    screen.open();
    expect(disabled()).toBe(true);
    expect(recBtn().getAttribute('aria-describedby')).toBe(hintEl().id);
  });
  test('닫혀 있다 열면 처음부터 맞게 켜져 있다', () => {
    withRecord();
    screen.open();
    screen.close();
    screen.open();
    expect(disabled()).toBe(false);
  });
  test('누르면 마지막으로 그린 장면으로 onRecord 를 한 번 부르고 "도감에 기록했어!"', () => {
    withRecord();
    screen.open({ zoom: 4 });
    click(recBtn());
    expect(onRecord).toHaveBeenCalledTimes(1);
    expect(onRecord.mock.calls[0][0]).toEqual({ conditions: { place: SEOUL, instant: T0, equipment: NAKED_EYE, targetId: 'saturn' }, zoom: 4, drew: true });
    expect(status()).toBe('도감에 기록했어!');
  });
  test('알림은 role=status 줄이고 단추 줄 안에 있다', () => {
    withRecord();
    screen.open();
    const el = q('.os-record-status');
    expect(el.getAttribute('role')).toBe('status');
    expect(q('.os-buttons').contains(el)).toBe(true);
  });
  test.each([
    ['full' as const, FULL],
    ['storage' as const, '저장하지 못했어. 브라우저의 저장 공간을 확인해 줘.'],
    ['newer' as const, '더 새로운 앱의 도감이라 여기서는 기록할 수 없어.'],
  ])('실패 %s 는 해당 문장을 알리고, 다시 누르면 다시 시도한다', (reason, text) => {
    withRecord({ ok: false, reason });
    screen.open();
    click(recBtn());
    expect(status()).toBe(text);
    click(recBtn());
    expect(onRecord).toHaveBeenCalledTimes(2);
  });
  test('기록한 것을 도감에서 지우면 같은 장면에서 다시 누를 때 새로 기록한다(고칠 차례 B)', () => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    const ids = new Set<string>();
    const listeners = new Set<() => void>();
    const journal = {
      all: () => [...ids].map((id) => ({ id }) as unknown as import('../journal/record').JournalRecord),
      subscribe(l: () => void) {
        listeners.add(l);
        return () => void listeners.delete(l);
      },
    };
    let seq = 0;
    const rec = vi.fn((): SaveResult & { id?: string } => {
      const id = `o${++seq}`;
      ids.add(id);
      return { ok: true, id };
    });
    build({ extra: { onRecord: rec, journal } });
    mocks.obs = () => info('good');
    drawerResult = { notes: [], drew: true };
    screen.open();
    click(recBtn());
    expect(rec).toHaveBeenCalledTimes(1);
    expect(status()).toBe('도감에 기록했어!');
    ids.delete('o1');
    for (const l of [...listeners]) l();
    expect(status()).toBe(''); // "기록했어"는 더 맞지 않다
    click(recBtn());
    expect(rec).toHaveBeenCalledTimes(2);
    expect(ids.size).toBe(1);
    expect(status()).toBe('도감에 기록했어!');
    // 남아 있으면 전처럼 "방금 기록했어."
    click(recBtn());
    expect(rec).toHaveBeenCalledTimes(2);
    expect(status()).toBe('방금 기록했어.');
    screen.close();
    expect(listeners.size).toBe(0);
  });
  test('같은 장면에서 다시 누르면 "방금 기록했어."만 알리고 저장하지 않는다', () => {
    withRecord();
    screen.open();
    click(recBtn());
    click(recBtn());
    expect(onRecord).toHaveBeenCalledTimes(1);
    expect(status()).toBe('방금 기록했어.');
  });
  test('순간이나 확대가 바뀌고 다시 그린 뒤에는 다시 기록할 수 있다', () => {
    withRecord();
    screen.open();
    click(recBtn());
    store.setInstant(new Date(T0.getTime() + 60_000));
    runFrame();
    click(recBtn());
    expect(onRecord).toHaveBeenCalledTimes(2);
    expect(status()).toBe('도감에 기록했어!');
    click(btn('가까이 보기'));
    runFrame();
    click(recBtn());
    expect(onRecord).toHaveBeenCalledTimes(3);
  });
  test('순간을 바꿨다가 같은 값으로 돌아오면 같은 장면이다(값으로 비교)', () => {
    withRecord();
    screen.open();
    click(recBtn());
    store.setInstant(new Date(T0.getTime() + 60_000));
    runFrame();
    store.setInstant(new Date(T0.getTime()));
    runFrame();
    click(recBtn());
    expect(onRecord).toHaveBeenCalledTimes(1);
    expect(status()).toBe('방금 기록했어.');
  });
  test('장면이 바뀌면 지난 알림은 지워진다', () => {
    withRecord();
    screen.open();
    click(recBtn());
    store.setInstant(new Date(T0.getTime() + 60_000));
    runFrame();
    expect(status()).toBe('');
  });
  test('닫으면 알림이 지워지고, 다시 열면 같은 장면도 기록할 수 있다', () => {
    withRecord();
    screen.open();
    click(recBtn());
    screen.close();
    expect(status()).toBe('');
    screen.open();
    click(recBtn());
    expect(onRecord).toHaveBeenCalledTimes(2);
  });
  /** 알림 줄(또는 안내)이 보이면 관측창이 260, 아니면 300 이 되는 배치. 크기는 배치 결과(--os-side)에서 온다. */
  const shrinkingLayout = (): Partial<Parameters<typeof createObserveScreen>[0]> => ({
    canvasSize: undefined,
    measure: () => ({ availW: 344, availH: 408, fixedRowsH: 106, warnH: 0, guidanceH: 0, wide: false }),
    layout: () => {
      const st = !!root().querySelector('.os-record-status.has-text');
      const hint = !(root().querySelector('.os-record-hint') as HTMLElement).hidden;
      return { side: st || hint ? 260 : 300, tight: false, sideBySide: false };
    },
  });
  test('누른 뒤 알림 줄 때문에 배치가 바뀌면 다시 그리기가 예약되고 새 크기로 그린다', () => {
    withRecord();
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    onRecord = vi.fn<(s: import('./observe-screen').ObserveSnapshot) => SaveResult>(() => ({ ok: true }));
    build({ extra: { onRecord, ...shrinkingLayout() } });
    mocks.obs = () => info('good');
    drawerResult = { notes: [], drew: true };
    screen.open();
    runFrame();
    expect(q<HTMLCanvasElement>('canvas').style.width).toBe('300px');
    expect(pendingFrames()).toBe(0);
    click(recBtn());
    expect(pendingFrames()).toBe(1);
    runFrame();
    expect(q<HTMLCanvasElement>('canvas').style.width).toBe('260px');
    expect(root().style.getPropertyValue('--os-side')).toBe('260px');
  });
  test('drew 가 관측창 크기에 따라 달라져도 다시 그리기는 한 번만 이어지고 2 프레임 안에 멈춘다', () => {
    withRecord();
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    onRecord = vi.fn<(s: import('./observe-screen').ObserveSnapshot) => SaveResult>(() => ({ ok: true }));
    // 300 에서는 못 그리고(drew 거짓 → 안내가 보여 260), 260 에서는 그린다(안내가 사라져 300).
    const flip = Object.fromEntries(ALL_KINDS.map((k) => [k, (_c: CanvasRenderingContext2D, frame: ObserveFrame) => ({ notes: [], drew: frame.cx < 140 })])) as unknown as typeof DRAWERS;
    build({ drawers: flip, extra: { onRecord, ...shrinkingLayout() } });
    mocks.obs = () => info('good');
    screen.open();
    for (let i = 0; i < 2; i++) runFrame();
    expect(pendingFrames()).toBe(0);
  });
  test('단추 줄(그 안의 알림과 안내 포함)이 배치 함수의 고정 줄 높이에 든다', () => {
    const H = 20;
    const proto = HTMLElement.prototype;
    const saved = ['offsetHeight', 'clientWidth', 'clientHeight'].map((k) => [k, Object.getOwnPropertyDescriptor(proto, k)] as const);
    Object.defineProperty(proto, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement): number {
        if (this.hidden) return 0;
        if (this.classList.contains('os-approx')) return [...this.children].reduce((a, c) => a + (c as HTMLElement).offsetHeight, 0);
        if (this.classList.contains('os-record-status')) return this.classList.contains('has-text') ? H : 0; // 비어 있으면 자리를 차지하지 않는다(css)
        if (this.classList.contains('os-buttons')) return Math.max(H, [...this.children].filter((c) => (c as HTMLElement).classList.contains('os-record-hint') || (c as HTMLElement).classList.contains('os-record-status')).reduce((a, c) => a + (c as HTMLElement).offsetHeight, H));
        return H;
      },
    });
    Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => 400 });
    Object.defineProperty(proto, 'clientHeight', { configurable: true, get: () => 700 });
    try {
      const seen: number[] = [];
      screen.destroy(); overlays.destroy(); document.body.replaceChildren();
      onRecord = vi.fn(() => ({ ok: true }) as SaveResult);
      build({ extra: { onRecord, layout: (i) => (seen.push(i.fixedRowsH), { side: 300, tight: false, sideBySide: false }) } });
      mocks.obs = () => info('good');
      drawerResult = { notes: [], drew: true };
      screen.open();
      const enabled = seen.at(-1)!;
      drawerResult = { notes: [], drew: false }; // 꺼짐: 안내가 보인다
      store.setInstant(new Date(T0.getTime() + 60_000));
      runFrame();
      expect(seen.at(-1)!).toBeGreaterThan(enabled); // 안내 줄이 단추 줄 높이에 더해진다
      // 알림 줄도 단추 줄 높이에 든다(진짜 재기: screen 의 measureBox 가 offsetHeight 를 읽는다).
      drawerResult = { notes: [], drew: true };
      store.setInstant(new Date(T0.getTime() + 120_000));
      runFrame();
      const hintGone = seen.at(-1)!;
      click(btn('도감에 기록'));
      expect(seen.at(-1)!).toBeGreaterThan(hintGone);
    } finally {
      for (const [k, d] of saved) {
        if (d) Object.defineProperty(proto, k, d);
        else delete (proto as unknown as Record<string, unknown>)[k];
      }
    }
  });
});

describe('장비 비교 단추 (task 15A)', () => {
  const CMP = '장비 비교';
  let onCompareEquipment: ReturnType<typeof vi.fn<(s: import('./observe-screen').ObserveSnapshot) => void>>;
  const withCompare = (extra: Partial<Parameters<typeof createObserveScreen>[0]> = {}, o: { drew?: boolean } = {}): void => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    onCompareEquipment = vi.fn<(s: import('./observe-screen').ObserveSnapshot) => void>();
    build({ extra: { onCompareEquipment, ...extra } });
    mocks.obs = () => info('good');
    drawerResult = { notes: [], drew: o.drew ?? true };
  };
  const cmpBtn = () => btn(CMP);
  const disabled = () => cmpBtn().getAttribute('aria-disabled') === 'true';

  test('onCompareEquipment 가 없으면 단추가 없고 단추 줄은 그대로다', () => {
    screen.open();
    expect(btn(CMP)).toBeUndefined();
    expect(root().querySelector('.os-compare-btn')).toBeNull();
    expect([...q('.os-buttons').children].map((c) => c.textContent)).toEqual(['가까이 보기', '수치 보기', '다른 대상']);
  });
  test('있으면 단추 줄 안의 ctl-btn 이다', () => {
    withCompare();
    screen.open();
    expect(cmpBtn().parentElement).toBe(q('.os-buttons'));
    expect(cmpBtn().classList.contains('ctl-btn')).toBe(true);
  });
  test('그렸으면 켜진다', () => {
    withCompare();
    screen.open();
    expect(disabled()).toBe(false);
  });
  test('아무것도 그리지 못했어도(drew false) 켜진다', () => {
    withCompare({}, { drew: false });
    screen.open();
    expect(disabled()).toBe(false);
  });
  test('조건을 바꾼 직후(다시 그리기 전)에는 꺼지고 그린 뒤 켜진다', () => {
    withCompare();
    screen.open();
    store.setInstant(new Date(T0.getTime() + 3600_000));
    expect(disabled()).toBe(true);
    click(cmpBtn());
    expect(onCompareEquipment).not.toHaveBeenCalled();
    runFrame();
    expect(disabled()).toBe(false);
  });
  test('확대를 바꾼 직후에도 꺼졌다가 그린 뒤 켜진다', () => {
    withCompare();
    screen.open();
    click(btn('가까이 보기'));
    expect(disabled()).toBe(true);
    runFrame();
    expect(disabled()).toBe(false);
  });
  test('대상을 지우면 화면이 닫히고 단추를 눌러도 부르지 않는다', () => {
    withCompare();
    screen.open();
    store.setTarget(null);
    expect(screen.isOpen()).toBe(false);
    expect(screen.snapshot()).toBeNull();
    click(cmpBtn());
    expect(onCompareEquipment).not.toHaveBeenCalled();
  });
  test('누르면 마지막으로 그린 장면(snapshot)으로 한 번 부른다', () => {
    withCompare();
    screen.open({ zoom: 4 });
    click(cmpBtn());
    expect(onCompareEquipment).toHaveBeenCalledTimes(1);
    expect(onCompareEquipment.mock.calls[0][0]).toEqual({ conditions: { place: SEOUL, instant: T0, equipment: NAKED_EYE, targetId: 'saturn' }, zoom: 4, drew: true });
    expect(onCompareEquipment.mock.calls[0][0]).toEqual(screen.snapshot());
  });
  test('도감에 기록과 함께 있어도 서로 방해하지 않는다', () => {
    const onRecord = vi.fn(() => ({ ok: true }) as const);
    withCompare({ onRecord });
    screen.open();
    expect([...q('.os-buttons').querySelectorAll('button')].map((b) => b.textContent)).toEqual(['가까이 보기', '수치 보기', '다른 대상', '도감에 기록', CMP]);
    click(cmpBtn());
    expect(onRecord).not.toHaveBeenCalled();
    expect(onCompareEquipment).toHaveBeenCalledTimes(1);
  });
});

describe('"실제 사진 보기" 단추 (real photos)', () => {
  const PHOTO = '실제 사진 보기';
  let asked: Array<[string, () => void]>;
  const withPhoto = (targetId: string, extra: Partial<Parameters<typeof createObserveScreen>[0]> = {}): void => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    asked = [];
    build({ targetId, extra: { onRealPhoto: (id: string, back: () => void) => void asked.push([id, back]), ...extra } });
    mocks.obs = () => info('good');
  };
  const photoBtn = () => root().querySelector<HTMLButtonElement>('.os-photo-btn');

  test('onRealPhoto 가 없으면 단추가 없다(단추 줄은 그대로)', () => {
    screen.destroy(); overlays.destroy(); document.body.replaceChildren();
    build({ targetId: 'm13' });
    screen.open();
    expect(photoBtn()).toBeNull();
    expect([...q('.os-buttons').children].map((c) => c.textContent)).toEqual(['가까이 보기', '수치 보기', '다른 대상']);
  });
  test('사진이 있는 대상이면 단추 줄 안의 ctl-btn 으로 보인다', () => {
    withPhoto('m13');
    screen.open();
    expect(btn(PHOTO)).toBe(photoBtn());
    expect(photoBtn()!.parentElement).toBe(q('.os-buttons'));
    expect(photoBtn()!.classList.contains('ctl-btn')).toBe(true);
    expect(photoBtn()!.hidden).toBe(false);
  });
  test('사진이 없는 대상(토성, 알마크)이면 숨는다. 대상이 바뀌면 다시 맞춘다', () => {
    withPhoto('saturn');
    screen.open();
    expect(photoBtn()!.hidden).toBe(true);
    store.setTarget('m13');
    runFrame();
    expect(photoBtn()!.hidden).toBe(false);
    store.setTarget('almach');
    runFrame();
    expect(photoBtn()!.hidden).toBe(true);
  });
  test('기록, 장비 비교와 함께면 장비 비교 다음에 온다', () => {
    withPhoto('m13', { onRecord: () => ({ ok: true }) as const, onCompareEquipment: () => {} });
    screen.open();
    expect([...q('.os-buttons').querySelectorAll('button')].map((b) => b.textContent)).toEqual(['가까이 보기', '수치 보기', '다른 대상', '도감에 기록', '장비 비교', PHOTO]);
  });
  test('누르면 그 대상으로 부르고, 함께 넘긴 함수는 초점을 단추로 돌린다', () => {
    withPhoto('pleiades');
    screen.open();
    click(photoBtn()!);
    expect(asked.map((a) => a[0])).toEqual(['pleiades']);
    q('.os-name').focus();
    asked[0][1]();
    expect(document.activeElement).toBe(photoBtn());
  });
  test('사진 대화 상자(modal)가 위에 열려도 관측 화면은 열린 채이고 3D 는 멈춘 채다', () => {
    withPhoto('m13');
    screen.open();
    const before = sceneActive.slice();
    overlays.register('fake-photo', 'modal', () => {}).opened();
    expect(screen.isOpen()).toBe(true);
    expect(sceneActive).toEqual(before);
    overlays.closeTop();
    expect(screen.isOpen()).toBe(true);
    expect(sceneActive).toEqual(before);
  });
});
