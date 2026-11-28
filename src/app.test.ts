// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ART_LOAD_FAIL_TEXT, ART_LOADING_TEXT, createApp, DARK_SKY_TOAST_MS, FIND_BELOW_TEXT, type App, type AppScene } from './app';
import { SKY_TAP_MIN_VISIBILITY, starVisibility } from './astro/sky-light';
import { bodyState } from './astro/bodies';
import { targetHorizontal } from './astro/target-position';
import type { Horizontal, Place } from './astro/types';
import type { View } from './sky/orientation';
import type { Star } from './data/load';
import { PLACES } from './data/places';
import { createFakeContext } from './observe/fake-context';
import { starHorizontal } from './astro/stars';
import type { Constellation, SkyData } from './data/load';
import * as pickSkyModule from './sky/pick-sky';
import { starConversionCount } from './sky/constellation-geometry';
import { TARGETS, targetById } from './targets/targets';
import { isValidComparison, makeComparison } from './compare/compare';
import { myPlace, type requestMyLocation } from './location/my-location';
import { EQUIPMENT_KEY } from './state/equipment-store';
import { GUIDE_KEY } from './state/guide-store';
import { LAST_PLACE_KEY } from './state/last-place';
import { SETTINGS_KEY } from './state/settings';
import type { CameraPose } from './world/camera-rig';
import { SITE } from './world/terrain';
import shippedConstellations from '../public/data/constellations.v1.json';
import shippedStars from '../public/data/stars.v1.json';
import { loadSkyData } from './data/load';
import { placeById } from './data/places';
import { aimAtSubject } from './compare/subject';
import { constellationSky } from './sky/constellation-geometry';
import { firstTarget } from './ui/first-guide';
import { DATA_VERSION, type ComparisonRecord, type FoundRecord, type JournalRecord, type ObservationRecord, type SavedState } from './journal/record';
import { renderEyepiece } from './observe/render-eyepiece';
import { SUN_WARNING } from './targets/descriptions.ko';
import { describeDifference } from './compare/difference';
import { MISSIONS, missionsDone, orderForMission } from './missions/missions';
import { objectParticle } from './text/particles';

vi.mock('./sky/pick-sky', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./sky/pick-sky')>();
  return { ...actual, pickSky: vi.fn(actual.pickSky) };
});

type Located = Awaited<ReturnType<typeof requestMyLocation>>;

const NOW = new Date('2026-11-20T12:00:00Z');
const STARS: Star[] = [
  { id: 1, hip: 1, raHours: 1, decDeg: 1, mag: 5, ci: 0.5, pmRaMasYr: 0, pmDecMasYr: 0 },
  { id: 2, hip: 2, raHours: 2, decDeg: -3, mag: 6, ci: null, pmRaMasYr: 10, pmDecMasYr: -5 },
  { id: 3, hip: null, raHours: 20, decDeg: 40, mag: 3.2, ci: 1.1, pmRaMasYr: 0, pmDecMasYr: 0 },
];

/** 장면 가짜: 부른 것을 적고, 프레임은 시험이 돌린다. */
function fakeScene() {
  const listeners = new Set<(dtMs: number) => void>();
  const scene = {
    update: vi.fn(),
    setOptions: vi.fn(),
    setAdaptation: vi.fn(),
    setLabelOccluders: vi.fn(),
    resize: vi.fn(),
    setRendering: vi.fn(),
    setCameraPose: vi.fn<(p: CameraPose) => void>(),
    setCharacter: vi.fn(),
    projectHorizontal: vi.fn<(h: Horizontal) => { x: number; y: number } | null>(() => null),
    projectUnclipped: vi.fn<(h: Horizontal) => { x: number; y: number } | null>(() => null),
    onBeforeRender: vi.fn((l: (dtMs: number) => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    }),
    captureStill: vi.fn(() => true),
    setSteadyView: vi.fn(),
    onRestored: vi.fn(() => () => {}),
    onArtLoaded: vi.fn(() => () => {}),
    stillArtPinned: vi.fn(() => false),
    releaseStillArt: vi.fn(),
  };
  return { scene: scene as unknown as AppScene & typeof scene, frame: (dtMs = 16, n = 1) => { for (let i = 0; i < n; i++) for (const l of [...listeners]) l(dtMs); } };
}

/** 첫 안내를 이미 끝낸 앱이 기본이다(작업 19 이전의 시험은 안내 없이 앱을 쓴다). 안내 시험은 `{ [GUIDE_KEY]: '' }` 로 지운다. */
const GUIDE_DONE = '{"v":1,"done":true}';
/** 어두운 하늘 알림(8-18)도 이미 한 앱이 기본이다(그 전의 시험은 알림 없이 앱을 쓴다). 알림 시험은 `{ [SETTINGS_KEY]: '' }` 로 지운다. */
const DARK_SKY_TOLD = '{"autoSkyView":true,"darkSkyNoticeShown":true}';
function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries({ [GUIDE_KEY]: GUIDE_DONE, [SETTINGS_KEY]: DARK_SKY_TOLD, ...initial }));
  if (data.get(GUIDE_KEY) === '') data.delete(GUIDE_KEY);
  if (data.get(SETTINGS_KEY) === '') data.delete(SETTINGS_KEY);
  return { getItem: (k: string) => data.get(k) ?? null, setItem: vi.fn((k: string, v: string) => void data.set(k, v)), data };
}

let canvas: HTMLElement;
let app: App;
let fake: ReturnType<typeof fakeScene>;
let storage: ReturnType<typeof memoryStorage>;
let requestLocation: ReturnType<typeof vi.fn<() => Promise<Located>>>;
let answer: (r: Located) => void;
let rafQueue: FrameRequestCallback[];

function start(initialStorage: Record<string, string> = {}, extra: Partial<Parameters<typeof createApp>[0]> = {}): void {
  fake = fakeScene();
  storage = memoryStorage(initialStorage);
  requestLocation = vi.fn(() => new Promise<Located>((res) => (answer = res)));
  rafQueue = [];
  app = createApp({
    scene: fake.scene,
    canvas: canvas as HTMLCanvasElement,
    skyStars: STARS,
    storage,
    requestLocation,
    matchMedia: null,
    now: () => NOW,
    requestFrame: (cb) => rafQueue.push(cb),
    cancelFrame: () => void (rafQueue = []),
    observe: { createContext: () => createFakeContext().ctx, canvasSize: () => ({ width: 300, height: 300 }) },
    map: {
      createContext: () => ({ setTransform: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn() }) as unknown as CanvasRenderingContext2D,
      mapArea: () => ({ width: 360, height: 180 }),
    },
    ...extra,
  });
}

beforeEach(() => {
  canvas = document.createElement('div');
  canvas.id = 'sky';
  Object.defineProperty(canvas, 'clientWidth', { value: 800 });
  Object.defineProperty(canvas, 'clientHeight', { value: 400 });
  document.body.append(canvas);
});
afterEach(() => {
  app.destroy();
  document.body.replaceChildren();
  localStorage.clear(); // 도감은 jsdom 의 localStorage 를 쓴다: 시험 사이에 기록이 남지 않게
});

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const byText = (text: string, within: ParentNode = document) => [...within.querySelectorAll('button')].find((b) => b.textContent?.replace('■ ', '') === text)!;
const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const key = (type: 'keydown' | 'keyup', code: string, target: EventTarget = window) => target.dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true }));
const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
const walker = () => app.explorer.state().walker;
const flush = () => new Promise((r) => setTimeout(r, 0));
function ptr(type: string, id: number, x: number, y: number) {
  const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
  Object.defineProperty(e, 'pointerId', { value: id });
  Object.defineProperty(e, 'pointerType', { value: 'touch' });
  canvas.dispatchEvent(e);
}
async function giveLocation(result: Located) {
  click(q('.ctl-place')); // 열려 있지 않으면 연다
  if (!app.mapScreen.isOpen()) click(q('.ctl-place'));
  click(q('.map-mine-btn'));
  click(byText('위치 알려 주기', q('.loc-dialog')));
  answer(result);
  await flush();
}

describe('createApp: map pauses walking and drawing', () => {
  beforeEach(() => start());

  test('with the map open W does not move the walker and rendering is off; after closing a fresh W press moves it', () => {
    key('keydown', 'KeyW');
    fake.frame(250);
    const moved = walker();
    expect(moved.z).toBeGreaterThan(SITE.z);

    click(q('.ctl-place'));
    expect(app.mapScreen.isOpen()).toBe(true);
    expect(fake.scene.setRendering).toHaveBeenLastCalledWith(false);
    fake.frame(250);
    expect(walker()).toEqual(moved); // 열릴 때 누르고 있던 키는 풀렸다
    key('keydown', 'KeyW'); // 지도 위에서 새로 눌러도 걷지 않는다
    fake.frame(250);
    expect(walker()).toEqual(moved);

    key('keyup', 'KeyW');
    click(byText('닫기', q('.map-head')));
    expect(app.mapScreen.isOpen()).toBe(false);
    expect(fake.scene.setRendering).toHaveBeenLastCalledWith(true);
    fake.frame(250);
    expect(walker()).toEqual(moved);

    key('keydown', 'KeyW');
    fake.frame(250);
    expect(walker().z).toBeGreaterThan(moved.z);
  });

  test('Escape with the date picker open over the map closes only the picker; the second closes the map', () => {
    click(q('.ctl-place'));
    click(q('.ctl-date'));
    expect(q('.ctl-date').getAttribute('aria-expanded')).toBe('true');
    escape();
    expect(q('.ctl-date').getAttribute('aria-expanded')).toBe('false');
    expect(app.mapScreen.isOpen()).toBe(true);
    escape();
    expect(app.mapScreen.isOpen()).toBe(false);
  });

  test('closing the map with the city button while the location dialog is open removes the dialog and every inert mark', () => {
    click(q('.ctl-place'));
    click(q('.map-mine-btn'));
    expect(document.querySelector('.loc-dialog')).not.toBeNull();
    for (const sel of ['.ctl-top-left', '.ctl-dock', '.ctl-top-right']) expect(q(sel).hasAttribute('inert')).toBe(true);
    click(q('.ctl-place'));
    expect(app.mapScreen.isOpen()).toBe(false);
    expect(document.querySelector('.loc-dialog')).toBeNull();
    for (const sel of ['.ctl-top-left', '.ctl-dock', '.ctl-top-right']) expect(q(sel).hasAttribute('inert')).toBe(false);
  });

  test('a stick held when "하늘 보기" is pressed is released', () => {
    ptr('pointerdown', 1, 100, 300);
    expect(q('.explore-stick').hidden).toBe(false);
    ptr('pointermove', 1, 100, 260);
    fake.frame(250);
    const before = walker();
    expect(before.z).toBeGreaterThan(SITE.z); // 스틱을 위로 밀면 앞(남쪽)으로 걷는다
    click(q('.explore-mode-btn'));
    expect(app.explorer.state().mode).toBe('sky');
    expect(q('.explore-stick').hidden).toBe(true);
    fake.frame(250);
    expect(walker()).toEqual(before);
  });

  test('the compass text follows keyboard turning', () => {
    expect(q('.ctl-compass').textContent).toBe('남 180°');
    key('keydown', 'ArrowRight');
    fake.frame(500);
    expect(q('.ctl-compass').textContent).toBe('남서 225°');
  });

  test('pressing the compass turns the view to north over 0.6 s, keeping altitude, fov and mode', () => {
    const before = app.explorer.state();
    expect(before.view.azDeg).toBe(180);
    click(q('.ctl-compass'));
    fake.frame(300);
    const mid = app.explorer.state().view.azDeg;
    expect(mid === 0 || mid === 180).toBe(false); // 도는 중
    fake.frame(300);
    const after = app.explorer.state();
    expect(after.view.azDeg).toBe(0);
    expect(after.view.altDeg).toBe(before.view.altDeg);
    expect(after.view.fovDeg).toBe(before.view.fovDeg);
    expect(after.mode).toBe(before.mode);
    expect(q('.ctl-compass').textContent).toBe('북 0°');
    expect(q('.ctl-compass').getAttribute('aria-label')).toBe('보는 방향: 북쪽. 누르면 북쪽을 봐.');
  });

  test('turning with a key during the compass turn stops it', () => {
    click(q('.ctl-compass'));
    fake.frame(100);
    key('keydown', 'ArrowRight');
    fake.frame(100);
    key('keyup', 'ArrowRight');
    const az = app.explorer.state().view.azDeg;
    fake.frame(100, 10);
    expect(app.explorer.state().view.azDeg).toBe(az);
    expect(az).not.toBe(0);
  });
});

describe('createApp: overlay coordinator', () => {
  beforeEach(() => start());
  const steps = () => q('.ctl-steps');

  test('the map is not a compact-bottom screen: the date-step row stays visible', () => {
    click(q('.ctl-place'));
    expect(app.overlays.isOpen('map')).toBe(true);
    expect(app.overlays.needsCompactBottom()).toBe(false);
    expect(steps().hidden).toBe(false);
    expect(q('.ctl-bottom').classList.contains('is-compact')).toBe(false);
  });

  test('a compact-bottom screen registered through the coordinator folds the date-step row and unfolds it on close', () => {
    const eye = app.overlays.register('eyepiece', 'screen', () => {}, { compactBottom: true });
    eye.opened();
    expect(steps().hidden).toBe(true);
    eye.closed();
    expect(steps().hidden).toBe(false);
  });

  test('a second screen closes the map, and closing it does not bring the map back', () => {
    click(q('.ctl-place'));
    const other = app.overlays.register('other', 'screen', () => {});
    other.opened();
    expect(app.mapScreen.isOpen()).toBe(false);
    expect(q('.map-screen').hidden).toBe(true);
    expect(fake.scene.setRendering).toHaveBeenLastCalledWith(false); // 3D 로 돌아가지 않고 새 화면이 덮는다
    other.closed();
    expect(app.mapScreen.isOpen()).toBe(false);
    expect(fake.scene.setRendering).toHaveBeenLastCalledWith(true);
  });

  test('closing a sheet while a screen is open resumes neither rendering nor walking', () => {
    key('keydown', 'KeyW');
    fake.frame(250);
    click(q('.ctl-place'));
    key('keyup', 'KeyW');
    const sheet = app.overlays.register('sheet', 'sheet', () => {});
    sheet.opened();
    fake.scene.setRendering.mockClear();
    sheet.closed();
    expect(fake.scene.setRendering).not.toHaveBeenCalled();
    const before = walker();
    key('keydown', 'KeyW');
    fake.frame(250);
    expect(walker()).toEqual(before);
    click(byText('닫기', q('.map-head')));
    expect(fake.scene.setRendering).toHaveBeenLastCalledWith(true);
    key('keydown', 'KeyW');
    fake.frame(250);
    expect(walker().z).toBeGreaterThan(before.z);
  });

  test('the daytime guidance is hidden while any overlay is open', () => {
    app.store.setInstant(new Date('2026-11-20T03:00:00Z')); // 서울 낮
    const g = q('.ctl-guidance');
    expect(g.hidden).toBe(false);
    click(q('.ctl-place'));
    expect(g.hidden).toBe(true);
    click(q('.map-mine-btn'));
    click(byText('도시에서 고를래', q('.loc-dialog')));
    expect(g.hidden).toBe(true); // 지도는 아직 열려 있다
    click(byText('닫기', q('.map-head')));
    expect(g.hidden).toBe(false);
  });

  test('replacing the map by another screen does not move focus to the city button behind it; a user close does', () => {
    click(q('.ctl-place'));
    const other = app.overlays.register('other', 'screen', () => {});
    const btn = document.createElement('button');
    document.body.append(btn);
    other.opened();
    btn.focus();
    expect(app.mapScreen.isOpen()).toBe(false);
    expect(document.activeElement).toBe(btn);
    other.closed();

    click(q('.ctl-place'));
    click(byText('닫기', q('.map-head')));
    expect(document.activeElement).toBe(q('.ctl-place'));
    click(q('.ctl-place'));
    (q('.ctl-place') as HTMLElement).blur();
    escape();
    expect(document.activeElement).toBe(q('.ctl-place'));
  });

  test('walking stays off under a sheet when a screen opens and closes (the sheet ends with its base), and under a screen when a sheet over it closes', () => {
    const pressW = () => {
      const before = walker();
      key('keydown', 'KeyW');
      fake.frame(250);
      key('keyup', 'KeyW');
      return walker().z !== before.z;
    };
    // 3D 위의 sheet → 지도: sheet 는 지도가 열릴 때 닫힌다. 지도를 닫으면 걷는다.
    const sheet = app.overlays.register('sheet', 'sheet', () => {});
    sheet.opened();
    click(q('.ctl-place'));
    expect(app.overlays.isOpen('sheet')).toBe(false);
    expect(pressW()).toBe(false);
    click(byText('닫기', q('.map-head')));
    expect(pressW()).toBe(true);
    // 지도 → 그 위의 sheet → sheet 만 닫기: 지도가 아직 있으니 걷지 않는다.
    click(q('.ctl-place'));
    const sheet2 = app.overlays.register('sheet2', 'sheet', () => {});
    sheet2.opened();
    sheet2.closed();
    expect(pressW()).toBe(false);
    click(byText('닫기', q('.map-head')));
    expect(pressW()).toBe(true);
  });

  test('the daytime guidance is hidden for a screen or a modal, not for a sheet', () => {
    app.store.setInstant(new Date('2026-11-20T03:00:00Z'));
    const g = q('.ctl-guidance');
    const sheet = app.overlays.register('sheet', 'sheet', () => {}, { pausesInput: false });
    sheet.opened();
    app.controls.syncMap();
    expect(g.hidden).toBe(false);
    sheet.closed();
    const modal = app.overlays.register('modal', 'modal', () => {});
    modal.opened();
    app.controls.syncMap();
    expect(g.hidden).toBe(true);
  });

  test('map, date picker, "내 위치": the first Escape closes the dialog, the second the picker, the third the map', () => {
    click(q('.ctl-place'));
    click(q('.ctl-date'));
    click(q('.map-mine-btn'));
    expect(document.querySelector('.loc-dialog')).not.toBeNull();
    escape();
    expect(document.querySelector('.loc-dialog')).toBeNull();
    expect(q('.ctl-date').getAttribute('aria-expanded')).toBe('true');
    expect(app.mapScreen.isOpen()).toBe(true);
    escape();
    expect(q('.ctl-date').getAttribute('aria-expanded')).toBe('false');
    expect(app.mapScreen.isOpen()).toBe(true);
    escape();
    expect(app.mapScreen.isOpen()).toBe(false);
  });

  test('a sheet alone stops walking but not rendering', () => {
    const sheet = app.overlays.register('sheet', 'sheet', () => {});
    sheet.opened();
    expect(fake.scene.setRendering).not.toHaveBeenCalled();
    const before = walker();
    key('keydown', 'KeyW');
    fake.frame(250);
    expect(walker()).toEqual(before);
    sheet.closed();
    key('keyup', 'KeyW');
    key('keydown', 'KeyW');
    fake.frame(250);
    expect(walker().z).toBeGreaterThan(before.z);
  });
});

describe('createApp: travelling and saving', () => {
  beforeEach(() => start());

  test('travelling from the map stops playback, keeps the instant, sends the walker back to the site centre and saves the place', () => {
    click(byText('하룻밤 흘려보내기'));
    rafQueue.shift()!(0);
    rafQueue.shift()!(200);
    expect(app.store.get().instant.getTime()).not.toBe(NOW.getTime());
    key('keydown', 'KeyW');
    fake.frame(250, 4);
    expect(walker()).not.toEqual({ x: SITE.x, z: SITE.z });
    key('keyup', 'KeyW');

    click(q('.ctl-place'));
    click(byText('런던', q('.map-list')));
    const instant = app.store.get().instant.getTime();
    click(byText('여기로 이동'));

    expect(byText('하룻밤 흘려보내기').getAttribute('aria-pressed')).toBe('false');
    expect(app.store.get().place.id).toBe('london');
    expect(app.store.get().instant.getTime()).toBe(instant);
    expect(walker()).toEqual({ x: SITE.x, z: SITE.z });
    expect(JSON.parse(storage.data.get(LAST_PLACE_KEY)!)).toEqual({ v: 2, kind: 'city', id: 'london' });
    for (const cb of rafQueue.splice(0)) cb(400);
    expect(app.store.get().instant.getTime()).toBe(instant);
  });

  test('my location: the answer travels there and is saved', async () => {
    await giveLocation({ ok: true, place: myPlace(37.6, 127, 'Asia/Seoul'), timeZoneFallback: false });
    expect(app.store.get().place.id).toBe('my-location');
    expect(JSON.parse(storage.data.get(LAST_PLACE_KEY)!)).toMatchObject({ kind: 'mine', latDeg: 37.6, lonDeg: 127, timeZone: 'Asia/Seoul' });
    expect(app.mapScreen.isOpen()).toBe(false);
  });

  test('the same rounded coordinates in another time zone are saved again', async () => {
    await giveLocation({ ok: true, place: myPlace(37.6, 127, 'Asia/Seoul'), timeZoneFallback: false });

    await giveLocation({ ok: true, place: myPlace(37.6, 127, 'Asia/Tokyo'), timeZoneFallback: false });
    expect(app.store.get().place.timeZone).toBe('Asia/Tokyo');
    expect(JSON.parse(storage.data.get(LAST_PLACE_KEY)!)).toMatchObject({ kind: 'mine', timeZone: 'Asia/Tokyo' });
  });
});

describe('createApp: startup with a stored my-location place', () => {
  test('starts there, shows it on the map and never asks for the location', () => {
    start({ [LAST_PLACE_KEY]: JSON.stringify({ v: 2, kind: 'mine', latDeg: 37.6, lonDeg: 127, timeZone: 'Asia/Seoul' }) });
    expect(app.store.get().place).toMatchObject({ id: 'my-location', latDeg: 37.6, lonDeg: 127, timeZone: 'Asia/Seoul' });
    expect(fake.scene.update.mock.calls[0][0]).toMatchObject({ id: 'my-location' });
    click(q('.ctl-place'));
    const first = q('.map-list').querySelector('button')!;
    expect(first.textContent).toBe('내 위치');
    expect(first.getAttribute('aria-current')).toBe('true');
    expect(requestLocation).not.toHaveBeenCalled();
  });
});

describe('createApp: equipment and target', () => {
  const scope = { kind: 'scope', scopeId: 'starsense-130', eyepieceId: 'starsense-130-10mm' } as const;

  test('changing only equipment or target does not call scene.update; place and instant do', () => {
    start();
    const calls = fake.scene.update.mock.calls.length;
    app.store.setEquipment(scope);
    app.store.setTarget('moon');
    app.store.setEquipment({ kind: 'eye' });
    app.store.setTarget(null);
    expect(fake.scene.update.mock.calls.length).toBe(calls);
    app.store.setInstant(new Date('2026-12-01T12:00:00Z'));
    expect(fake.scene.update.mock.calls.length).toBe(calls + 1);
    app.store.setPlace(PLACES.find((p) => p.id === 'sydney')!);
    expect(fake.scene.update.mock.calls.length).toBe(calls + 2);
  });

  test('starts with the saved equipment', () => {
    start({ [EQUIPMENT_KEY]: JSON.stringify(scope) });
    expect(app.store.get().equipment).toEqual(scope);
  });

  test('starts with the naked eye when nothing usable is saved', () => {
    start({ [EQUIPMENT_KEY]: '{broken' });
    expect(app.store.get().equipment).toEqual({ kind: 'eye' });
  });

  test('saves the equipment when it changes, and not when only the target changes', () => {
    start();
    app.store.setTarget('moon');
    expect(storage.data.has(EQUIPMENT_KEY)).toBe(false);
    app.store.setEquipment(scope);
    expect(JSON.parse(storage.data.get(EQUIPMENT_KEY)!)).toEqual({ v: 1, ...scope });
  });
});

describe('createApp: equipment bag (task 8)', () => {
  test('the button opens the bag as a sheet; picking saves, and the button text follows the store', () => {
    start();
    const eq = q('.ctl-equipment');
    expect(eq.textContent).toBe('맨눈');
    click(eq);
    expect(app.overlays.isOpen('equipment-bag')).toBe(true);
    expect(app.overlays.anyScreenOpen()).toBe(false);
    expect(eq.getAttribute('aria-expanded')).toBe('true');
    click([...q('.equipment-bag').querySelectorAll('.eb-item')].find((b) => b.querySelector('.eb-name')!.textContent === '203mm 반사 망원경')!);
    click(byText('X-Cel LX 9mm · 133배', q('.equipment-bag')));
    expect(app.store.get().equipment).toEqual({ kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'xcel-lx-9mm' });
    expect(JSON.parse(storage.data.get(EQUIPMENT_KEY)!)).toEqual({ v: 1, kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'xcel-lx-9mm' });
    expect(eq.textContent).toBe('203mm');
    click(eq); // 다시 누르면 닫힌다
    expect(app.overlays.isOpen('equipment-bag')).toBe(false);
    expect(eq.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(eq);
  });

  test('opening a screen closes the bag without taking focus back', () => {
    start();
    click(q('.ctl-equipment'));
    click(q('.ctl-place'));
    expect(app.overlays.isOpen('equipment-bag')).toBe(false);
    expect(document.activeElement).not.toBe(q('.ctl-equipment'));
  });
});

describe('createApp: equipment bag, closing and input (fix round 1)', () => {
  test('aria-expanded is false after an Escape close and after a parent close', () => {
    start();
    const eq = q('.ctl-equipment');
    click(eq);
    expect(eq.getAttribute('aria-expanded')).toBe('true');
    escape();
    expect(app.overlays.isOpen('equipment-bag')).toBe(false);
    expect(eq.getAttribute('aria-expanded')).toBe('false');
    click(eq);
    expect(eq.getAttribute('aria-expanded')).toBe('true');
    click(q('.ctl-place')); // 지도가 열리면 가방은 'parent' 로 닫힌다
    expect(app.overlays.isOpen('equipment-bag')).toBe(false);
    expect(eq.getAttribute('aria-expanded')).toBe('false');
  });

  test('walking input is paused while the bag is open and resumes when it closes', () => {
    start();
    const eq = q('.ctl-equipment');
    const before = app.explorer.state();
    click(eq);
    expect(app.overlays.inputPaused()).toBe(true);
    key('keydown', 'KeyW');
    fake.frame(16, 30);
    key('keyup', 'KeyW');
    expect(app.explorer.state()).toEqual(before);
    click(eq);
    expect(app.overlays.inputPaused()).toBe(false);
    // 대조: 가방이 닫히면 같은 입력이 걷게 한다.
    key('keydown', 'KeyW');
    fake.frame(16, 30);
    key('keyup', 'KeyW');
    expect(app.explorer.state()).not.toEqual(before);
  });

  test('the bag open over the map is closed when 내 위치 opens its dialog', () => {
    start();
    click(q('.ctl-place')); // 지도
    click(q('.ctl-equipment'));
    expect(app.overlays.isOpen('equipment-bag')).toBe(true);
    click(q('.map-mine-btn'));
    expect(app.overlays.anyModalOpen()).toBe(true);
    expect(app.overlays.isOpen('equipment-bag')).toBe(false);
    expect(q('.equipment-bag').hidden).toBe(true);
  });
});

describe('createApp: tapping targets in the sky (task 7)', () => {
  beforeEach(() => start());

  /** 마우스로 눌렀다 뗀다(터치의 왼쪽 45%는 스틱이므로). */
  function tap(x: number, y: number, moveTo?: [number, number]) {
    const fire = (type: string, px: number, py: number) => {
      const e = new MouseEvent(type, { bubbles: true, clientX: px, clientY: py });
      Object.defineProperty(e, 'pointerId', { value: 7 });
      Object.defineProperty(e, 'pointerType', { value: 'mouse' });
      canvas.dispatchEvent(e);
    };
    fire('pointerdown', x, y);
    if (moveTo) fire('pointermove', moveTo[0], moveTo[1]);
    fire('pointerup', ...(moveTo ?? [x, y]));
  }
  const sheetShown = () => {
    const el = document.querySelector<HTMLElement>('.target-sheet');
    return !!el && !el.hidden;
  };
  /** 가짜 장면이 토성의 지금 방향에 (300, 200) 을 주게 한다. */
  function placeSaturnAt300x200() {
    const { place, instant } = app.store.get();
    const want = targetHorizontal(targetById('saturn')!, place, instant);
    expect(want.altDeg).toBeGreaterThan(0);
    fake.scene.projectHorizontal.mockImplementation((h) =>
      Math.abs(h.azDeg - want.azDeg) < 1e-6 && Math.abs(h.altDeg - want.altDeg) < 1e-6 ? { x: 300, y: 200 } : null,
    );
  }

  test('tapping Saturn opens the sheet; 관측 sets the target and closes the sheet', () => {
    placeSaturnAt300x200();
    tap(305, 203);
    expect(sheetShown()).toBe(true);
    expect(q('.target-sheet').textContent).toContain('토성');
    expect(app.overlays.isOpen('target-sheet')).toBe(true);
    click(byText('관측', q('.target-sheet')));
    expect(app.store.get().targetId).toBe('saturn');
    expect(sheetShown()).toBe(false);
  });

  test('tapping a spot with no target closes the sheet', () => {
    placeSaturnAt300x200();
    tap(300, 200);
    expect(sheetShown()).toBe(true);
    tap(700, 100);
    expect(sheetShown()).toBe(false);
    expect(app.overlays.isOpen('target-sheet')).toBe(false);
  });

  test('a 30 px drag does not open the sheet and still turns the view', () => {
    placeSaturnAt300x200();
    const before = app.explorer.state().view.azDeg;
    tap(300, 200, [330, 200]);
    expect(sheetShown()).toBe(false);
    expect(app.explorer.state().view.azDeg).not.toBe(before);
  });

  test('with a screen open the tap does not open the sheet', () => {
    placeSaturnAt300x200();
    click(q('.ctl-place'));
    expect(app.mapScreen.isOpen()).toBe(true);
    tap(300, 200);
    expect(sheetShown()).toBe(false);
  });

  test('the sun is a tappable point and shows only the warning', () => {
    app.store.setInstant(new Date('2026-11-20T03:00:00Z')); // 서울 정오
    const { place, instant } = app.store.get();
    const sun = bodyState('sun', place, instant).horizontal;
    expect(sun.altDeg).toBeGreaterThan(0);
    // 해의 방향만 (500, 100) 에 놓고 나머지는 화면 밖에 둔다.
    fake.scene.projectHorizontal.mockImplementation((h) =>
      Math.abs(h.azDeg - sun.azDeg) < 1e-6 && Math.abs(h.altDeg - sun.altDeg) < 1e-6 ? { x: 500, y: 100 } : null,
    );
    tap(500, 100);
    expect(sheetShown()).toBe(true);
    expect(q('.target-sheet').textContent).toContain('절대 안 돼');
    expect(document.querySelector('.target-sheet .ts-observe:not([hidden])')).toBeNull();
    expect(app.store.get().targetId).toBeNull();
  });

  /** 위 왼쪽 판의 도구 그림 단추. */
  const tool = (name: '맨눈' | '쌍안경' | '망원경') =>
    [...q('.ctl-tools').querySelectorAll<HTMLButtonElement>('button')].find((b) => b.getAttribute('aria-label')!.split(':')[0] === name)!;

  test.each(['쌍안경', '망원경'] as const)('with %s, tapping a single target goes straight to the observation screen; closing it puts focus on the sky', (name) => {
    click(tool(name));
    expect(app.store.get().equipment.kind).not.toBe('eye');
    placeSaturnAt300x200();
    tap(300, 200);
    expect(sheetShown()).toBe(false);
    expect(app.overlays.isOpen('target-sheet')).toBe(false);
    expect(app.store.get().targetId).toBe('saturn');
    expect(app.observeScreen.isOpen()).toBe(true);
    click(q('.os-close'));
    expect(app.observeScreen.isOpen()).toBe(false);
    expect(document.activeElement).toBe(canvas); // 대상 시트가 열린 적이 없다
  });

  test('with a tool, the tap closes the menu, the info sheet, the mission panel and the bag as the sheet does', () => {
    click(tool('쌍안경'));
    click(tool('쌍안경')); // 고른 도구를 다시 누르면 장비 가방
    expect(app.overlays.isOpen('equipment-bag')).toBe(true);
    placeSaturnAt300x200();
    tap(300, 200);
    expect(app.overlays.isOpen('equipment-bag')).toBe(false);
    expect(app.menu.isOpen()).toBe(false);
    expect(app.observeScreen.isOpen()).toBe(true);
  });

  test('with a tool, overlapping targets still open the sheet to choose', () => {
    click(tool('망원경'));
    // 지평선 위의 모든 대상을 같은 자리에(해는 밤이라 땅 아래)
    fake.scene.projectHorizontal.mockImplementation(() => ({ x: 300, y: 200 }));
    tap(300, 200);
    expect(sheetShown()).toBe(true);
    expect(app.observeScreen.isOpen()).toBe(false);
    expect(app.store.get().targetId).toBeNull();
  });

  test('with a tool, the Sun still opens the sheet with only the warning', () => {
    click(tool('망원경'));
    app.store.setInstant(new Date('2026-11-20T03:00:00Z')); // 서울 정오
    const { place, instant } = app.store.get();
    const sun = bodyState('sun', place, instant).horizontal;
    fake.scene.projectHorizontal.mockImplementation((h) =>
      Math.abs(h.azDeg - sun.azDeg) < 1e-6 && Math.abs(h.altDeg - sun.altDeg) < 1e-6 ? { x: 500, y: 100 } : null,
    );
    tap(500, 100);
    expect(sheetShown()).toBe(true);
    expect(q('.target-sheet').textContent).toContain('절대 안 돼');
    expect(app.observeScreen.isOpen()).toBe(false);
    expect(app.store.get().targetId).toBeNull();
  });

  test('with the naked eye, a single target opens the sheet as before', () => {
    click(tool('쌍안경'));
    click(tool('맨눈'));
    placeSaturnAt300x200();
    tap(300, 200);
    expect(sheetShown()).toBe(true);
    expect(app.observeScreen.isOpen()).toBe(false);
  });

  test('in walk mode the same rule holds', () => {
    expect(app.explorer.state().mode).toBe('walk');
    click(tool('쌍안경'));
    placeSaturnAt300x200();
    tap(500, 200); // 토성은 (300, 200) 에 있으므로 빈 하늘이다: 대조
    expect(app.observeScreen.isOpen()).toBe(false);
    tap(300, 200);
    expect(app.observeScreen.isOpen()).toBe(true);
  });

  test('pressing the chosen tool again opens the equipment bag; Escape returns focus to the equipment button', () => {
    click(tool('맨눈'));
    expect(app.overlays.isOpen('equipment-bag')).toBe(true);
    expect(q('.ctl-equipment').getAttribute('aria-expanded')).toBe('true');
    escape();
    expect(app.overlays.isOpen('equipment-bag')).toBe(false);
    expect(q('.ctl-equipment').getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(q('.ctl-equipment'));
  });

  test('the chosen tool while the menu is open: the bag opens and the menu closes (one at a time)', () => {
    click(byText('메뉴', q('.ctl-top-right')));
    expect(app.menu.isOpen()).toBe(true);
    click(tool('맨눈'));
    expect(app.menu.isOpen()).toBe(false);
    expect(app.overlays.isOpen('equipment-bag')).toBe(true);
  });

  test('while the sheet is open walking is paused but looking around and tapping still work', () => {
    placeSaturnAt300x200();
    tap(300, 200);
    key('keydown', 'KeyW');
    fake.frame(250);
    expect(walker().z).toBe(SITE.z);
    key('keyup', 'KeyW');
    const az = app.explorer.state().view.azDeg;
    tap(600, 300, [640, 300]);
    expect(app.explorer.state().view.azDeg).not.toBe(az);
    expect(sheetShown()).toBe(true); // 끌기는 시트를 닫지 않는다
  });

  test('the go-to button stops playback first and then moves the instant', () => {
    app.store.setInstant(new Date('2026-11-20T07:30:00Z')); // 서울 16:30: 해가 아직 떠 있어 하늘이 밝고, 토성은 이미 떠 있다
    placeSaturnAt300x200();
    tap(300, 200);
    const go = document.querySelector<HTMLButtonElement>('.target-sheet .ts-goto')!;
    expect(go.hidden).toBe(false);
    const stop = vi.spyOn(app.controls, 'stopPlayback');
    const instants: number[] = [];
    app.store.subscribe((c, changed) => changed.instant && instants.push(c.instant.getTime()));
    const before = app.store.get().instant.getTime();
    click(go);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(instants).toHaveLength(1);
    expect(instants[0]).toBeGreaterThan(before);
    expect(sheetShown()).toBe(true);
  });
});

describe('createApp: telescope prompt and target list (task 9)', () => {
  beforeEach(() => start());
  const promptEl = () => document.querySelector<HTMLElement>('.telescope-prompt')!;
  const promptShown = () => !promptEl().hidden;
  /** 시작(0, 0)에서 남쪽으로 걸어 망원경(1.5, 3) 2.5 m 안으로 간다. */
  function walkToTelescope() {
    key('keydown', 'KeyW');
    for (let i = 0; i < 120 && !app.explorer.state().nearTelescope; i++) fake.frame(16);
    key('keyup', 'KeyW');
    fake.frame(16);
    expect(app.explorer.state().nearTelescope).toBe(true);
  }
  const listShown = () => !q('.target-list').hidden;

  test('the prompt appears only near the telescope, in walk view, with no screen open', () => {
    expect(promptShown()).toBe(false);
    walkToTelescope();
    expect(promptShown()).toBe(true);
    expect(promptEl().textContent).toBe('망원경 보기');
    click(q('.ctl-place')); // 지도
    expect(promptShown()).toBe(false);
    click(q('.map-close'));
    expect(promptShown()).toBe(true);
    app.explorer.toggleMode();
    expect(app.explorer.state().mode).toBe('sky');
    expect(promptShown()).toBe(false);
    app.explorer.toggleMode();
    expect(promptShown()).toBe(true);
  });

  test('pressing it with no target opens the list; picking a row sets the target and closes the list', () => {
    walkToTelescope();
    expect(app.store.get().targetId).toBeNull();
    click(promptEl());
    expect(listShown()).toBe(true);
    expect(app.overlays.isOpen('target-list')).toBe(true);
    expect(document.querySelectorAll('.tl-row')).toHaveLength(29);
    const last = [...document.querySelectorAll<HTMLElement>('.tl-row')].at(-1)!;
    click(last);
    expect(app.store.get().targetId).toBe(last.dataset.id);
    expect(listShown()).toBe(false);
  });

  test('with a target chosen the button opens the observe screen (and closes nothing else it should not)', () => {
    walkToTelescope();
    app.store.setTarget('moon');
    click(promptEl());
    expect(app.observeScreen.isOpen()).toBe(true);
    expect(listShown()).toBe(false);
    expect(q('.observe-screen .os-name').textContent).toBe('달');
    expect(promptShown()).toBe(false);
  });

  test('the open list pauses walking and rendering and compacts the bottom panel', () => {
    walkToTelescope();
    click(promptEl());
    expect(fake.scene.setRendering).toHaveBeenLastCalledWith(false);
    expect(q('.ctl-bottom').classList.contains('is-compact')).toBe(true);
    const before = { ...walker() };
    key('keydown', 'KeyS');
    fake.frame(250);
    key('keyup', 'KeyS');
    expect(walker()).toEqual(before);
    click(byText('닫기', q('.target-list')));
    expect(fake.scene.setRendering).toHaveBeenLastCalledWith(true);
    expect(app.overlays.needsCompactBottom()).toBe(false);
  });

  test('closing with 닫기 returns focus to the prompt button', () => {
    walkToTelescope();
    promptEl().focus();
    click(promptEl());
    click(byText('닫기', q('.target-list')));
    expect(document.activeElement).toBe(promptEl());
  });

  test('closing with 닫기 returns focus to the prompt even when it was not focused (Safari/Firefox click)', () => {
    walkToTelescope();
    (document.activeElement as HTMLElement | null)?.blur();
    click(promptEl()); // 합성 click 은 초점을 옮기지 않는다: 초점은 <body> 에 있다
    expect(document.activeElement).not.toBe(promptEl());
    click(byText('닫기', q('.target-list')));
    expect(document.activeElement).toBe(promptEl());
  });

  test('a replaced list does not take focus back; Escape (user) does', () => {
    walkToTelescope();
    click(promptEl());
    click(q('.ctl-place'));
    expect(document.activeElement).not.toBe(promptEl());
    click(q('.map-close'));
    click(promptEl());
    escape();
    expect(document.activeElement).toBe(promptEl());
  });

  test('the prompt is hidden while the target sheet, the equipment bag or a modal is open, and back afterwards', () => {
    walkToTelescope();
    expect(promptShown()).toBe(true);
    const sheetHandle = app.overlays.register('probe-sheet', 'sheet', () => {});
    sheetHandle.opened();
    expect(promptShown()).toBe(false);
    sheetHandle.closed();
    expect(promptShown()).toBe(true);
    const modal = app.overlays.register('probe-modal', 'modal', () => {});
    modal.opened();
    expect(promptShown()).toBe(false);
    modal.closed();
    expect(promptShown()).toBe(true);
    click(q('.ctl-equipment'));
    expect(app.overlays.isOpen()).toBe(true);
    expect(promptShown()).toBe(false);
    escape();
    expect(promptShown()).toBe(true);
  });

  test('opening the map while the list is open closes the list', () => {
    walkToTelescope();
    click(promptEl());
    click(q('.ctl-place'));
    expect(app.mapScreen.isOpen()).toBe(true);
    expect(listShown()).toBe(false);
    expect(app.overlays.isOpen('target-list')).toBe(false);
  });

  test('the go-to button of the list stops playback and moves the instant', () => {
    walkToTelescope();
    app.store.setInstant(new Date('2026-11-21T03:00:00Z')); // 서울 낮 12시: 보기 좋은 대상이 없다
    click(promptEl());
    expect(q('.tl-none').hidden).toBe(false);
    const go = q<HTMLButtonElement>('.tl-goto');
    expect(go.hidden).toBe(false);
    const before = app.store.get().instant.getTime();
    click(go);
    expect(app.store.get().instant.getTime()).toBeGreaterThan(before);
  });
});

describe('createApp: return path and focus of the target list (whole-phase review fix 6)', () => {
  beforeEach(() => start());
  function walkToTelescope() {
    key('keydown', 'KeyW');
    for (let i = 0; i < 120 && !app.explorer.state().nearTelescope; i++) fake.frame(16);
    key('keyup', 'KeyW');
    fake.frame(16);
    expect(app.explorer.state().nearTelescope).toBe(true);
  }
  /** 초점이 보이는 요소에 있다: <body> 가 아니고, 숨었거나(hidden) 막힌(inert) 조상이 없다. */
  function expectVisibleFocus(step: string) {
    const a = document.activeElement as HTMLElement | null;
    expect(a, step).not.toBeNull();
    expect(a, step).not.toBe(document.body);
    expect(a!.closest('[hidden]'), `${step}: ${a!.className}`).toBeNull();
    expect(a!.closest('[inert]'), `${step}: ${a!.className}`).toBeNull();
  }
  const observeShown = () => !q('.observe-screen').hidden;
  const listShown = () => !q('.target-list').hidden;

  test('prompt → list → pick → 다른 대상 → Escape → Escape → Escape: focus is always visible, the eyepiece comes back, walking resumes', () => {
    walkToTelescope();
    click(q('.telescope-prompt'));
    expect(listShown()).toBe(true);
    expectVisibleFocus('list from the prompt');
    const row = [...document.querySelectorAll<HTMLElement>('.tl-row')].find((r) => r.dataset.id === 'saturn')!;
    click(row);
    expect(observeShown()).toBe(true);
    expectVisibleFocus('eyepiece after pick');
    click(byText('다른 대상', q('.observe-screen')));
    expect(listShown()).toBe(true);
    expect(observeShown()).toBe(false);
    expectVisibleFocus('list from 다른 대상');
    escape();
    expect(listShown()).toBe(false);
    expect(observeShown()).toBe(true); // 연 곳으로 돌아간다
    expect(app.store.get().targetId).toBe('saturn');
    expect(document.activeElement).toBe(q('.observe-screen .os-name'));
    expectVisibleFocus('eyepiece after Escape on the list');
    expect(fake.scene.setRendering).toHaveBeenLastCalledWith(false);
    escape();
    expect(observeShown()).toBe(false);
    expectVisibleFocus('sky after Escape on the eyepiece');
    escape();
    expectVisibleFocus('sky after a third Escape');
    expect(app.overlays.isOpen()).toBe(false);
    expect(fake.scene.setRendering).toHaveBeenLastCalledWith(true);
    const before = { ...walker() };
    key('keydown', 'KeyS');
    fake.frame(250);
    key('keyup', 'KeyS');
    expect(walker()).not.toEqual(before);
  });

  test('닫기 on a list opened by 다른 대상 also returns to the eyepiece with focus on its heading; picking a row opens the new target', () => {
    app.store.setTarget('saturn');
    app.observeScreen.open();
    click(byText('다른 대상', q('.observe-screen')));
    click(byText('닫기', q('.target-list')));
    expect(observeShown()).toBe(true);
    expect(q('.observe-screen .os-name').textContent).toBe('토성');
    expect(document.activeElement).toBe(q('.observe-screen .os-name'));
    click(byText('다른 대상', q('.observe-screen')));
    click([...document.querySelectorAll<HTMLElement>('.tl-row')].find((r) => r.dataset.id === 'moon')!);
    expect(observeShown()).toBe(true);
    expect(q('.observe-screen .os-name').textContent).toBe('달');
    expectVisibleFocus('eyepiece for the new target');
  });

  test('a list opened from the eyepiece but replaced by another screen does not bring the eyepiece back', () => {
    app.store.setTarget('saturn');
    app.observeScreen.open();
    click(byText('다른 대상', q('.observe-screen')));
    click(q('.ctl-place')); // 지도가 목록을 밀어낸다
    expect(app.mapScreen.isOpen()).toBe(true);
    expect(observeShown()).toBe(false);
    click(q('.map-close'));
    expect(observeShown()).toBe(false);
  });

  test('closing the eyepiece with 닫기 leaves focus on the sky canvas, not on a hidden button', () => {
    app.store.setTarget('saturn');
    app.observeScreen.open();
    click(byText('닫기', q('.observe-screen')));
    expect(document.activeElement).toBe(canvas);
  });
});

describe('createApp: the telescope prompt and "밤으로 가기" never overlap (dispatcher browser check)', () => {
  beforeEach(() => start());
  function walkToTelescope() {
    key('keydown', 'KeyW');
    for (let i = 0; i < 120 && !app.explorer.state().nearTelescope; i++) fake.frame(16);
    key('keyup', 'KeyW');
    fake.frame(16);
    expect(app.explorer.state().nearTelescope).toBe(true);
  }
  const visible = (el: Element) => el.closest('[hidden]') === null && el.closest('[inert]') === null;

  test('in daytime near the telescope both buttons are visible, and layout (one flex column of the dock) keeps them apart', () => {
    app.store.setInstant(new Date('2026-12-20T03:00:00Z')); // 서울 낮 12시
    walkToTelescope();
    const promptBtn = q('.telescope-prompt');
    const night = byText('밤으로 가기', q('.ctl-guidance'));
    expect(visible(promptBtn)).toBe(true);
    expect(visible(night)).toBe(true);
    // 구조: 단추는 받침(dock)의 위 칸(.ctl-dock-upper) 안 자기 줄에 있다. 위 칸은 낮 안내(밤으로 가기)와 이 줄만 담는 flex 이고,
    // 받침은 위 칸과 아래 판을 세로로 쌓는다. 높은 화면에서 위 칸은 세로, 낮은 화면에서는 한 줄(가로)이다.
    const row = promptBtn.parentElement!;
    expect(row.classList.contains('ctl-dock-row')).toBe(true);
    const upper = row.parentElement!;
    expect(upper.classList.contains('ctl-dock-upper')).toBe(true);
    expect(q('.ctl-guidance').parentElement).toBe(upper);
    expect([...upper.children].indexOf(q('.ctl-guidance'))).toBeLessThan([...upper.children].indexOf(row));
    const dock = q('.ctl-dock');
    expect([...dock.children]).toEqual([upper, q('.ctl-bottom')]);
    expect(promptBtn.classList.contains('ctl-btn')).toBe(true);
  });

  test('the prompt is no longer placed by coordinates over the dock: no absolute position or bottom offset in its CSS', async () => {
    // Vitest 는 CSS 를 빈 글로 바꾸므로 파일을 직접 읽는다(@types/node 가 없어 이름을 글로 넘긴다).
    const fs = (await import(/* @vite-ignore */ 'node:fs' as string)) as { readFileSync(p: string, enc: string): string };
    const controlsCss = fs.readFileSync('src/ui/controls.css', 'utf8'); // 시험은 저장소 맨 위에서 돈다
    const targetListCss = fs.readFileSync('src/ui/target-list.css', 'utf8');
    const rule = /\.telescope-prompt\s*\{([^}]*)\}/.exec(targetListCss)![1];
    expect(rule).not.toMatch(/position\s*:\s*absolute/);
    expect(rule).not.toMatch(/bottom\s*:/);
    const row = /\.ctl-dock-row\s*\{([^}]*)\}/.exec(controlsCss)![1];
    expect(row).toMatch(/display\s*:\s*flex/);
    expect(row).toMatch(/justify-content\s*:\s*center/);
    expect(row).toMatch(/flex-wrap\s*:\s*wrap/);
    expect(row).toMatch(/gap\s*:\s*8px/);
    expect(controlsCss).toMatch(/\.ctl-dock-row\s*>\s*\*\s*\{[^}]*pointer-events\s*:\s*auto/);
    // 낮은 화면(높이 480 이하): 위 칸은 한 줄 — 낮 안내와 "망원경 보기"가 나란히(틈 8px), 받침이 위 판으로 자라 올라가지 않는다
    const media = (q: string) => {
      const i = controlsCss.indexOf(`@media (${q})`);
      expect(i, q).toBeGreaterThanOrEqual(0);
      let depth = 0;
      let j = controlsCss.indexOf('{', i);
      const start = j;
      for (; j < controlsCss.length; j++) {
        if (controlsCss[j] === '{') depth++;
        else if (controlsCss[j] === '}' && --depth === 0) break;
      }
      return controlsCss.slice(start, j);
    };
    const short = /\.ctl-dock-upper\s*\{([^}]*)\}/.exec(media('max-height: 480px'))![1];
    expect(short).toMatch(/flex-direction\s*:\s*row/);
    expect(short).toMatch(/gap\s*:\s*8px/);
    // 아주 낮은 화면(높이 340 이하): 위 칸은 위 오른쪽 판의 열(216px + 틈 8px)을 비우고, "◀ 하루 … 계절 ▶" 줄은 접는다(날짜 단추는 남는다)
    const tiny = media('max-height: 340px');
    expect(/\.ctl-dock-upper\s*\{([^}]*)\}/.exec(tiny)![1]).toMatch(/max-width\s*:\s*calc\(100% - 224px\)/);
    expect(tiny).toMatch(/\.ctl-steps\s*\{[^}]*display\s*:\s*none/);
  });

  test('at night the prompt is alone in its row and the guidance is hidden; opening a screen hides it', () => {
    walkToTelescope(); // 시작은 서울 21:00
    expect(q('.ctl-guidance').hidden).toBe(true);
    expect(visible(q('.telescope-prompt'))).toBe(true);
    click(q('.telescope-prompt'));
    expect(q('.telescope-prompt').hidden).toBe(true);
  });
});

describe('createApp: target sheet focus (task 7 fix)', () => {
  beforeEach(() => start());
  test('the canvas can take focus, and after 관측 focus goes back to it', () => {
    expect(canvas.getAttribute('tabindex')).toBe('-1');
    const { place, instant } = app.store.get();
    const want = targetHorizontal(targetById('saturn')!, place, instant);
    fake.scene.projectHorizontal.mockImplementation((h) =>
      Math.abs(h.azDeg - want.azDeg) < 1e-6 && Math.abs(h.altDeg - want.altDeg) < 1e-6 ? { x: 300, y: 200 } : null,
    );
    const e = (type: string) => {
      const ev = new MouseEvent(type, { bubbles: true, clientX: 300, clientY: 200 });
      Object.defineProperty(ev, 'pointerId', { value: 7 });
      Object.defineProperty(ev, 'pointerType', { value: 'mouse' });
      canvas.dispatchEvent(ev);
    };
    e('pointerdown');
    e('pointerup');
    expect(document.activeElement).toBe(q('.target-sheet .ts-name'));
    click(byText('관측', q('.target-sheet')));
    // 관측 화면이 열려 초점은 그 이름으로 간다(시트는 부모가 닫힌 것이라 초점을 캔버스로 돌리지 않는다). 사용자가 닫으면 캔버스로 돌아온다.
    expect(document.activeElement).toBe(q('.observe-screen .os-name'));
    click(byText('닫기', q('.observe-screen')));
    expect(document.activeElement).toBe(canvas);
  });
});

describe('createApp: observe screen (task 10)', () => {
  beforeEach(() => start());
  const observeShown = () => !q('.observe-screen').hidden;
  function walkToTelescope() {
    key('keydown', 'KeyW');
    for (let i = 0; i < 120 && !app.explorer.state().nearTelescope; i++) fake.frame(16);
    key('keyup', 'KeyW');
    fake.frame(16);
    expect(app.explorer.state().nearTelescope).toBe(true);
  }
  function openFromSheet(id = 'saturn') {
    const { place, instant } = app.store.get();
    const want = targetHorizontal(targetById(id)!, place, instant);
    fake.scene.projectHorizontal.mockImplementation((h) =>
      Math.abs(h.azDeg - want.azDeg) < 1e-6 && Math.abs(h.altDeg - want.altDeg) < 1e-6 ? { x: 300, y: 200 } : null,
    );
    for (const type of ['pointerdown', 'pointerup']) {
      const ev = new MouseEvent(type, { bubbles: true, clientX: 300, clientY: 200 });
      Object.defineProperty(ev, 'pointerId', { value: 9 });
      Object.defineProperty(ev, 'pointerType', { value: 'mouse' });
      canvas.dispatchEvent(ev);
    }
    click(byText('관측', q('.target-sheet')));
  }

  test('the sheet 관측 opens the screen: it shows the name and APPROX label, the sheet closes, 3D stops, the bottom panel folds', () => {
    openFromSheet();
    expect(app.store.get().targetId).toBe('saturn');
    expect(observeShown()).toBe(true);
    expect(app.overlays.isOpen('observe-screen')).toBe(true);
    expect(q('.target-sheet').hidden).toBe(true);
    expect(q('.observe-screen .os-name').textContent).toBe('토성');
    expect(q('.observe-screen .os-approx').textContent).toBe('눈으로 보는 모습(근사)');
    expect(fake.scene.setRendering).toHaveBeenLastCalledWith(false);
    expect(q('.ctl-bottom').classList.contains('is-compact')).toBe(true);
  });

  test('a row of the list opens it and the list closes', () => {
    walkToTelescope();
    click(q('.telescope-prompt')); // 대상이 없으니 목록
    expect(q('.target-list').hidden).toBe(false);
    click(q<HTMLElement>('.tl-row'));
    expect(observeShown()).toBe(true);
    expect(q('.target-list').hidden).toBe(true);
    expect(app.overlays.isOpen('target-list')).toBe(false);
  });

  test('"다른 대상" opens the list (the observe screen is replaced)', () => {
    openFromSheet();
    click(byText('다른 대상', q('.observe-screen')));
    expect(q('.target-list').hidden).toBe(false);
    expect(observeShown()).toBe(false);
    expect(app.overlays.isOpen('observe-screen')).toBe(false);
  });

  test('the top-left panel stays usable, the bag opens over the screen, and closing the bag does not restart walking (Review Focus 3)', () => {
    openFromSheet();
    expect(q('.ctl-top-left').hasAttribute('inert')).toBe(false);
    const before = { ...walker() };
    click(q('.ctl-equipment'));
    expect(app.overlays.isOpen()).toBe(true);
    escape(); // 가방만 닫힌다
    expect(observeShown()).toBe(true);
    expect(fake.scene.setRendering).toHaveBeenLastCalledWith(false);
    key('keydown', 'KeyS');
    fake.frame(250);
    key('keyup', 'KeyS');
    expect(walker()).toEqual(before);
  });

  test('changing the equipment from the bag while open changes the texts', () => {
    openFromSheet();
    expect(q('.observe-screen .os-easy-text').textContent).toBe('맨눈으로 본 하늘이야.');
    app.store.setEquipment({ kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' });
    rafQueue.splice(0).forEach((cb) => cb(0));
    expect(q('.observe-screen .os-easy-text').textContent).toBe('45배로 보고 있어. 보이는 하늘의 폭은 달 2개쯤이야.');
    expect(q('.observe-screen .os-equip').textContent).toBe('70mm 굴절 망원경 · 20mm');
  });

  test('"다른 도시 살펴보기" opens the map; the screen closes and does not come back when the map closes', () => {
    app.store.setTarget('acrux'); // 서울에서는 지평선 위로 오르지 않는다
    app.observeScreen.open();
    const city = byText('다른 도시 살펴보기', q('.observe-screen'));
    expect(city.hidden).toBe(false);
    click(city);
    expect(app.mapScreen.isOpen()).toBe(true);
    expect(observeShown()).toBe(false);
    click(q('.map-close'));
    expect(observeShown()).toBe(false);
  });

  test('the go-to button stops playback and moves the instant', () => {
    app.store.setInstant(new Date('2026-11-21T03:00:00Z')); // 서울 낮 12시
    app.store.setTarget('saturn');
    app.observeScreen.open();
    const go = q<HTMLButtonElement>('.observe-screen .os-goto');
    expect(go.hidden).toBe(false);
    const before = app.store.get().instant.getTime();
    // 재생이 먼저 멈추고 그다음 순간이 옮겨진다
    const order: string[] = [];
    const stop = vi.spyOn(app.controls, 'stopPlayback').mockImplementation(() => void order.push('stop'));
    app.store.subscribe((_c, changed) => changed.instant && order.push('instant'));
    click(go);
    expect(app.store.get().instant.getTime()).toBeGreaterThan(before);
    expect(order).toEqual(['stop', 'instant']);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  test('the telescope prompt is hidden while the screen is open and comes back when it closes', () => {
    walkToTelescope();
    app.store.setTarget('saturn');
    click(q('.telescope-prompt'));
    expect(observeShown()).toBe(true);
    expect(q('.telescope-prompt').hidden).toBe(true);
    click(byText('닫기', q('.observe-screen')));
    expect(q('.telescope-prompt').hidden).toBe(false);
  });

  test('opening the map over the screen replaces it', () => {
    openFromSheet();
    click(q('.ctl-place'));
    expect(app.mapScreen.isOpen()).toBe(true);
    expect(observeShown()).toBe(false);
  });
});

/** 정렬 자료의 그림 n장(모양만 맞춘 것). */
const shippedArt = (n: number) => Array.from({ length: n }, (_, i) => ({ iau: `T${i}`, file: `t${i}.webp`, pixel: [1, 1] as [number, number], anchors: [] }));

describe('createApp: menu, activity bar and toast (task 11)', () => {
  beforeEach(() => start());
  const menuBtn = () => byText('메뉴', q('.ctl-top-right'));
  const openMenu = () => click(menuBtn());
  const inMenu = (text: string) => byText(text, q('.menu-sheet'));

  test('the top right panel holds only the compass, the mode button and "메뉴"', () => {
    expect([...q('.ctl-top-right').children].map((c) => c.textContent?.replace(/\s+/g, ' ').trim().slice(0, 2))).toEqual(['남 ', '하늘', '메뉴']);
    // 나침반은 누르면 북쪽을 보는 단추가 되었다(글은 그대로 "남 180°").
    expect([...q('.ctl-top-right').querySelectorAll('button')].map((b) => b.textContent)).toEqual(['남 180°', '하늘 보기', '메뉴']);
    expect(menuBtn().getAttribute('aria-haspopup')).toBe('dialog');
  });

  test('"메뉴" opens the menu (aria-expanded true); Escape closes it and focus returns to "메뉴"', () => {
    expect(menuBtn().getAttribute('aria-expanded')).toBe('false');
    openMenu();
    expect(app.menu.isOpen()).toBe(true);
    expect(q('.menu-sheet').hidden).toBe(false);
    expect(menuBtn().getAttribute('aria-expanded')).toBe('true');
    escape();
    expect(app.menu.isOpen()).toBe(false);
    expect(menuBtn().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(menuBtn());
  });

  test('the three toggles live in the menu: lines and names change the scene, auto-sky-view keeps its stored setting', () => {
    openMenu();
    expect(inMenu('별자리 선').getAttribute('aria-pressed')).toBe('true');
    click(inMenu('별자리 이름'));
    expect(fake.scene.setOptions).toHaveBeenLastCalledWith({ lines: true, names: false, art: false });
    click(inMenu('별자리 선'));
    expect(fake.scene.setOptions).toHaveBeenLastCalledWith({ lines: false, names: false, art: false });
    expect(app.controls.options()).toEqual({ lines: false, names: false, art: false });
    expect(inMenu('올려다보면 하늘 보기').getAttribute('aria-pressed')).toBe('true');
    click(inMenu('올려다보면 하늘 보기'));
    expect(inMenu('올려다보면 하늘 보기').getAttribute('aria-pressed')).toBe('false');
    expect(JSON.parse(storage.data.get(SETTINGS_KEY)!)).toEqual({ v: 1, autoSkyView: false, darkSkyNoticeShown: true }); // 이미 한 알림은 그대로 남는다
    expect(app.menu.isOpen()).toBe(true);
  });

  test('the menu reflects options changed elsewhere when it opens', () => {
    app.controls.setOptions({ lines: false, names: true, art: false });
    openMenu();
    expect(inMenu('별자리 선').getAttribute('aria-pressed')).toBe('false');
    expect(inMenu('별자리 이름').getAttribute('aria-pressed')).toBe('true');
  });

  test('a stored auto-sky-view=false shows as not pressed', () => {
    app.destroy();
    document.body.replaceChildren();
    canvas = document.createElement('div');
    canvas.id = 'sky';
    document.body.append(canvas);
    start({ [SETTINGS_KEY]: JSON.stringify({ autoSkyView: false }) });
    openMenu();
    expect(inMenu('올려다보면 하늘 보기').getAttribute('aria-pressed')).toBe('false');
  });

  test('the "올려다보면 하늘 보기" toggle reaches the explorer: off keeps walk mode when looking up, on switches', () => {
    openMenu();
    click(inMenu('올려다보면 하늘 보기')); // off
    app.explorer.look(0, 400);
    expect(app.explorer.state().mode).toBe('walk');
    app.explorer.look(0, -400);
    click(inMenu('올려다보면 하늘 보기')); // on
    app.explorer.look(0, 400);
    expect(app.explorer.state().mode).toBe('sky');
  });

  test('a stored autoSkyView=false reaches the explorer at startup', () => {
    app.destroy();
    document.body.replaceChildren();
    canvas = document.createElement('div');
    canvas.id = 'sky';
    Object.defineProperty(canvas, 'clientWidth', { value: 800 });
    Object.defineProperty(canvas, 'clientHeight', { value: 400 });
    document.body.append(canvas);
    start({ [SETTINGS_KEY]: JSON.stringify({ autoSkyView: false }) });
    app.explorer.look(0, 400);
    expect(app.explorer.state().mode).toBe('walk');
  });

  test('a second click on an item that already closed the menu does not call the callback twice', () => {
    openMenu();
    const b = inMenu('하늘 비교');
    click(b);
    click(b);
    expect(q('.toast').textContent).toBe('아직 준비 중이야.');
    expect(app.menu.isOpen()).toBe(false);
  });

  test('"자료 출처" in the menu opens the sources screen; Escape closes it and focus returns to "메뉴"', () => {
    openMenu();
    click(inMenu('자료 출처'));
    expect(app.menu.isOpen()).toBe(false);
    expect(app.overlays.isOpen('sources-screen')).toBe(true);
    expect(q('.sources-screen').hidden).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(app.overlays.isOpen('sources-screen')).toBe(false);
    expect(document.activeElement).toBe(menuBtn());
  });

  test('alignment data with 9 excluded illustrations: the opened sources screen shows the sentence; closing and reopening keeps it', () => {
    app.destroy();
    document.body.replaceChildren();
    canvas = document.createElement('div');
    canvas.id = 'sky';
    Object.defineProperty(canvas, 'clientWidth', { value: 800 });
    Object.defineProperty(canvas, 'clientHeight', { value: 400 });
    document.body.append(canvas);
    start({}, { art: { items: shippedArt(76), excludedCount: 9 } });
    openMenu();
    click(inMenu('자료 출처'));
    expect(q('.sources-screen').textContent).toContain('원본의 별자리 그림 85장 가운데 9장은 넣지 않았어. 까닭은 저장소의 검토표에 적혀 있어.');
    expect(q('.ss-excluded').hidden).toBe(false);
    app.sourcesScreen.close();
    app.sourcesScreen.open();
    expect(q('.sources-screen').textContent).toContain('원본의 별자리 그림 85장 가운데 9장은 넣지 않았어. 까닭은 저장소의 검토표에 적혀 있어.');
  });

  test('the sources screen updates when the alignment data arrives while it is open, after reopening', () => {
    app.destroy();
    document.body.replaceChildren();
    canvas = document.createElement('div');
    canvas.id = 'sky';
    Object.defineProperty(canvas, 'clientWidth', { value: 800 });
    Object.defineProperty(canvas, 'clientHeight', { value: 400 });
    document.body.append(canvas);
    start({}, { art: 'loading' });
    app.sourcesScreen.open();
    expect(q('.sources-screen').textContent).not.toContain('까닭은 저장소의 검토표');
    app.setArtData({ items: shippedArt(76), excludedCount: 9 });
    app.sourcesScreen.close();
    app.sourcesScreen.open();
    expect(q('.sources-screen').textContent).toContain('원본의 별자리 그림 85장 가운데 9장은 넣지 않았어. 까닭은 저장소의 검토표에 적혀 있어.');
  });

  test('the sources screen shows the excluded-illustration sentence only when the count is above 0', () => {
    openMenu();
    click(inMenu('자료 출처'));
    expect(q('.sources-screen').textContent).not.toContain('까닭은 저장소의 검토표'); // 시험의 앱은 그림 자료 없이 뜬다(0장)
  });

  test('the menu does not open while a screen or a modal is open', () => {
    click(q('.ctl-place')); // map
    app.menu.open();
    expect(app.overlays.isOpen('menu-sheet')).toBe(false);
    expect(app.menu.isOpen()).toBe(false);
    click(q('.ctl-place'));
    app.menu.open();
    expect(app.menu.isOpen()).toBe(true);
    app.menu.close();
    const modal = app.overlays.register('test-modal', 'modal', () => {});
    modal.opened();
    app.menu.open();
    expect(app.menu.isOpen()).toBe(false);
    modal.closed();
  });

  test('a sky tap that hits nothing closes the menu too', () => {
    openMenu();
    for (const type of ['pointerdown', 'pointerup']) {
      const e = new MouseEvent(type, { bubbles: true, clientX: 500, clientY: 300 });
      Object.defineProperty(e, 'pointerId', { value: 9 });
      Object.defineProperty(e, 'pointerType', { value: 'mouse' });
      canvas.dispatchEvent(e);
    }
    expect(app.menu.isOpen()).toBe(false);
  });

  test('aria-expanded of "메뉴" follows 닫기, a chosen item and the target sheet replacing the menu', () => {
    openMenu();
    expect(menuBtn().getAttribute('aria-expanded')).toBe('true');
    click(inMenu('닫기'));
    expect(menuBtn().getAttribute('aria-expanded')).toBe('false');
    openMenu();
    click(inMenu('미션'));
    expect(menuBtn().getAttribute('aria-expanded')).toBe('false');
    openMenu();
    const { place, instant } = app.store.get();
    const want = targetHorizontal(targetById('saturn')!, place, instant);
    fake.scene.projectHorizontal.mockImplementation((h) => (Math.abs(h.azDeg - want.azDeg) < 1e-6 && Math.abs(h.altDeg - want.altDeg) < 1e-6 ? { x: 300, y: 200 } : null));
    for (const type of ['pointerdown', 'pointerup']) {
      const e = new MouseEvent(type, { bubbles: true, clientX: 300, clientY: 200 });
      Object.defineProperty(e, 'pointerId', { value: 11 });
      Object.defineProperty(e, 'pointerType', { value: 'mouse' });
      canvas.dispatchEvent(e);
    }
    expect(app.overlays.isOpen('target-sheet')).toBe(true);
    expect(menuBtn().getAttribute('aria-expanded')).toBe('false');
  });

  test.each(['하늘 비교', '미션'])('"%s" closes the menu and shows the toast "아직 준비 중이야."', (text) => {
    openMenu();
    click(inMenu(text));
    expect(app.menu.isOpen()).toBe(false);
    expect(q('.toast').hidden).toBe(false);
    expect(q('.toast').textContent).toBe('아직 준비 중이야.');
  });

  test('"도감" closes the menu and opens the journal screen; Escape closes it and focus returns to 메뉴', async () => {
    openMenu();
    click(inMenu('도감'));
    expect(app.menu.isOpen()).toBe(false);
    expect(app.journalScreen.isOpen()).toBe(true);
    expect(app.overlays.isOpen('journal-screen')).toBe(true);
    expect(fake.scene.setRendering).toHaveBeenLastCalledWith(false);
    expect(q('.journal-screen').hidden).toBe(false);
    expect(q('.journal-screen h2').textContent).toBe('도감');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(app.journalScreen.isOpen()).toBe(false);
    expect(fake.scene.setRendering).toHaveBeenLastCalledWith(true);
    await Promise.resolve(); // 조율자가 inert 를 뗀 뒤에 옮긴다
    expect(q('.ctl-top-right').hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(menuBtn());
  });

  test('the app creates one journal store and the journal screen shows what it holds', () => {
    expect(app.journal.all()).toEqual([]);
    openMenu();
    click(inMenu('도감'));
    expect(q('.journal-screen .js-notice').textContent).toBe('이 기록은 이 기기의 브라우저에만 저장돼. 브라우저 데이터를 지우면 사라질 수 있어.');
  });

  test('an id that is already in the journal is drawn again, so a second save is never silently dropped', () => {
    const calls: number[] = [];
    const A = 0.1 * 4294967296;
    const B = 0.6 * 4294967296;
    // 첫 기록의 꼬리 여섯 글자, 둘째 기록의 첫 뽑기(같은 꼬리 = 이미 있는 id), 다시 뽑기(다른 꼬리)
    const seq = [A, A, A, A, A, A, A, A, A, A, A, A, B, B, B, B, B, B];
    const spy = vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(((arr: Uint32Array) => { arr[0] = seq[calls.length]; calls.push(1); return arr; }) as never);
    try {
      expect(app.journal.add(app.records.found('Ori')).ok).toBe(true);
      expect(app.journal.add(app.records.found('Ori')).ok).toBe(true);
      expect(app.journal.all()).toHaveLength(2);
      expect(new Set(app.journal.all().map((r) => r.id)).size).toBe(2);
    } finally {
      spy.mockRestore();
    }
  });

  test('eyepiece record → delete it from the journal → 도감에 기록 on the same scene saves again (고칠 차례 B)', () => {
    app.store.setTarget('saturn');
    app.observeScreen.open();
    const recBtn = () => [...document.querySelectorAll<HTMLButtonElement>('.observe-screen button')].find((b) => b.textContent === '도감에 기록')!;
    click(recBtn());
    expect(app.journal.all()).toHaveLength(1);
    app.journal.remove(app.journal.all()[0].id);
    expect(app.journal.all()).toHaveLength(0);
    click(recBtn());
    expect(app.journal.all()).toHaveLength(1);
    expect(document.querySelector('.os-record-status')!.textContent).toBe('도감에 기록했어!');
  });

  test('a record made on the eyepiece screen lands in the journal with the drawn scene, and the journal screen shows it under that target', () => {
    app.store.setTarget('saturn');
    app.observeScreen.open({ zoom: 4 });
    const snap = app.observeScreen.snapshot()!;
    const recBtn = [...document.querySelectorAll<HTMLButtonElement>('.observe-screen button')].find((b) => b.textContent === '도감에 기록')!;
    expect(recBtn).toBeTruthy();
    expect(snap.drew).toBe(true); // 2026-11-20 21:00 서울에 토성이 떠 있다
    click(recBtn);
    expect(document.querySelector('.os-record-status')!.textContent).toBe('도감에 기록했어!');
    const all = app.journal.all();
    expect(all).toHaveLength(1);
    const r = all[0];
    expect(r.kind).toBe('observation');
    if (r.kind !== 'observation') throw new Error('kind');
    expect(r.targetId).toBe('saturn');
    expect(r.state.place.id).toBe(app.store.get().place.id);
    expect(r.state.equipment).toEqual(app.store.get().equipment);
    expect(r.state.zoom).toBe(4);
    expect(r.state.instantIso).toBe(snap.conditions.instant.toISOString());
    app.observeScreen.close();
    openMenu();
    click(inMenu('도감'));
    const cell = [...document.querySelectorAll<HTMLElement>('.journal-screen .js-cell')].find((c) => c.querySelector('.js-cell-name')?.textContent === '토성')!;
    expect(cell.textContent).toContain('기록 1개');
    expect(q('.journal-screen').textContent!.split('기록 1개').length - 1).toBe(1);
  });

  test('opening the menu closes the target sheet, and a sky tap on a target closes the menu', () => {
    const { place, instant } = app.store.get();
    const want = targetHorizontal(targetById('saturn')!, place, instant);
    fake.scene.projectHorizontal.mockImplementation((h) => (Math.abs(h.azDeg - want.azDeg) < 1e-6 && Math.abs(h.altDeg - want.altDeg) < 1e-6 ? { x: 300, y: 200 } : null));
    const tap = (id: number) => {
      for (const type of ['pointerdown', 'pointerup']) {
        const e = new MouseEvent(type, { bubbles: true, clientX: 300, clientY: 200 });
        Object.defineProperty(e, 'pointerId', { value: id });
        Object.defineProperty(e, 'pointerType', { value: 'mouse' });
        canvas.dispatchEvent(e);
      }
    };
    tap(7);
    expect(app.overlays.isOpen('target-sheet')).toBe(true);
    openMenu();
    expect(app.overlays.isOpen('target-sheet')).toBe(false);
    expect(app.overlays.isOpen('menu-sheet')).toBe(true);
    tap(8);
    expect(app.overlays.isOpen('target-sheet')).toBe(true);
    expect(app.overlays.isOpen('menu-sheet')).toBe(false);
  });

  test('the menu closes when a screen opens (the map)', () => {
    openMenu();
    app.mapScreen.open();
    expect(app.menu.isOpen()).toBe(false);
    expect(menuBtn().getAttribute('aria-expanded')).toBe('false');
  });

  test('structure: the activity bar is its own row at the top of the dock upper, above "밤으로 가기" and "망원경 보기"', () => {
    const upper = q('.ctl-dock-upper');
    const bar = q('.activity-bar');
    expect(bar.parentElement).toBe(upper);
    expect(upper.firstElementChild).toBe(bar);
    expect(upper.contains(q('.ctl-guidance'))).toBe(true);
    expect(upper.contains(q('.telescope-prompt'))).toBe(true);
    expect(bar.contains(q('.ctl-guidance'))).toBe(false);
    expect(bar.contains(q('.telescope-prompt'))).toBe(false);
    expect(bar.hidden).toBe(true);
  });

  test('the activity bar shows one activity, hides while a screen is open and returns after', () => {
    app.activityBar.setActive('guide', true);
    app.activityBar.setActive('mission', true);
    expect(q('.activity-bar').hidden).toBe(false);
    expect(app.activityBar.slot('mission').hidden).toBe(false);
    expect(app.activityBar.slot('guide').hidden).toBe(true);
    click(q('.ctl-place'));
    expect(q('.activity-bar').hidden).toBe(true);
    click(q('.ctl-place'));
    expect(q('.activity-bar').hidden).toBe(false);
  });

  test('destroy removes the menu, the bar and the toast', () => {
    app.destroy();
    for (const sel of ['.menu-sheet', '.activity-bar', '.toast']) expect(document.querySelector(sel)).toBeNull();
    start(); // afterEach destroys again
  });
});

describe('createApp: tapping named stars and constellations (task 12)', () => {
  const mkStar = (id: number, hip: number | null, raHours: number, decDeg: number, mag: number): Star => ({ id, hip, raHours, decDeg, mag, ci: 0.5, pmRaMasYr: 0, pmDecMasYr: 0 });
  // 별 1·2: 서울에서 늘 떠 있는 북극 가까운 별(선으로 이어진 별자리). 별 3: 이름에 <b> 가 든 별.
  const SKY_STARS = [mkStar(1, 101, 3, 85, 1.234), mkStar(2, 102, 5, 80, 4.5), mkStar(3, null, 12, 70, 3), mkStar(4, null, 20, 60, 2.04)];
  const CONS: Constellation[] = [{ iau: 'Aaa', nameKo: '가나자리', lines: [[101, 102]] }];
  let sky: SkyData;

  function startSky() {
    sky = {
      stars: SKY_STARS,
      byHip: new Map(SKY_STARS.filter((s) => s.hip !== null).map((s) => [s.hip!, s])),
      names: new Map([[1, 'Polaris'], [3, 'Evil <b>Star</b>'], [4, 'Loner']]),
      constellations: CONS,
    };
    start();
    app.destroy();
    document.body.replaceChildren();
    document.body.append(canvas);
    fake = fakeScene();
    app = createApp({
      scene: fake.scene,
      canvas: canvas as HTMLCanvasElement,
      skyStars: STARS,
      sky,
      storage: memoryStorage(),
      matchMedia: null,
      now: () => NOW,
      requestFrame: (cb) => rafQueue.push(cb),
      cancelFrame: () => void (rafQueue = []),
      observe: { createContext: () => createFakeContext().ctx, canvasSize: () => ({ width: 300, height: 300 }) },
      map: { createContext: () => ({ setTransform: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn() }) as unknown as CanvasRenderingContext2D, mapArea: () => ({ width: 360, height: 180 }) },
    });
  }
  beforeEach(() => {
    startSky();
    vi.mocked(pickSkyModule.pickSky).mockClear();
  });

  function tap(x: number, y: number) {
    const fire = (type: string) => {
      const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
      Object.defineProperty(e, 'pointerId', { value: 7 });
      Object.defineProperty(e, 'pointerType', { value: 'mouse' });
      canvas.dispatchEvent(e);
    };
    fire('pointerdown');
    fire('pointerup');
  }
  const here = (id: number) => starHorizontal(SKY_STARS.find((s) => s.id === id)!, app.store.get().place, app.store.get().instant);
  const near = (a: { azDeg: number; altDeg: number }, b: { azDeg: number; altDeg: number }) => Math.abs(a.azDeg - b.azDeg) < 1e-6 && Math.abs(a.altDeg - b.altDeg) < 1e-6;
  /** 별 1 → (200, 100), 별 2 → (400, 100), 별 3 → (600, 350). 선분은 (200,100)-(400,100). */
  function layout() {
    const h1 = here(1);
    const h2 = here(2);
    const h3 = here(3);
    const h4 = here(4);
    fake.scene.projectUnclipped.mockImplementation((h) =>
      near(h, h1) ? { x: 200, y: 100 } : near(h, h2) ? { x: 400, y: 100 } : near(h, h3) ? { x: 600, y: 350 } : near(h, h4) ? { x: 700, y: 250 } : null,
    );
  }
  const info = () => document.querySelector<HTMLElement>('.info-sheet')!;
  const infoShown = () => !info().hidden;
  const targetShown = () => !document.querySelector<HTMLElement>('.target-sheet')!.hidden;

  test('a tap on a named star opens its sheet; empty space closes it', () => {
    layout();
    tap(705, 253);
    expect(infoShown()).toBe(true);
    expect(info().querySelector('.is-name')!.textContent).toBe('Loner');
    expect(info().textContent).toContain('밝기 2.0등급');
    expect(info().textContent).toContain('출처 있음');
    tap(500, 300);
    expect(infoShown()).toBe(false);
  });

  test('a tap on the middle of a line opens the constellation sheet; 도감에 기록 saves a found record without the placeholder toast', () => {
    layout();
    tap(300, 108);
    expect(info().querySelector('.is-name')!.textContent).toBe('가나자리');
    const rec = byText('도감에 기록', info());
    click(rec);
    expect(infoShown()).toBe(false);
    expect(document.querySelector('.toast')!.textContent).toBe('가나자리를 도감에 기록했어!');
    expect(app.journal.all()).toHaveLength(1);
    expect(document.body.textContent!.split('아직 준비 중이야.').length - 1).toBe(0);
    tap(300, 108);
    click(byText('이것으로 하늘 비교', info()));
    expect(infoShown()).toBe(false);
    // 작업 16B: 자리표시 알림 대신 그 별자리로 같은 대상 하늘 비교가 시작된다
    expect(app.skyCompare!.snapshot()).toMatchObject({ aim: 'sameSubject', subject: { type: 'constellation', iau: 'Aaa' } });
    expect(document.body.textContent!.split('아직 준비 중이야.').length - 1).toBe(0);
  });

  test('a found record has the constellation, the current place and instant, zoom 1; a second tap at the same place and instant says 방금 기록했어. and adds nothing', () => {
    layout();
    tap(300, 108);
    click(byText('도감에 기록', info()));
    const r = app.journal.all()[0];
    expect(r).toMatchObject({ kind: 'found', iau: 'Aaa' });
    if (r.kind !== 'found') throw new Error('kind');
    expect(r.state.zoom).toBe(1);
    expect(r.state.place.id).toBe(app.store.get().place.id);
    expect(r.state.instantIso).toBe(app.store.get().instant.toISOString());
    tap(300, 108);
    click(byText('도감에 기록', info()));
    expect(document.querySelector('.toast')!.textContent).toBe('방금 기록했어.');
    expect(app.journal.all()).toHaveLength(1);
  });

  test('"내 위치"를 옮긴 뒤 같은 순간에 같은 별자리를 기록하면 새 기록이 남는다(장소는 id 가 아니라 값으로 견준다)', () => {
    app.store.setPlace(myPlace(37.5, 127, 'Asia/Seoul'));
    layout();
    tap(300, 108);
    click(byText('도감에 기록', info()));
    expect(app.journal.all()).toHaveLength(1);
    const instant = app.store.get().instant.toISOString();
    app.store.setPlace(myPlace(38.5, 127, 'Asia/Seoul'));
    expect(app.store.get().instant.toISOString()).toBe(instant);
    layout();
    tap(300, 108);
    click(byText('도감에 기록', info()));
    expect(document.querySelector('.toast')!.textContent).not.toBe('방금 기록했어.');
    const all = app.journal.all();
    expect(all).toHaveLength(2);
    expect(all.map((r) => (r.kind === 'found' ? r.state.place.latDeg : null))).toEqual([37.5, 38.5]);
  });

  test('a failed save of a found record uses the failure sentence in the toast', () => {
    layout();
    vi.spyOn(app.journal, 'add').mockReturnValue({ ok: false, reason: 'full' });
    tap(300, 108);
    click(byText('도감에 기록', info()));
    expect(document.querySelector('.toast')!.textContent).toBe('도감이 가득 찼어. 내보낸 뒤 오래된 기록을 지워 줘.');
  });

  test('objectParticle: 받침이 있으면 을, 없으면 를', () => {
    expect(objectParticle('오리온자리')).toBe('를');
    expect(objectParticle('별')).toBe('을');
    expect(objectParticle('가나자리')).toBe('를');
    expect(objectParticle('북두칠성')).toBe('을');
    expect(objectParticle('')).toBe('를');
  });

  test('a tap on a line star opens the star sheet directly (not a candidate list), with a link to its constellation', () => {
    layout();
    tap(203, 100);
    expect(info().querySelector('.is-name')!.textContent).toBe('Polaris');
    expect(info().querySelector<HTMLElement>('.is-heading')!.closest('[hidden]')).not.toBeNull();
    click(byText('가나자리 보기', info()));
    expect(info().querySelector('.is-name')!.textContent).toBe('가나자리');
  });

  test('a target within 22 px wins: only the target sheet opens', () => {
    layout();
    const { place, instant } = app.store.get();
    const want = targetHorizontal(targetById('saturn')!, place, instant);
    const h1 = here(1);
    fake.scene.projectHorizontal.mockImplementation((h) => (near(h, want) ? { x: 205, y: 100 } : null));
    fake.scene.projectUnclipped.mockImplementation((h) => (near(h, h1) ? { x: 200, y: 100 } : null));
    tap(203, 100);
    expect(targetShown()).toBe(true);
    expect(infoShown()).toBe(false);
    expect(pickSkyModule.pickSky).not.toHaveBeenCalled();
  });

  test('the info sheet and the target sheet and the menu close one another', () => {
    layout();
    const { place, instant } = app.store.get();
    const want = targetHorizontal(targetById('saturn')!, place, instant);
    fake.scene.projectHorizontal.mockImplementation((h) => (near(h, want) ? { x: 600, y: 50 } : null));
    tap(600, 50);
    expect(targetShown()).toBe(true);
    tap(205, 103);
    expect(targetShown()).toBe(false);
    expect(infoShown()).toBe(true);
    tap(600, 50);
    expect(infoShown()).toBe(false);
    expect(targetShown()).toBe(true);
    tap(205, 103);
    click(q('.explore-menu-btn')); // 메뉴가 열리면 정보 시트가 닫힌다
    expect(app.menu.isOpen()).toBe(true);
    expect(infoShown()).toBe(false);
    tap(205, 103); // 하늘을 누르면 메뉴가 닫히고 정보 시트가 열린다
    expect(app.menu.isOpen()).toBe(false);
    expect(infoShown()).toBe(true);
  });

  test('with a screen open the tap does nothing', () => {
    layout();
    click(q('.ctl-place'));
    expect(app.mapScreen.isOpen()).toBe(true);
    tap(205, 103);
    expect(infoShown()).toBe(false);
    expect(pickSkyModule.pickSky).not.toHaveBeenCalled();
  });

  test('by day pickSky is not called, but a tap on a target still opens the target sheet', () => {
    layout();
    app.store.setInstant(new Date('2026-11-20T03:00:00Z')); // 서울 정오
    const { place, instant } = app.store.get();
    const up = TARGETS.find((t) => targetHorizontal(t, place, instant).altDeg > 0);
    expect(up).toBeDefined();
    const want = targetHorizontal(up!, place, instant);
    const h1 = here(1);
    fake.scene.projectUnclipped.mockImplementation((h) => (near(h, h1) ? { x: 200, y: 100 } : null));
    tap(205, 103);
    expect(infoShown()).toBe(false);
    expect(pickSkyModule.pickSky).not.toHaveBeenCalled();
    fake.scene.projectHorizontal.mockImplementation((h) => (near(h, want) ? { x: 500, y: 300 } : null));
    tap(500, 300);
    expect(targetShown()).toBe(true);
    expect(pickSkyModule.pickSky).not.toHaveBeenCalled();
  });

  test('the horizontal coordinates of the constellation stars are computed once per (place, instant) over repeated taps', () => {
    layout();
    tap(500, 300);
    const after = starConversionCount();
    expect(after).toBeGreaterThan(0);
    tap(520, 310);
    tap(500, 300);
    expect(starConversionCount()).toBe(after);
  });

  test('an open modal blocks sky taps', () => {
    layout();
    const modal = app.overlays.register('probe-modal', 'modal', () => {});
    modal.opened();
    tap(705, 253);
    expect(infoShown()).toBe(false);
    expect(pickSkyModule.pickSky).not.toHaveBeenCalled();
    modal.closed();
    tap(705, 253);
    expect(infoShown()).toBe(true);
  });

  test('stars are tappable only from star visibility 0.3 on; a target tap works either way', () => {
    layout();
    const { place } = app.store.get();
    // 해가 지는 저녁의 분 단위로, 보임 정도가 처음 0.3 이상이 되는 순간을 찾는다.
    const start = new Date('2026-11-20T08:00:00Z').getTime();
    let above = -1;
    for (let m = 0; m < 240; m++) {
      if (starVisibility(bodyState('sun', place, new Date(start + m * 60_000)).horizontal.altDeg) >= SKY_TAP_MIN_VISIBILITY) {
        above = m;
        break;
      }
    }
    expect(above).toBeGreaterThan(0);
    const tAbove = new Date(start + above * 60_000);
    const tBelow = new Date(start + (above - 1) * 60_000);
    expect(starVisibility(bodyState('sun', place, tBelow).horizontal.altDeg)).toBeLessThan(SKY_TAP_MIN_VISIBILITY);
    for (const [t, called] of [[tBelow, false], [tAbove, true]] as const) {
      vi.mocked(pickSkyModule.pickSky).mockClear();
      app.store.setInstant(t);
      layout();
      tap(705, 253);
      expect(vi.mocked(pickSkyModule.pickSky).mock.calls.length > 0).toBe(called);
      tap(500, 300); // 닫기
      const want = targetHorizontal(targetById('saturn')!, place, t);
      if (want.altDeg > 0) {
        fake.scene.projectHorizontal.mockImplementation((h) => (near(h, want) ? { x: 100, y: 300 } : null));
        tap(100, 300);
        expect(targetShown()).toBe(true);
        fake.scene.projectHorizontal.mockImplementation(() => null);
        tap(500, 300);
      }
    }
  });

  test('a <b> in a star name creates no element', () => {
    layout();
    tap(603, 350);
    expect(info().querySelector('.is-name')!.textContent).toBe('Evil <b>Star</b>');
    expect(info().querySelectorAll('b')).toHaveLength(0);
  });
});

describe('createApp: 장비 고르기 (task 15A)', () => {
  const S70 = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' } as const;
  const bag = () => q('.equipment-bag');
  const item = (name: string) => [...bag().querySelectorAll<HTMLElement>('.eb-item')].find((b) => b.querySelector('.eb-name')!.textContent === name)!;
  const confirm = () => q<HTMLButtonElement>('.equipment-bag .eb-confirm');
  const compareBtn = () => byText('장비 비교', q('.observe-screen'));
  const toastText = () => q('.toast-box').textContent;
  let setEquipmentSpy: ReturnType<typeof vi.spyOn>;
  let equipmentWrites: () => number;

  beforeEach(() => {
    start({ [EQUIPMENT_KEY]: JSON.stringify(S70) });
    app.store.setTarget('saturn');
    app.observeScreen.open();
    setEquipmentSpy = vi.spyOn(app.store, 'setEquipment');
    const writes = () => storage.setItem.mock.calls.filter((c) => c[0] === EQUIPMENT_KEY).length;
    const base = writes();
    equipmentWrites = () => writes() - base;
  });

  test('the eyepiece screen has the 장비 비교 button, enabled once drawn', () => {
    expect(compareBtn().getAttribute('aria-disabled')).toBeNull();
  });

  test('pressing it opens the bag in pick mode over the screen, starting from the current equipment', () => {
    click(compareBtn());
    expect(app.overlays.isOpen('equipment-bag')).toBe(true);
    expect(app.overlays.isOpen('observe-screen')).toBe(true);
    expect(bag().textContent).toContain('비교할 장비를 골라 봐.');
    expect(confirm().textContent).toBe('이 장비와 비교');
    expect(item('70mm 굴절 망원경').getAttribute('aria-pressed')).toBe('true');
  });

  test('picking does not change the conditions or the saved equipment, and the screen behind keeps showing the old one', () => {
    click(compareBtn());
    click(item('203mm 반사 망원경'));
    click(byText('X-Cel LX 9mm · 133배', bag()));
    expect(app.store.get().equipment).toEqual(S70);
    expect(setEquipmentSpy).not.toHaveBeenCalled();
    expect(equipmentWrites()).toBe(0);
    expect(q('.observe-screen .os-equip').textContent).toBe('70mm 굴절 망원경 · 20mm');
    expect(bag().hidden).toBe(false);
  });

  test('confirming a different instrument closes the bag, leaves the conditions alone and opens the comparison (startEquipmentComparison)', () => {
    click(compareBtn());
    click(item('203mm 반사 망원경'));
    click(confirm());
    expect(bag().hidden).toBe(true);
    expect(toastText()).toBe('');
    expect(app.store.get().equipment).toEqual(S70);
    expect(setEquipmentSpy).not.toHaveBeenCalled();
    expect(equipmentWrites()).toBe(0);
    // 15B: 접안경 화면 대신 비교 화면이 열린다
    expect(app.overlays.isOpen('observe-screen')).toBe(false);
    expect(app.overlays.isOpen('compare-screen')).toBe(true);
  });

  test('confirming the same instrument says so inside the bag and keeps it open', () => {
    click(compareBtn());
    click(confirm());
    expect(bag().hidden).toBe(false);
    expect(q('.equipment-bag .eb-notice').textContent).toBe('다른 장비를 골라야 비교할 수 있어.');
    expect(q('.equipment-bag .eb-notice').closest('[role="status"]')).not.toBeNull();
    expect(toastText()).toBe('');
    // 다른 것을 고르면 이어진다
    click(item('쌍안경'));
    click(confirm());
    expect(bag().hidden).toBe(true);
    expect(app.overlays.isOpen('compare-screen')).toBe(true);
  });

  test('the same scope with a different eyepiece counts as different', () => {
    click(compareBtn());
    click(byText('10mm · 90배', bag()));
    click(confirm());
    expect(bag().hidden).toBe(true);
    expect(app.overlays.isOpen('compare-screen')).toBe(true);
  });

  test.each([
    ['닫기', () => click(byText('닫기', bag()))],
    ['Escape', () => escape()],
  ])('%s cancels: nothing changes and the focus is back on 장비 비교', (_n, act) => {
    click(compareBtn());
    click(item('203mm 반사 망원경'));
    act();
    expect(bag().hidden).toBe(true);
    expect(app.overlays.isOpen('observe-screen')).toBe(true);
    expect(app.store.get().equipment).toEqual(S70);
    expect(equipmentWrites()).toBe(0);
    expect(toastText()).toBe('');
    expect(document.activeElement).toBe(compareBtn());
  });

  test('another screen replacing the eyepiece screen cancels the pick without taking the focus', () => {
    click(compareBtn());
    click(byText('다른 대상', q('.observe-screen')));
    expect(bag().hidden).toBe(true);
    expect(toastText()).toBe('');
    expect(document.activeElement).not.toBe(compareBtn());
  });

  test('after a pick session the normal bag still changes and saves the equipment', () => {
    click(compareBtn());
    escape();
    click(q('.ctl-equipment'));
    expect(confirm().hidden).toBe(true);
    click(item('203mm 반사 망원경'));
    expect(app.store.get().equipment).toEqual({ kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'starsense-8-25mm' });
    expect(equipmentWrites()).toBe(1);
  });

  test('the button is disabled right after a condition change and does nothing', () => {
    app.store.setInstant(new Date(NOW.getTime() + 3600_000));
    expect(compareBtn().getAttribute('aria-disabled')).toBe('true');
    click(compareBtn());
    expect(app.overlays.isOpen('equipment-bag')).toBe(false);
  });
});

describe('createApp: 장비 비교 화면 (task 15B)', () => {
  const S70 = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' } as const;
  const S203X = { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'xcel-lx-9mm' } as const;
  const bag = () => q('.equipment-bag');
  const item = (name: string) => [...bag().querySelectorAll<HTMLElement>('.eb-item')].find((b) => b.querySelector('.eb-name')!.textContent === name)!;
  const confirm = () => q<HTMLButtonElement>('.equipment-bag .eb-confirm');
  const cs = () => q('.compare-screen');
  const toastText = () => q('.toast-box').textContent;
  let setEquipmentSpy: ReturnType<typeof vi.spyOn>;

  /** 접안경 화면(70mm·20mm, 확대 zoomClicks 번) → 장비 비교 → 203mm·X-Cel → 비교 화면. */
  function openComparison(zoomClicks = 0) {
    for (let i = 0; i < zoomClicks; i++) {
      click(byText(['가까이 보기', '더 가까이', '실제 크기로'][i], q('.observe-screen')));
      for (const cb of rafQueue.splice(0)) cb(0);
    }
    click(byText('장비 비교', q('.observe-screen')));
    click(item('203mm 반사 망원경'));
    click(byText('X-Cel LX 9mm · 133배', bag()));
    click(confirm());
  }

  beforeEach(() => {
    start({ [EQUIPMENT_KEY]: JSON.stringify(S70) });
    app.store.setTarget('saturn');
    app.observeScreen.open();
    setEquipmentSpy = vi.spyOn(app.store, 'setEquipment');
  });

  test('the comparison opens with the same target, place, instant and zoom and the two instruments; the conditions never change', () => {
    const before = structuredClone(app.store.get());
    openComparison(1);
    expect(app.compareScreen.isOpen()).toBe(true);
    expect(app.observeScreen.isOpen()).toBe(false);
    expect(cs().querySelector('.cs-name')!.textContent).toBe('토성 비교');
    const captions = [...cs().querySelectorAll('.cs-caption')].map((c) => c.textContent);
    expect(captions).toEqual(['70mm 굴절 망원경 · 20mm', '203mm 반사 망원경 · X-Cel LX 9mm']);
    expect(cs().querySelector('.cs-zoom-btn')!.textContent).toBe('더 가까이'); // 확대 4 에서 왔다
    expect(app.store.get()).toEqual(before);
    expect(setEquipmentSpy).not.toHaveBeenCalled();
    expect(app.overlays.needsCompactBottom()).toBe(true);
  });

  test('playback is locked while it is open and released after closing', () => {
    openComparison();
    const lockSpy = vi.spyOn(app.controls, 'setPlaybackLocked');
    click(byText('닫기', cs()));
    expect(lockSpy).toHaveBeenCalledWith(false);
  });

  test('opening locks playback', () => {
    const lockSpy = vi.spyOn(app.controls, 'setPlaybackLocked');
    openComparison();
    expect(lockSpy).toHaveBeenCalledWith(true);
    expect(lockSpy).not.toHaveBeenCalledWith(false);
  });

  test('saving puts one valid equipment comparison in the journal with the current zoom', () => {
    openComparison();
    click(q('.cs-zoom-btn'));
    for (const cb of rafQueue.splice(0)) cb(0); // 새 확대로 그린 뒤에 저장한다(고칠 차례 B)
    click(byText('도감에 기록', cs()));
    const all = app.journal.all();
    expect(all).toHaveLength(1);
    const r = all[0];
    expect(r.kind).toBe('comparison');
    if (r.kind !== 'comparison') return;
    expect(isValidComparison(r)).toBe(true);
    expect(r.varies).toBe('equipment');
    expect(r.subject).toEqual({ type: 'target', id: 'saturn' });
    expect(r.a.equipment).toEqual(S70);
    expect(r.b.equipment).toEqual(S203X);
    expect(r.a.zoom).toBe(4);
    expect(r.b.zoom).toBe(4);
    expect(r.a.instantIso).toBe(app.store.get().instant.toISOString());
    expect(cs().querySelector('[role="status"]')!.textContent).toBe('비교를 도감에 기록했어!');
    expect(app.store.get().equipment).toEqual(S70);
  });

  test('save → delete that comparison from the journal → 도감에 기록 saves again (고칠 차례 B)', () => {
    openComparison();
    click(byText('도감에 기록', cs()));
    expect(app.journal.all()).toHaveLength(1);
    expect(q('.cs-save-btn').textContent).toBe('기록했어');
    app.journal.remove(app.journal.all()[0].id);
    expect(q('.cs-save-btn').textContent).toBe('도감에 기록');
    click(byText('도감에 기록', cs()));
    expect(app.journal.all()).toHaveLength(1);
    expect(cs().querySelector('[role="status"]')!.textContent).toBe('비교를 도감에 기록했어!');
  });

  test('a user close reopens the eyepiece screen at the comparison zoom with focus on the target name', () => {
    openComparison(1);
    click(q('.cs-zoom-btn')); // 4 → 16
    click(byText('닫기', cs()));
    expect(app.compareScreen.isOpen()).toBe(false);
    expect(app.observeScreen.isOpen()).toBe(true);
    expect(app.observeScreen.snapshot()!.zoom).toBe(16);
    expect(document.activeElement).toBe(q('.observe-screen .os-name'));
    expect(app.store.get().equipment).toEqual(S70);
  });

  test('Escape also returns to the eyepiece screen', () => {
    openComparison();
    escape();
    expect(app.observeScreen.isOpen()).toBe(true);
    expect(document.activeElement).toBe(q('.observe-screen .os-name'));
  });

  test.each([
    ['instant', () => app.store.setInstant(new Date(NOW.getTime() + 3600_000))],
    ['place', () => app.store.setPlace(PLACES.find((p) => p.id === 'sydney')!)],
    ['equipment', () => app.store.setEquipment({ kind: 'eye' })],
    ['target', () => app.store.setTarget('moon')],
  ])('a change of %s closes it with the toast and does not reopen the eyepiece screen', (_n, change) => {
    openComparison();
    const lockSpy = vi.spyOn(app.controls, 'setPlaybackLocked');
    change();
    expect(app.compareScreen.isOpen()).toBe(false);
    expect(app.observeScreen.isOpen()).toBe(false);
    expect(toastText()).toBe('조건이 바뀌어서 비교를 닫았어.');
    expect(lockSpy).toHaveBeenCalledWith(false);
  });

  test('closing on a condition change leaves the focus on the time slider when it was there', () => {
    openComparison();
    const slider = q<HTMLInputElement>('.ctl-slider');
    slider.focus();
    expect(document.activeElement).toBe(slider);
    app.store.setInstant(new Date(NOW.getTime() + 3600_000));
    expect(app.compareScreen.isOpen()).toBe(false);
    expect(document.activeElement).toBe(slider);
  });

  test('closing on a condition change moves the focus to the sky canvas when it was inside the comparison', () => {
    openComparison();
    expect(cs().contains(document.activeElement)).toBe(true);
    app.store.setInstant(new Date(NOW.getTime() + 3600_000));
    expect(document.activeElement).toBe(canvas);
  });

  test('after it closed, condition changes do nothing more', () => {
    openComparison();
    click(byText('닫기', cs()));
    app.store.setInstant(new Date(NOW.getTime() + 3600_000));
    expect(toastText()).toBe('');
    expect(app.observeScreen.isOpen()).toBe(true);
  });

  test('another screen (the map) replacing it does not reopen the eyepiece screen', () => {
    openComparison();
    app.mapScreen.open();
    expect(app.compareScreen.isOpen()).toBe(false);
    expect(app.observeScreen.isOpen()).toBe(false);
    expect(app.mapScreen.isOpen()).toBe(true);
  });

  test('the menu cannot open while the comparison is open', () => {
    openComparison();
    expect(q('.ctl-top-right').hasAttribute('inert')).toBe(true);
  });

  // 고르는 동안(가방은 sheet: 아래 판과 접안경 화면은 그대로 쓸 수 있다) 시각이나 확대가 바뀌면, 비교는 확인하는 때의 것으로 연다.
  /** 고르기에서 203mm·X-Cel 을 고르고 "이 장비와 비교". */
  function pickAndConfirm() {
    click(item('203mm 반사 망원경'));
    click(byText('X-Cel LX 9mm · 133배', bag()));
    click(confirm());
  }
  const savedPair = () => {
    click(byText('도감에 기록', cs()));
    const r = app.journal.all()[0];
    if (r?.kind !== 'comparison') throw new Error('no comparison record');
    return r;
  };

  test('playback left running while the picker is open: the comparison opens at the instant of the confirmation, then time stops', () => {
    const t0 = app.store.get().instant.getTime();
    click(byText('장비 비교', q('.observe-screen')));
    expect(app.overlays.isOpen('equipment-bag')).toBe(true);
    const play = byText('하룻밤 흘려보내기', q('.ctl-bottom'));
    expect(play.closest('[inert]')).toBeNull();
    expect(play.getAttribute('aria-disabled')).toBeNull();
    click(play);
    for (let i = 0; i < 5; i++) for (const cb of rafQueue.splice(0)) cb(i * 1000);
    const t1 = app.store.get().instant.getTime();
    expect(t1).toBeGreaterThan(t0);
    pickAndConfirm();
    expect(app.compareScreen.isOpen()).toBe(true);
    for (let i = 5; i < 10; i++) for (const cb of rafQueue.splice(0)) cb(i * 1000);
    expect(app.store.get().instant.getTime()).toBe(t1); // 비교가 열리면 재생은 멈춘다
    expect(app.compareScreen.isOpen()).toBe(true);
    const r = savedPair();
    expect(r.a.instantIso).toBe(new Date(t1).toISOString());
    expect(r.b.instantIso).toBe(new Date(t1).toISOString());
    expect(isValidComparison(r)).toBe(true);
  });

  test('the time slider moved while the picker is open: the comparison uses the new instant', () => {
    click(byText('장비 비교', q('.observe-screen')));
    const slider = q<HTMLInputElement>('.ctl-slider');
    expect(slider.closest('[inert]')).toBeNull();
    slider.value = String(23 * 60);
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    const t1 = app.store.get().instant.toISOString();
    expect(t1).not.toBe(NOW.toISOString());
    pickAndConfirm();
    expect(app.compareScreen.isOpen()).toBe(true);
    const r = savedPair();
    expect([r.a.instantIso, r.b.instantIso]).toEqual([t1, t1]);
  });

  test('the zoom changed on the eyepiece screen while the picker is open: the comparison uses the new zoom', () => {
    click(byText('장비 비교', q('.observe-screen')));
    const closer = byText('가까이 보기', q('.observe-screen'));
    expect(closer.closest('[inert]')).toBeNull();
    click(closer);
    pickAndConfirm();
    expect(app.compareScreen.isOpen()).toBe(true);
    expect(cs().querySelector('.cs-zoom-btn')!.textContent).toBe('더 가까이'); // 확대 4 에서 열렸다
    const r = savedPair();
    expect([r.a.zoom, r.b.zoom]).toEqual([4, 4]);
  });
});

describe('createApp: sky comparison display and wiring (task 16B)', () => {
  let realSky: SkyData;
  let nowSpy: ReturnType<typeof vi.spyOn>;
  let clockMs = 0;
  const SEOUL = placeById('seoul')!;
  const SYDNEY = placeById('sydney')!;
  const T0 = new Date('2026-01-15T12:00:00Z');

  beforeEach(async () => {
    realSky ??= await loadSkyData((async (input: RequestInfo | URL) => {
      const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch);
    // 다시 찍는 간격(100ms)을 재는 시계: 프레임을 돌릴 때마다(pump) 1초씩 간다. 누름의 길이(탭)는 0 으로 둔다.
    clockMs = 0;
    nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => clockMs);
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true });
    fake = fakeScene();
    storage = memoryStorage();
    rafQueue = [];
    app = createApp({
      scene: fake.scene,
      canvas: canvas as HTMLCanvasElement,
      skyStars: STARS,
      sky: realSky,
      storage,
      matchMedia: null,
      now: () => NOW,
      requestFrame: (cb) => rafQueue.push(cb),
      cancelFrame: () => void (rafQueue = []),
      observe: { createContext: () => createFakeContext().ctx, canvasSize: () => ({ width: 300, height: 300 }) },
      map: { createContext: () => ({ setTransform: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn() }) as unknown as CanvasRenderingContext2D, mapArea: () => ({ width: 360, height: 180 }) },
    });
    app.store.setPlace(SEOUL);
    app.store.setInstant(T0);
  });
  afterEach(() => {
    nowSpy.mockRestore();
  });

  const pump = () => {
    for (let i = 0; i < 20 && rafQueue.length > 0; i++) {
      clockMs += 1000;
      for (const cb of rafQueue.splice(0)) cb(clockMs);
    }
  };
  const sc = () => app.skyCompare!;
  const menuItem = (text: string) => byText(text, q('.menu-sheet'));
  const openMenu = () => click(byText('메뉴', q('.ctl-top-right')));
  const modeBtn = () => q('.explore-mode-btn');
  const toastText = () => q('.toast-box').textContent;
  const lastCapture = () => fake.scene.captureStill.mock.calls.at(-1) as unknown as [{ place: Place; when: Date; view: View; options: { lines: boolean; names: boolean } }, HTMLCanvasElement];
  function tapTarget(id: string) {
    const { place, instant } = app.store.get();
    const want = targetHorizontal(targetById(id)!, place, instant);
    fake.scene.projectHorizontal.mockImplementation((h) => (Math.abs(h.azDeg - want.azDeg) < 1e-6 && Math.abs(h.altDeg - want.altDeg) < 1e-6 ? { x: 300, y: 200 } : null));
    for (const type of ['pointerdown', 'pointerup']) {
      const e = new MouseEvent(type, { bubbles: true, clientX: 300, clientY: 200 });
      Object.defineProperty(e, 'pointerId', { value: 21 });
      Object.defineProperty(e, 'pointerType', { value: 'mouse' });
      canvas.dispatchEvent(e);
    }
  }

  test('menu "하늘 비교" starts a same-direction comparison of the sky: menu closes, the mode button and playback are disabled', () => {
    expect(sc().active()).toBe(false);
    openMenu();
    click(menuItem('하늘 비교'));
    expect(app.menu.isOpen()).toBe(false);
    expect(sc().active()).toBe(true);
    expect(sc().snapshot()).toMatchObject({ aim: 'sameDirection', subject: { type: 'sky' } });
    expect(app.explorer.state().mode).toBe('sky');
    expect(modeBtn().getAttribute('aria-disabled')).toBe('true');
    click(modeBtn());
    expect(app.explorer.state().mode).toBe('sky');
    for (const b of q('.ctl-bottom').querySelectorAll('[aria-pressed]')) expect(b.getAttribute('aria-disabled')).toBe('true');
    expect(q('.sky-compare-bar .sc-state').textContent).toBe('처음 하늘을 기억했어. 장소나 시간을 한 가지만 바꿔 봐.');
    expect(fake.scene.setSteadyView).toHaveBeenLastCalledWith(true);
  });

  test('the compass during a same-direction comparison turns to north and the still is retaken', () => {
    openMenu();
    click(menuItem('하늘 비교'));
    pump();
    const captures = fake.scene.captureStill.mock.calls.length;
    click(q('.ctl-compass'));
    fake.frame(300, 3);
    pump();
    expect(app.explorer.state().view.azDeg).toBe(0);
    expect(fake.scene.captureStill.mock.calls.length).toBeGreaterThan(captures);
    expect(lastCapture()[0].view.azDeg).toBe(0);
  });

  test('the compass does nothing during a same-subject comparison (the view is locked on the subject)', () => {
    sc().start('sameSubject', { type: 'constellation', iau: 'Ori' });
    pump();
    const az = app.explorer.state().view.azDeg;
    expect(Math.round(az) % 360).not.toBe(0);
    click(q('.ctl-compass'));
    fake.frame(300, 3);
    expect(app.explorer.state().view.azDeg).toBe(az);
  });

  test('menu "하늘 비교" during an active comparison only shows "이미 비교하고 있어." and does not restart', () => {
    openMenu();
    click(menuItem('하늘 비교'));
    const captures = fake.scene.captureStill.mock.calls.length;
    const a = sc().snapshot()!.a;
    app.store.setInstant(new Date(T0.getTime() + 3600_000));
    openMenu();
    click(menuItem('하늘 비교'));
    expect(toastText()).toBe('이미 비교하고 있어.');
    expect(sc().snapshot()!.a).toEqual({ ...a, view: sc().snapshot()!.a.view });
    expect(sc().snapshot()!.varies).toBe('instant');
    expect(fake.scene.captureStill.mock.calls.length).toBe(captures); // 다시 시작하지 않았다(시작의 찍기가 없다)
    expect(sc().snapshot()!.a.instantIso).toBe(T0.toISOString());
  });

  test('the target sheet has "이것으로 하늘 비교" (not for the Sun): it closes the sheet and starts a same-subject comparison on that target', () => {
    tapTarget('orion-nebula');
    expect(app.overlays.isOpen('target-sheet')).toBe(true);
    const b = byText('이것으로 하늘 비교', q('.target-sheet'));
    expect(b.classList.contains('ctl-btn')).toBe(true);
    click(b);
    expect(app.overlays.isOpen('target-sheet')).toBe(false);
    expect(sc().snapshot()).toMatchObject({ aim: 'sameSubject', subject: { type: 'target', id: 'orion-nebula' } });
    sc().stop();
    // 해: 단추가 숨는다
    const { place, instant } = app.store.get();
    const sun = bodyState('sun', place, instant).horizontal;
    fake.scene.projectHorizontal.mockImplementation((h) => (Math.abs(h.azDeg - sun.azDeg) < 1e-6 && Math.abs(h.altDeg - sun.altDeg) < 1e-6 ? { x: 300, y: 200 } : null));
    app.store.setInstant(new Date('2026-01-15T03:00:00Z')); // 서울 정오: 해가 떠 있다
    const sunNow = bodyState('sun', app.store.get().place, app.store.get().instant).horizontal;
    fake.scene.projectHorizontal.mockImplementation((h) => (Math.abs(h.azDeg - sunNow.azDeg) < 1e-6 && Math.abs(h.altDeg - sunNow.altDeg) < 1e-6 ? { x: 300, y: 200 } : null));
    for (const type of ['pointerdown', 'pointerup']) {
      const e = new MouseEvent(type, { bubbles: true, clientX: 300, clientY: 200 });
      Object.defineProperty(e, 'pointerId', { value: 22 });
      Object.defineProperty(e, 'pointerType', { value: 'mouse' });
      canvas.dispatchEvent(e);
    }
    expect(q('.target-sheet .ts-name').textContent).toBe('해');
    const sunBtn = byText('이것으로 하늘 비교', q('.target-sheet'));
    expect(sunBtn.closest('[hidden]')).not.toBeNull();
  });

  test('a second start replaces the running comparison (the state stops first); the menu and sheets close', () => {
    openMenu();
    click(menuItem('하늘 비교'));
    tapTarget('orion-nebula');
    click(byText('이것으로 하늘 비교', q('.target-sheet')));
    expect(sc().snapshot()).toMatchObject({ aim: 'sameSubject', subject: { type: 'target', id: 'orion-nebula' } });
    expect(app.menu.isOpen()).toBe(false);
    expect(document.querySelectorAll('.sky-compare-bar').length).toBe(1);
  });

  test('wide: the body gets sky-compare-side, the scene is resized and occluders re-sent; the still is retaken on the next frame', () => {
    fake.scene.resize.mockClear();
    fake.scene.setLabelOccluders.mockClear();
    openMenu();
    click(menuItem('하늘 비교'));
    expect(document.body.classList.contains('sky-compare-side')).toBe(true);
    expect(fake.scene.resize).toHaveBeenCalled();
    expect(fake.scene.setLabelOccluders).toHaveBeenCalled();
    const n = fake.scene.captureStill.mock.calls.length;
    pump();
    expect(fake.scene.captureStill.mock.calls.length).toBe(n + 1);
    expect(sc().still().hidden).toBe(false);
    expect([...document.querySelectorAll('.sky-compare-caption .scc-head')].map((e) => e.textContent)).toEqual(['처음', '지금']);
    expect(q('.scc-a .scc-line').textContent).toBe('서울 · 2026-01-15 21:00');
    sc().stop();
    expect(document.body.classList.contains('sky-compare-side')).toBe(false);
    expect(sc().still().hidden).toBe(true);
    expect(document.querySelector('.sky-compare-caption')).toBeNull();
    expect(modeBtn().getAttribute('aria-disabled')).toBeNull();
    for (const b of q('.ctl-bottom').querySelectorAll('[aria-pressed]')) expect(b.hasAttribute('aria-disabled')).toBe(false);
  });

  test('narrow (360x640): one compact panel — sky-compare-alt on the body, "처음"/"지금" in the bar\'s button row before 도감에 기록/그만두기; gone after stop', () => {
    Object.defineProperty(window, 'innerWidth', { value: 360, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 640, configurable: true });
    openMenu();
    click(menuItem('하늘 비교'));
    expect(document.body.classList.contains('sky-compare-alt')).toBe(true);
    const row = q('.sky-compare-bar .sc-buttons');
    expect([...row.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['처음', '지금', '도감에 기록', '장소 되돌리기', '시간 되돌리기', '그만두기']);
    expect(q('.ctl-dock-upper').querySelector(':scope > .sky-compare-toggle')).toBeNull();
    sc().stop();
    expect(document.body.classList.contains('sky-compare-alt')).toBe(false);
    expect(document.querySelector('.sky-compare-toggle')).toBeNull();
  });

  test('narrow (360x640): no class, "처음"/"지금" switch the overlay', () => {
    Object.defineProperty(window, 'innerWidth', { value: 360, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 640, configurable: true });
    openMenu();
    click(menuItem('하늘 비교'));
    expect(document.body.classList.contains('sky-compare-side')).toBe(false);
    expect(sc().still().hidden).toBe(true);
    click(byText('처음', q('.sky-compare-toggle')));
    expect(sc().showing()).toBe('frozen');
    expect(sc().still().hidden).toBe(false);
    expect(byText('처음', q('.sky-compare-toggle')).getAttribute('aria-pressed')).toBe('true');
    click(byText('지금', q('.sky-compare-toggle')));
    expect(sc().still().hidden).toBe(true);
  });

  test('same subject (Orion), Seoul → Sydney through the map: "서울 → 시드니", lines in their own box with basis words, save lands in the journal and in its constellation cell', () => {
    sc().start('sameSubject', { type: 'constellation', iau: 'Ori' });
    expect(q('.sky-compare-bar .sc-aim').textContent).toBe('가운데에 오리온자리를 두고 보고 있어.');
    click(q('.ctl-place'));
    expect(app.mapScreen.isOpen()).toBe(true);
    expect(sc().still().hidden).toBe(true); // 화면이 열린 동안 숨는다
    expect(document.body.classList.contains('sky-compare-side')).toBe(true); // 클래스는 둔다(화면 밑에서 렌더러 크기를 바꾸지 않는다)
    const resizes = fake.scene.resize.mock.calls.length;
    app.store.setPlace(SYDNEY);
    const captures = fake.scene.captureStill.mock.calls.length;
    pump();
    expect(fake.scene.captureStill.mock.calls.length).toBe(captures); // 화면이 열린 동안 찍지 않는다
    click(q('.ctl-place'));
    expect(app.mapScreen.isOpen()).toBe(false);
    expect(document.body.classList.contains('sky-compare-side')).toBe(true);
    expect(fake.scene.resize.mock.calls.length).toBe(resizes); // 지도를 열고 닫아도 렌더러 크기는 그대로
    pump();
    expect(fake.scene.captureStill.mock.calls.length).toBeGreaterThan(captures);
    // 정지 화면은 서울에서 처음 순간의 오리온자리로
    const [req] = lastCapture();
    expect(req.place.id).toBe('seoul');
    expect(req.view.azDeg).toBeCloseTo(aimAtSubject({ type: 'constellation', iau: 'Ori' }, SEOUL, T0, realSky, req.view.fovDeg).view.azDeg, 6);
    expect(q('.sky-compare-bar .sc-state').textContent).toBe('서울 → 시드니 · 같은 순간');
    const box = q('.sky-compare-lines');
    expect(box.getAttribute('role')).toBe('list');
    expect(q('.activity-compare').querySelector('.sc-lines')).toBeNull();
    const lines = [...box.querySelectorAll('.sc-line')];
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThanOrEqual(3);
    for (const l of lines) expect(['계산', '출처 있음', '근사', '가정']).toContain(l.querySelector('.os-row-basis')!.textContent);
    expect(q('.scc-b .scc-line').textContent).toMatch(/^시드니 · /);

    click(byText('도감에 기록', q('.sky-compare-bar')));
    expect(q('.sky-compare-bar .sc-result').textContent).toBe('비교를 도감에 기록했어!');
    const all = app.journal.all();
    expect(all).toHaveLength(1);
    const rec = all[0];
    expect(rec.kind === 'comparison' && isValidComparison(rec)).toBe(true);
    expect(rec).toMatchObject({ kind: 'comparison', aim: 'sameSubject', varies: 'place', subject: { type: 'constellation', iau: 'Ori' } });

    // 도감: 별자리 칸 → 오리온자리 칸에 "장소 비교"
    app.journalScreen.open('constellations');
    const cell = [...document.querySelectorAll<HTMLElement>('.journal-screen .js-cell')].find((c) => c.querySelector('.js-cell-name')?.textContent === '오리온자리')!;
    expect(cell.tagName).toBe('BUTTON');
    click(cell);
    expect(q('.journal-screen .js-records').textContent).toContain('장소 비교');
    expect(sc().still().hidden).toBe(true);
    expect(q('.sky-compare-lines').classList.contains('is-paused')).toBe(true);
    app.journalScreen.close();
    expect(sc().active()).toBe(true);
    expect(sc().still().hidden).toBe(false);
  });

  test('고칠 차례 B: save → delete that comparison from the journal → back in the comparison 도감에 기록 saves again', () => {
    openMenu();
    click(menuItem('하늘 비교'));
    app.store.setInstant(new Date(T0.getTime() + 2 * 3600_000));
    click(byText('도감에 기록', q('.sky-compare-bar')));
    expect(app.journal.all()).toHaveLength(1);
    app.journal.remove(app.journal.all()[0].id);
    expect(app.journal.all()).toHaveLength(0);
    expect(q('.sky-compare-bar .sc-result').textContent).toBe('');
    click(byText('도감에 기록', q('.sky-compare-bar')));
    expect(app.journal.all()).toHaveLength(1);
    expect(q('.sky-compare-bar .sc-result').textContent).toBe('비교를 도감에 기록했어!');
  });

  test('고칠 차례 B: "그만두기" from the keyboard leaves focus on the menu button, not <body>', () => {
    openMenu();
    click(menuItem('하늘 비교'));
    const stopBtn = byText('그만두기', q('.sky-compare-bar'));
    stopBtn.focus();
    click(stopBtn);
    expect(sc().active()).toBe(false);
    expect(document.activeElement).toBe(byText('메뉴', q('.ctl-top-right')));
  });

  test('an instant comparison of the sky is saved and appears under "하늘 비교" as "시간 비교"', () => {
    openMenu();
    click(menuItem('하늘 비교'));
    app.store.setInstant(new Date(T0.getTime() + 2 * 3600_000));
    click(byText('도감에 기록', q('.sky-compare-bar')));
    const all = app.journal.all();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ kind: 'comparison', varies: 'instant', subject: { type: 'sky' } });
    app.journalScreen.open('sky');
    expect(q('.journal-screen .js-scroll').textContent).toContain('시간 비교');
  });

  test('both conditions changed: the undo buttons show and save is off; undo time returns to a place comparison', () => {
    openMenu();
    click(menuItem('하늘 비교'));
    app.store.setPlace(SYDNEY);
    app.store.setInstant(new Date(T0.getTime() + 3600_000));
    expect(q('.sky-compare-bar .sc-state').textContent).toBe('한 가지만 바꿔야 비교할 수 있어.');
    const undoTime = byText('시간 되돌리기', q('.sky-compare-bar'));
    expect(byText('장소 되돌리기', q('.sky-compare-bar')).hidden).toBe(false);
    expect(byText('도감에 기록', q('.sky-compare-bar')).hidden).toBe(true);
    click(undoTime);
    expect(q('.sky-compare-bar .sc-state').textContent).toBe('서울 → 시드니 · 같은 순간');
  });

  test('toggling a display option calls optionsChanged and the next capture carries the new options', () => {
    openMenu();
    click(menuItem('하늘 비교'));
    pump();
    const spy = vi.spyOn(sc(), 'optionsChanged');
    const n = fake.scene.captureStill.mock.calls.length;
    openMenu();
    click(menuItem('별자리 이름'));
    expect(spy).toHaveBeenCalledTimes(1);
    pump();
    expect(fake.scene.captureStill.mock.calls.length).toBe(n + 1);
    expect(lastCapture()[0].options).toEqual({ lines: true, names: false, art: false });
    app.controls.setOptions({ lines: false, names: true, art: false }); // 메뉴 밖에서 바꿔도
    expect(spy).toHaveBeenCalledTimes(2);
    pump();
    expect(lastCapture()[0].options).toEqual({ lines: false, names: true, art: false });
  });

  test('the eyepiece screen can open during a comparison; after it closes the comparison continues with playback locked and the steady view on', () => {
    sc().start('sameSubject', { type: 'target', id: 'saturn' });
    const lockSpy = vi.spyOn(app.controls, 'setPlaybackLocked');
    app.store.setTarget('saturn');
    app.observeScreen.open();
    expect(app.observeScreen.isOpen()).toBe(true);
    expect(sc().still().hidden).toBe(true);
    expect(q('.activity-bar').hidden).toBe(true);
    const n = fake.scene.captureStill.mock.calls.length;
    app.observeScreen.close();
    expect(sc().active()).toBe(true);
    expect(sc().still().hidden).toBe(false);
    expect(q('.activity-bar').hidden).toBe(false);
    pump();
    expect(fake.scene.captureStill.mock.calls.length).toBeGreaterThan(n);
    expect(lockSpy).not.toHaveBeenCalledWith(false);
    expect(fake.scene.setSteadyView).toHaveBeenLastCalledWith(true);
    for (const b of q('.ctl-bottom').querySelectorAll('[aria-pressed]')) expect(b.getAttribute('aria-disabled')).toBe('true');
  });

  test('an equipment comparison opened and closed during a sky comparison does not unlock playback', () => {
    sc().start('sameSubject', { type: 'target', id: 'saturn' });
    app.store.setTarget('saturn');
    app.observeScreen.open();
    click(byText('장비 비교', q('.observe-screen')));
    const items = [...q('.equipment-bag').querySelectorAll<HTMLElement>('.eb-item')];
    const other = items.find((b) => b.getAttribute('aria-pressed') !== 'true' && b.getAttribute('aria-selected') !== 'true') ?? items[1];
    click(other);
    const eyepieces = [...q('.equipment-bag').querySelectorAll<HTMLButtonElement>('button')].filter((b) => /배$/.test(b.textContent ?? ''));
    if (eyepieces[0]) click(eyepieces[0]);
    click(q('.equipment-bag .eb-confirm'));
    expect(app.compareScreen.isOpen()).toBe(true);
    click(byText('닫기', q('.compare-screen')));
    expect(app.compareScreen.isOpen()).toBe(false);
    expect(sc().active()).toBe(true);
    for (const b of q('.ctl-bottom').querySelectorAll('[aria-pressed]')) expect(b.getAttribute('aria-disabled')).toBe('true');
  });

  test('a window resize during a comparison resizes the scene and retakes the still once, 150 ms after the last resize', async () => {
    openMenu();
    click(menuItem('하늘 비교'));
    pump();
    fake.scene.resize.mockClear();
    const n = fake.scene.captureStill.mock.calls.length;
    Object.defineProperty(window, 'innerWidth', { value: 800, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true });
    window.dispatchEvent(new Event('resize'));
    pump();
    expect(fake.scene.captureStill.mock.calls.length).toBe(n); // 끄는 동안(150ms 안)에는 찍지 않는다
    await new Promise((r) => setTimeout(r, 200));
    pump();
    expect(document.body.classList.contains('sky-compare-side')).toBe(false);
    expect(fake.scene.resize).toHaveBeenCalled();
    expect(fake.scene.captureStill.mock.calls.length).toBe(n + 1);
  });

  const lockedPlayback = () => [...q('.ctl-bottom').querySelectorAll('[aria-pressed]')].every((b) => b.getAttribute('aria-disabled') === 'true');
  /** 접안경 화면에서 다른 장비로 장비 비교를 연다. */
  function openEquipmentComparison() {
    app.store.setTarget('saturn');
    app.observeScreen.open();
    click(byText('장비 비교', q('.observe-screen')));
    const items = [...q('.equipment-bag').querySelectorAll<HTMLElement>('.eb-item')];
    const other = items.find((b) => b.getAttribute('aria-pressed') !== 'true' && b.getAttribute('aria-selected') !== 'true') ?? items[1];
    click(other);
    const eyepieces = [...q('.equipment-bag').querySelectorAll<HTMLButtonElement>('button')].filter((b) => /배$/.test(b.textContent ?? ''));
    if (eyepieces[0]) click(eyepieces[0]);
    click(q('.equipment-bag .eb-confirm'));
    expect(app.compareScreen.isOpen()).toBe(true);
  }

  test('narrow with "처음" shown: a sky tap opens nothing (the live sky is hidden); with "지금" it works again', () => {
    Object.defineProperty(window, 'innerWidth', { value: 360, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 640, configurable: true });
    openMenu();
    click(menuItem('하늘 비교'));
    click(byText('처음', q('.sky-compare-toggle')));
    tapTarget('orion-nebula');
    expect(app.overlays.isOpen('target-sheet')).toBe(false);
    expect(toastText()).toBe('');
    click(byText('지금', q('.sky-compare-toggle')));
    tapTarget('orion-nebula');
    expect(app.overlays.isOpen('target-sheet')).toBe(true);
  });

  /** 빈 하늘을 눌러 오리온자리의 정보 시트를 연다(대상은 없다: pickSky 가 별자리를 돌려준다). */
  function tapOrion() {
    fake.scene.projectHorizontal.mockImplementation(() => null);
    vi.mocked(pickSkyModule.pickSky).mockReturnValueOnce([{ type: 'constellation', iau: 'Ori' }]);
    for (const type of ['pointerdown', 'pointerup']) {
      const e = new MouseEvent(type, { bubbles: true, clientX: 300, clientY: 200 });
      Object.defineProperty(e, 'pointerId', { value: 22 });
      Object.defineProperty(e, 'pointerType', { value: 'mouse' });
      canvas.dispatchEvent(e);
    }
  }
  const infoSheetEl = () => q('.info-sheet');
  const foundRecords = () => app.journal.all().filter((r) => r.kind === 'found');

  test('narrow: switching to "처음" closes a constellation sheet opened over "지금", so its record button cannot save a sky that is not shown', () => {
    Object.defineProperty(window, 'innerWidth', { value: 360, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 640, configurable: true });
    openMenu();
    click(menuItem('하늘 비교'));
    expect(sc().layout()).toBe('alternate');
    tapOrion();
    expect(app.overlays.isOpen('info-sheet')).toBe(true);
    const first = byText('처음', q('.sky-compare-toggle'));
    expect(first.closest('[inert]')).toBeNull(); // 시트가 열려 있어도 단추는 쓸 수 있다
    click(first); // 초점은 시트 안(이름)에 있다: 누름이 단추에 초점을 주지 않는 브라우저와 같다
    expect(sc().showing()).toBe('frozen');
    expect(app.overlays.isOpen('info-sheet')).toBe(false);
    expect(infoSheetEl().hidden).toBe(true);
    expect(document.activeElement).toBe(first); // 초점은 누른 단추에 남는다
    // 살아 있는 순간이 바뀌어도(날짜 넘기기) 보이지 않는 하늘은 기록되지 않는다
    click(byText('하루 ▶', q('.ctl-steps')));
    click(byText('도감에 기록', infoSheetEl()));
    expect(foundRecords()).toHaveLength(0);
  });

  test('narrow: switching to "처음" also closes a target sheet opened over "지금"; focus stays on the toggle', () => {
    Object.defineProperty(window, 'innerWidth', { value: 360, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 640, configurable: true });
    openMenu();
    click(menuItem('하늘 비교'));
    tapTarget('orion-nebula');
    expect(app.overlays.isOpen('target-sheet')).toBe(true);
    const first = byText('처음', q('.sky-compare-toggle'));
    click(first);
    expect(app.overlays.isOpen('target-sheet')).toBe(false);
    expect(document.activeElement).toBe(first);
  });

  test('narrow: "처음" with no sheet open leaves focus where it was; "지금" does not close a sheet', () => {
    Object.defineProperty(window, 'innerWidth', { value: 360, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 640, configurable: true });
    openMenu();
    click(menuItem('하늘 비교'));
    const first = byText('처음', q('.sky-compare-toggle'));
    first.focus();
    click(first);
    expect(document.activeElement).toBe(first);
    click(byText('지금', q('.sky-compare-toggle')));
    tapOrion();
    expect(app.overlays.isOpen('info-sheet')).toBe(true);
    click(byText('지금', q('.sky-compare-toggle'))); // 이미 "지금": 그대로
    expect(app.overlays.isOpen('info-sheet')).toBe(true);
  });

  test('a sheet opened on the live half side by side closes when the window narrows while "처음" is still the chosen side', () => {
    Object.defineProperty(window, 'innerWidth', { value: 360, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 640, configurable: true });
    openMenu();
    click(menuItem('하늘 비교'));
    click(byText('처음', q('.sky-compare-toggle')));
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true });
    window.dispatchEvent(new Event('resize'));
    expect(sc().layout()).toBe('side');
    tapOrion(); // 나란히: 살아 있는 쪽이 보인다
    expect(app.overlays.isOpen('info-sheet')).toBe(true);
    Object.defineProperty(window, 'innerWidth', { value: 360, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 640, configurable: true });
    window.dispatchEvent(new Event('resize'));
    expect(sc().showing()).toBe('frozen');
    expect(app.overlays.isOpen('info-sheet')).toBe(false);
  });

  /** 창 크기를 바꾸고 하늘 비교의 보이기가 자리를 잡을 때까지(150 ms) 기다린다. */
  async function resizeTo(width: number, height: number, settle = true) {
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: height, configurable: true });
    window.dispatchEvent(new Event('resize'));
    if (!settle) return;
    await new Promise((r) => setTimeout(r, 200));
    pump();
  }

  test('E3: narrowing closes a live-side sheet that had the focus, and focus ends on the visible "처음" once the alternating layout is shown', async () => {
    await resizeTo(360, 640, false);
    openMenu();
    click(menuItem('하늘 비교'));
    click(byText('처음', q('.sky-compare-toggle')));
    await resizeTo(1280, 720);
    expect(sc().layout()).toBe('side');
    expect(q('.sky-compare-toggle').hidden).toBe(true);
    tapOrion();
    expect(app.overlays.isOpen('info-sheet')).toBe(true);
    expect(infoSheetEl().contains(document.activeElement)).toBe(true);
    await resizeTo(360, 640, false);
    expect(app.overlays.isOpen('info-sheet')).toBe(false); // 닫기는 바로
    // 닫힐 때 조율자가 알리고 보이기가 바로 번갈아를 그린다(정지 화면이 캔버스를 덮는다): 초점은 그때 이미 "처음"에 있어야 한다
    expect(q('.sky-compare-toggle').hidden).toBe(false);
    expect(document.activeElement).toBe(byText('처음', q('.sky-compare-toggle')));
    await new Promise((r) => setTimeout(r, 200));
    pump();
    const first = byText('처음', q('.sky-compare-toggle'));
    expect(first.closest('[hidden]')).toBeNull();
    expect(document.activeElement).toBe(first);
    expect(focusVisible()).toBe(true);
  });

  test('E3: the same for a target sheet', async () => {
    await resizeTo(360, 640, false);
    openMenu();
    click(menuItem('하늘 비교'));
    click(byText('처음', q('.sky-compare-toggle')));
    await resizeTo(1280, 720);
    tapTarget('orion-nebula');
    expect(app.overlays.isOpen('target-sheet')).toBe(true);
    expect(q('.target-sheet').contains(document.activeElement)).toBe(true);
    await resizeTo(360, 640);
    expect(app.overlays.isOpen('target-sheet')).toBe(false);
    expect(document.activeElement).toBe(byText('처음', q('.sky-compare-toggle')));
  });

  test('E3: when the closed sheet did not have the focus, narrowing leaves the focus where it was', async () => {
    await resizeTo(360, 640, false);
    openMenu();
    click(menuItem('하늘 비교'));
    click(byText('처음', q('.sky-compare-toggle')));
    await resizeTo(1280, 720);
    tapOrion();
    const elsewhere = byText('하루 ▶', q('.ctl-steps'));
    elsewhere.focus();
    await resizeTo(360, 640);
    expect(app.overlays.isOpen('info-sheet')).toBe(false);
    expect(document.activeElement).toBe(elsewhere);
  });

  test('wide: a constellation sheet opened on the live half stays open and records the live sky it describes', () => {
    openMenu();
    click(menuItem('하늘 비교'));
    expect(sc().layout()).toBe('side');
    tapOrion();
    expect(app.overlays.isOpen('info-sheet')).toBe(true);
    click(byText('하루 ▶', q('.ctl-steps')));
    expect(app.overlays.isOpen('info-sheet')).toBe(true);
    click(byText('도감에 기록', infoSheetEl()));
    const recs = foundRecords();
    expect(recs).toHaveLength(1);
    expect(recs[0].state.instantIso).toBe(app.store.get().instant.toISOString());
  });

  test('wide: taps on the live half still work while comparing side by side', () => {
    openMenu();
    click(menuItem('하늘 비교'));
    tapTarget('orion-nebula');
    expect(app.overlays.isOpen('target-sheet')).toBe(true);
  });

  test('playback lock is shared: stopping the sky comparison under an open equipment comparison keeps playback locked', () => {
    sc().start('sameSubject', { type: 'target', id: 'saturn' });
    openEquipmentComparison();
    sc().stop();
    expect(lockedPlayback()).toBe(true); // 장비 비교가 아직 잡고 있다
    click(byText('닫기', q('.compare-screen')));
    expect(lockedPlayback()).toBe(false);
  });

  test('playback lock is shared: closing the equipment comparison first keeps it locked until the sky comparison stops', () => {
    sc().start('sameSubject', { type: 'target', id: 'saturn' });
    openEquipmentComparison();
    click(byText('닫기', q('.compare-screen')));
    expect(lockedPlayback()).toBe(true);
    app.observeScreen.close();
    sc().stop();
    expect(lockedPlayback()).toBe(false);
  });

  test('destroy removes the class and the view nodes', () => {
    openMenu();
    click(menuItem('하늘 비교'));
    app.destroy();
    expect(document.body.classList.contains('sky-compare-side')).toBe(false);
    expect(document.querySelector('.sky-compare-caption, .sky-compare-lines, .sky-compare-toggle, .sky-compare-still')).toBeNull();
    // afterEach 가 다시 부르도록 새 앱을 둔다
    start();
  });
});

describe('createApp: 다시 보기와 두 기록 나란히 (task 17)', () => {
  let realSky: SkyData;
  const SEOUL = placeById('seoul')!;
  const SYDNEY = placeById('sydney')!;
  const S70 = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' } as const;
  const S203X = { kind: 'scope', scopeId: 'starsense-8', eyepieceId: 'xcel-lx-9mm' } as const;
  const saved = (p: Place) => ({ id: p.id, nameKo: p.nameKo, latDeg: p.latDeg, lonDeg: p.lonDeg, elevationM: p.elevationM, timeZone: p.timeZone });
  const DATA = { stars: 1, constellations: 1, targets: 1, app: 1 };
  /** 서울 2026-11-20 20:00 KST(토성 고도 약 50°), 70mm·20mm, 토성. */
  const st = (over: Partial<SavedState> = {}): SavedState => ({
    place: saved(SEOUL), instantIso: '2026-11-20T11:00:00.000Z', equipment: { ...S70 }, targetId: 'saturn',
    view: { azDeg: 150, altDeg: 40, fovDeg: 55, mode: 'walk' }, zoom: 4, options: { lines: false, names: true }, data: { ...DATA }, ...over,
  });
  let seq = 0;
  const id = () => `rt${++seq}`;
  const obsRec = (over: Partial<SavedState> = {}, savedAt = '2026-11-20T11:00:00.000Z'): ObservationRecord => {
    const s = st(over);
    return { kind: 'observation', id: id(), savedAt, targetId: s.targetId!, state: s };
  };
  const foundRec = (over: Partial<SavedState> = {}): FoundRecord => ({
    kind: 'found', id: id(), savedAt: '2026-11-20T11:00:00.000Z', iau: 'Ori',
    state: st({ targetId: null, zoom: 1, view: { azDeg: 95, altDeg: 25, fovDeg: 70, mode: 'walk' }, ...over }),
  });
  const eqRec = (): ComparisonRecord => ({
    kind: 'comparison', id: id(), savedAt: '2026-11-20T11:00:00.000Z', subject: { type: 'target', id: 'saturn' }, varies: 'equipment', aim: null,
    a: st({ zoom: 4 }), b: st({ zoom: 4, equipment: { ...S203X } }),
  });
  const skyRec = (): ComparisonRecord => ({
    kind: 'comparison', id: id(), savedAt: '2026-11-20T11:00:00.000Z', subject: { type: 'sky' }, varies: 'instant', aim: 'sameDirection',
    a: st({ targetId: null, zoom: 1, view: { azDeg: 200, altDeg: 35, fovDeg: 60, mode: 'sky' } }),
    b: st({ targetId: null, zoom: 1, instantIso: '2026-11-20T14:00:00.000Z', view: { azDeg: 200, altDeg: 35, fovDeg: 60, mode: 'sky' } }),
  });
  let renderSpy: ReturnType<typeof vi.fn<typeof renderEyepiece>>;

  beforeEach(async () => {
    realSky ??= await loadSkyData((async (input: RequestInfo | URL) => {
      const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch);
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true });
    fake = fakeScene();
    storage = memoryStorage();
    rafQueue = [];
    requestLocation = vi.fn(() => new Promise<Located>((res) => (answer = res)));
    renderSpy = vi.fn(renderEyepiece);
    app = createApp({
      scene: fake.scene,
      canvas: canvas as HTMLCanvasElement,
      skyStars: STARS,
      sky: realSky,
      storage,
      requestLocation,
      matchMedia: null,
      now: () => NOW,
      requestFrame: (cb) => rafQueue.push(cb),
      cancelFrame: () => void (rafQueue = []),
      observe: { createContext: () => createFakeContext().ctx, canvasSize: () => ({ width: 300, height: 300 }) },
      compare: { render: renderSpy },
      map: { createContext: () => ({ setTransform: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn() }) as unknown as CanvasRenderingContext2D, mapArea: () => ({ width: 360, height: 180 }) },
    });
    // 기록과 다른 지금: 시드니, 다른 순간, 맨눈, 대상 없음
    app.store.setAll({ place: SYDNEY, instant: new Date('2026-06-01T03:00:00Z'), equipment: { kind: 'eye' }, targetId: null });
  });

  const pumpRaf = () => {
    for (let i = 0; i < 5 && rafQueue.length > 0; i++) for (const cb of rafQueue.splice(0)) cb(0);
  };
  const toastText = () => q('.toast-box').textContent;
  const cs = () => q('.compare-screen');
  const journalBtn = (label: string, recordId: string) => {
    const row = [...document.querySelectorAll<HTMLElement>('.journal-screen .js-row')].find((r) => r.dataset.id === recordId)!;
    return [...row.querySelectorAll('button')].find((b) => b.textContent === label);
  };
  const openSaturnCell = () => {
    app.journalScreen.open('targets');
    const cell = [...document.querySelectorAll<HTMLElement>('.journal-screen .js-cell')].find((c) => c.querySelector('.js-cell-name')?.textContent === '토성')!;
    click(cell);
  };
  const viewOf = () => {
    const s = app.explorer.state();
    return { ...s.view, mode: s.mode };
  };

  test('replaying a record with art: true turns the illustrations on; a Phase 4 record (no art) turns them off', () => {
    const withArt = foundRec({ options: { lines: true, names: false, art: true } });
    const phase4 = foundRec({ options: { lines: false, names: true } });
    for (const r of [withArt, phase4]) expect(app.journal.add(r).ok).toBe(true);
    const openOrion = () => {
      app.journalScreen.open('constellations');
      click([...document.querySelectorAll<HTMLElement>('.journal-screen .js-cell')].find((c) => c.querySelector('.js-cell-name')?.textContent === '오리온자리')!);
    };
    openOrion();
    click(journalBtn('다시 보기', withArt.id)!);
    expect(app.controls.options()).toStrictEqual({ lines: true, names: false, art: true });
    expect(fake.scene.setOptions).toHaveBeenLastCalledWith({ lines: true, names: false, art: true });
    openOrion();
    click(journalBtn('다시 보기', phase4.id)!);
    expect(app.controls.options()).toStrictEqual({ lines: false, names: true, art: false });
    expect(fake.scene.setOptions).toHaveBeenLastCalledWith({ lines: false, names: true, art: false });
  });

  test('replaying a sky comparison record with art: true turns art on and both stills ask for pictures; a Phase 4 comparison turns it off (작업 7)', () => {
    const withArt = skyRec();
    withArt.a.options = { lines: true, names: false, art: true };
    withArt.b.options = { lines: true, names: false, art: true };
    app.replay(withArt);
    expect(app.skyCompare!.active()).toBe(true);
    expect(app.controls.options().art).toBe(true);
    expect(fake.scene.setOptions).toHaveBeenLastCalledWith({ lines: true, names: false, art: true });
    const captureOptions = () => (fake.scene.captureStill.mock.calls.at(-1) as unknown as [{ options: { art: boolean } }])[0].options;
    expect(captureOptions().art).toBe(true);
    // 기록이 고른 쪽으로 다시 보기를 바꾸면 앞의 비교는 그만두고 붙든 그림을 놓는다
    const released = fake.scene.releaseStillArt.mock.calls.length;
    app.replay(skyRec()); // 4단계 기록(art 없음)
    expect(fake.scene.releaseStillArt.mock.calls.length).toBe(released + 1);
    expect(app.controls.options().art).toBe(false);
    expect(captureOptions().art).toBe(false);
    app.skyCompare!.stop();
    expect(fake.scene.releaseStillArt.mock.calls.length).toBe(released + 2);
  });

  test('the journal shows "다시 보기" on every record and "이전 기록과 나란히" on the newer observation of a target', () => {
    const older = obsRec({}, '2026-11-20T11:00:00.000Z');
    const newer = obsRec({ equipment: { ...S203X } }, '2026-11-20T11:05:00.000Z');
    const eq = eqRec();
    for (const r of [older, newer, eq]) expect(app.journal.add(r).ok).toBe(true);
    openSaturnCell();
    for (const r of [older, newer, eq]) expect(journalBtn('다시 보기', r.id)).toBeTruthy();
    expect(journalBtn('이전 기록과 나란히', newer.id)).toBeTruthy();
    expect(journalBtn('이전 기록과 나란히', older.id)).toBeUndefined();
    expect(journalBtn('이전 기록과 나란히', eq.id)).toBeUndefined();
  });

  test('replaying an observation from the journal: journal closed → playback stopped → one setAll → options → view → eyepiece screen at the recorded zoom', () => {
    const r = obsRec();
    app.journal.add(r);
    openSaturnCell();
    const order: string[] = [];
    const log = <T extends object>(obj: T, name: keyof T & string, label: string) => {
      const orig = (obj[name] as (...a: unknown[]) => unknown).bind(obj);
      vi.spyOn(obj, name as never).mockImplementation(((...args: unknown[]) => {
        order.push(label);
        return orig(...args);
      }) as never);
    };
    log(app.journalScreen, 'close', 'journal');
    log(app.skyCompare!, 'stop', 'stopCompare');
    log(app.controls, 'stopPlayback', 'playback');
    log(app.store, 'setAll', 'conditions');
    log(app.controls, 'setOptions', 'options');
    log(app.explorer, 'setView', 'view');
    log(app.observeScreen, 'open', 'screen');
    const heard = vi.fn();
    app.store.subscribe(heard);
    click(journalBtn('다시 보기', r.id)!);
    expect(order).toEqual(['journal', 'playback', 'conditions', 'options', 'view', 'screen']); // 하늘 비교가 없으면 멈추지 않는다
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard.mock.calls[0][1]).toEqual({ place: true, instant: true, equipment: true, target: true });
    expect(app.journalScreen.isOpen()).toBe(false);
    const c = app.store.get();
    expect(c.place).toBe(SEOUL); // 목록의 도시(기후대 포함)
    expect(c.instant.toISOString()).toBe(r.state.instantIso);
    expect(c.equipment).toEqual(S70);
    expect(c.targetId).toBe('saturn');
    expect(app.controls.options()).toEqual({ lines: false, names: true, art: false });
    expect(app.explorer.state().mode).toBe('walk');
    expect(app.explorer.state().view.azDeg).toBe(150);
    expect(app.observeScreen.isOpen()).toBe(true);
    expect(app.observeScreen.open).toHaveBeenCalledWith({ zoom: 4 });
    pumpRaf();
    expect(app.observeScreen.snapshot()?.zoom).toBe(4);
    expect(q('.observe-screen .os-zoom-btn').textContent).toBe('더 가까이');
    expect(q('.toast-box').hidden || toastText() === '').toBe(true); // 옛 자료가 아니면 알림이 없다
  });

  test('the full order with a sky comparison running: journal closed → comparison stopped → playback → conditions → options → view → screen', () => {
    const r = obsRec();
    app.journal.add(r);
    app.skyCompare!.start('sameDirection', { type: 'sky' });
    openSaturnCell();
    const order: string[] = [];
    const log = <T extends object>(obj: T, name: keyof T & string, label: string) => {
      const orig = (obj[name] as (...a: unknown[]) => unknown).bind(obj);
      vi.spyOn(obj, name as never).mockImplementation(((...args: unknown[]) => {
        order.push(label);
        return orig(...args);
      }) as never);
    };
    log(app.journalScreen, 'close', 'journal');
    log(app.skyCompare!, 'stop', 'stopCompare');
    log(app.controls, 'stopPlayback', 'playback');
    log(app.store, 'setAll', 'conditions');
    log(app.controls, 'setOptions', 'options');
    log(app.explorer, 'setView', 'view');
    log(app.observeScreen, 'open', 'screen');
    click(journalBtn('다시 보기', r.id)!);
    expect(order).toEqual(['journal', 'stopCompare', 'playback', 'conditions', 'options', 'view', 'screen']);
  });

  test('replay while a sky comparison is active stops it first (before the conditions change)', () => {
    app.skyCompare!.start('sameDirection', { type: 'sky' });
    expect(app.skyCompare!.active()).toBe(true);
    const order: string[] = [];
    const stop = app.skyCompare!.stop.bind(app.skyCompare);
    const setAll = app.store.setAll.bind(app.store);
    vi.spyOn(app.skyCompare!, 'stop').mockImplementation(() => (order.push('stop'), stop()));
    vi.spyOn(app.store, 'setAll').mockImplementation((n) => (order.push('setAll'), setAll(n)));
    app.replay(obsRec());
    expect(order).toEqual(['stop', 'setAll']);
    expect(app.skyCompare!.active()).toBe(false);
    expect(app.observeScreen.isOpen()).toBe(true);
  });

  test('a found record saved in walk mode opens the sky view (sky mode) in the recorded direction and says which constellation', () => {
    const r = foundRec();
    app.replay(r);
    expect(app.explorer.state().mode).toBe('sky');
    expect(app.explorer.state().view).toMatchObject({ azDeg: 95, altDeg: 25, fovDeg: 70 });
    expect(app.store.get().targetId).toBeNull();
    expect(app.store.get().place).toBe(SEOUL);
    expect(app.overlays.anyScreenOpen()).toBe(false);
    expect(toastText()).toBe('오리온자리를 찾았던 하늘이야.');
  });

  test('a stale record says the D24 sentence after opening; with the constellation sentence it comes last', () => {
    app.replay(obsRec({ data: { ...DATA, stars: 0 } }));
    expect(app.observeScreen.isOpen()).toBe(true);
    expect(toastText()).toBe('이 기록은 예전 자료로 남긴 거야. 지금 모습과 조금 다를 수 있어.');
    app.observeScreen.close();
    app.replay(foundRec({ data: { ...DATA, app: 2 } }));
    expect(toastText()).toBe('오리온자리를 찾았던 하늘이야. 이 기록은 예전 자료로 남긴 거야. 지금 모습과 조금 다를 수 있어.');
  });

  test('a record that the current data cannot show changes nothing and says why', () => {
    const cases: [JournalRecord, string][] = [
      [{ ...obsRec(), targetId: 'nope', state: st({ targetId: 'nope' }) }, '이 기록의 대상은 지금 자료에 없어서 다시 볼 수 없어.'],
      [{ ...foundRec(), iau: 'Xyz' }, '이 기록의 별자리는 지금 자료에 없어서 다시 볼 수 없어.'],
      [obsRec({ equipment: { kind: 'binocular', binocularId: 'gone' } }), '이 기록의 장비는 지금 자료에 없어서 다시 볼 수 없어.'],
    ];
    app.journalScreen.open('targets');
    for (const [rec, text] of cases) {
      const before = { c: structuredClone(app.store.get()), v: viewOf(), o: app.controls.options() };
      const heard = vi.fn();
      const off = app.store.subscribe(heard);
      app.replay(rec);
      off();
      expect(toastText()).toBe(text);
      expect(heard).not.toHaveBeenCalled();
      expect(app.store.get()).toEqual(before.c);
      expect(viewOf()).toEqual(before.v);
      expect(app.controls.options()).toEqual(before.o);
      expect(app.journalScreen.isOpen()).toBe(true);
      expect(app.observeScreen.isOpen()).toBe(false);
    }
  });

  test('a "내 위치" record builds the place from the record and never asks for the location', () => {
    const getCurrentPosition = vi.fn();
    const watchPosition = vi.fn();
    Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition, watchPosition }, configurable: true });
    const mine = { id: 'my-location', nameKo: '내 위치', latDeg: 35.2, lonDeg: 129.1, elevationM: 0, timeZone: 'Asia/Seoul' };
    app.replay(obsRec({ place: mine }));
    expect(app.store.get().place).toEqual(mine);
    expect(getCurrentPosition).not.toHaveBeenCalled();
    expect(watchPosition).not.toHaveBeenCalled();
    expect(requestLocation).not.toHaveBeenCalled();
    expect(document.querySelector('.loc-dialog')).toBeNull();
    delete (navigator as unknown as { geolocation?: unknown }).geolocation;
  });

  test('an observation whose target was too close to the Sun at that instant shows only the warning (judged again now)', () => {
    app.replay(obsRec({ targetId: 'mercury', instantIso: '2026-12-20T03:00:00.000Z' }));
    expect(app.observeScreen.isOpen()).toBe(true);
    pumpRaf();
    expect(q('.observe-screen .os-warn').hidden).toBe(false);
    expect(q('.observe-screen .os-warn').textContent).toBe(SUN_WARNING);
    expect(app.observeScreen.snapshot()?.drew).toBe(false);
  });

  test('an equipment comparison record opens the comparison screen at a\'s conditions, without save, with the replay note; closing returns to the sky', () => {
    const r = eqRec();
    app.replay(r);
    expect(app.compareScreen.isOpen()).toBe(true);
    expect(app.store.get()).toMatchObject({ place: SEOUL, equipment: S70, targetId: 'saturn' });
    expect(app.store.get().instant.toISOString()).toBe(r.a.instantIso);
    expect(cs().querySelector('.cs-save-btn')).toBeNull();
    expect([...cs().querySelectorAll('.cs-note')].map((l) => l.textContent)).toEqual(['기록한 비교를 다시 보고 있어.']);
    expect([...cs().querySelectorAll('.cs-caption')].map((c) => c.textContent)).toEqual(['70mm 굴절 망원경 · 20mm', '203mm 반사 망원경 · X-Cel LX 9mm']);
    expect(cs().querySelector('.cs-zoom-btn')!.textContent).toBe('더 가까이');
    click(byText('닫기', cs()));
    expect(app.compareScreen.isOpen()).toBe(false);
    expect(app.observeScreen.isOpen()).toBe(false);
    expect(app.journalScreen.isOpen()).toBe(false);
    expect(document.activeElement).toBe(canvas);
  });

  test('a sky comparison record starts the comparison with frozen = a and the store at b: replay, no save button', () => {
    const r = skyRec();
    app.replay(r);
    const sc = app.skyCompare!;
    expect(sc.active()).toBe(true);
    expect(app.store.get().instant.toISOString()).toBe(r.b.instantIso);
    expect(app.store.get().place).toBe(SEOUL);
    const snap = sc.snapshot()!;
    expect(snap.replay).toBe(true);
    expect(snap.a.instantIso).toBe(r.a.instantIso);
    expect(snap.b.instantIso).toBe(r.b.instantIso);
    expect(snap).toMatchObject({ aim: 'sameDirection', subject: { type: 'sky' }, varies: 'instant' });
    // 방향은 기록의 것, 시야각은 지금의 것(70°, 고칠 차례 B: 다시 보기는 시야각을 바꾸지 않는다)
    expect(app.explorer.state().view).toMatchObject({ azDeg: 200, altDeg: 35, fovDeg: 70 });
    expect(document.querySelector('.sky-compare-bar .sc-save')).toBeNull();
    expect(q('.sky-compare-bar .sc-state').textContent).toBe('기록한 비교를 다시 보고 있어.');
  });

  describe('고칠 차례 B: 다시 보기는 지금의 시야각을 둔다', () => {
    const FOV20 = (v: SavedState['view']) => ({ ...v, fovDeg: 20 });
    test('an observation, a found record, a sky comparison and an equipment comparison with fov 20 leave the field of view as it was', () => {
      const before = app.explorer.state().view.fovDeg;
      const o = obsRec();
      app.replay({ ...o, state: { ...o.state, view: FOV20(o.state.view) } });
      expect(app.explorer.state().view.fovDeg).toBe(before);
      expect(app.explorer.state().view).toMatchObject({ azDeg: 150, altDeg: 40 }); // 방향은 기록의 것
      const f = foundRec();
      app.replay({ ...f, state: { ...f.state, view: FOV20(f.state.view) } });
      expect(app.explorer.state().view.fovDeg).toBe(before);
      const k = skyRec();
      app.replay({ ...k, a: { ...k.a, view: FOV20(k.a.view) }, b: { ...k.b, view: FOV20(k.b.view) } });
      expect(app.skyCompare!.active()).toBe(true);
      expect(app.explorer.state().view.fovDeg).toBe(before);
      const e = eqRec();
      app.replay({ ...e, a: { ...e.a, view: FOV20(e.a.view) }, b: { ...e.b, view: FOV20(e.b.view) } });
      expect(app.explorer.state().view.fovDeg).toBe(before);
    });
    test('a same-subject sky comparison with fov 20: the live sky and the still keep the current fov', () => {
      const before = app.explorer.state().view.fovDeg;
      const a = st({ targetId: null, zoom: 1, view: { azDeg: 100, altDeg: 30, fovDeg: 20, mode: 'sky' } });
      const r: ComparisonRecord = {
        kind: 'comparison', id: id(), savedAt: '2026-11-20T11:00:00.000Z', subject: { type: 'constellation', iau: 'Ori' }, varies: 'place', aim: 'sameSubject',
        a, b: { ...a, place: saved(PLACES.find((p) => p.id === 'sydney')!) },
      };
      app.replay(r);
      expect(app.skyCompare!.active()).toBe(true);
      expect(app.explorer.state().view.fovDeg).toBe(before);
      app.skyCompare!.stop();
      expect(app.explorer.state().view.fovDeg).toBe(before);
    });
  });

  describe('fix round 1', () => {
    const CLOSED = '조건이 바뀌어서 비교를 닫았어.';
    test('with the eyepiece screen open, replay closes it first and opens at the recorded zoom', () => {
      app.store.setTarget('saturn');
      app.observeScreen.open();
      pumpRaf();
      expect(app.observeScreen.snapshot()?.zoom).toBe(1);
      app.replay(obsRec({ zoom: 16 }));
      pumpRaf();
      expect(app.observeScreen.isOpen()).toBe(true);
      expect(app.observeScreen.snapshot()?.zoom).toBe(16);
    });

    test('with an equipment comparison open, replay closes it quietly (no "conditions changed" toast) and opens the new record', () => {
      app.replay(eqRec());
      expect(app.compareScreen.isOpen()).toBe(true);
      app.replay({ ...eqRec(), a: st({ instantIso: '2026-11-20T12:00:00.000Z' }), b: st({ instantIso: '2026-11-20T12:00:00.000Z', equipment: { ...S203X } }) });
      expect(app.compareScreen.isOpen()).toBe(true);
      expect(app.store.get().instant.toISOString()).toBe('2026-11-20T12:00:00.000Z');
      expect(toastText()).not.toBe(CLOSED);
      app.replay(obsRec());
      expect(app.compareScreen.isOpen()).toBe(false);
      expect(app.observeScreen.isOpen()).toBe(true);
      expect(toastText()).not.toBe(CLOSED);
    });

    test('with the map open, replaying a found record closes the map: nothing stays over the sky', () => {
      click(q('.ctl-place'));
      expect(app.mapScreen.isOpen()).toBe(true);
      app.replay(foundRec());
      expect(app.mapScreen.isOpen()).toBe(false);
      expect(app.overlays.anyScreenOpen()).toBe(false);
      expect(app.explorer.state().mode).toBe('sky');
    });

    test('a toast still showing is hidden when a replay starts', () => {
      app.toast.show('아까의 알림');
      app.replay(obsRec());
      expect(q('.toast-box').hidden || toastText() === '').toBe(true);
    });

    test('compareRecords: a stale record says the D24 sentence', () => {
      app.compareRecords(obsRec(), obsRec({ equipment: { ...S203X }, data: { ...DATA, stars: 0 } }));
      expect(app.compareScreen.isOpen()).toBe(true);
      expect(toastText()).toBe('이 기록은 예전 자료로 남긴 거야. 지금 모습과 조금 다를 수 있어.');
    });

    test('compareRecords: different targets are refused with their own sentence; a missing reference with its reason', () => {
      app.journalScreen.open('targets');
      app.compareRecords(obsRec(), obsRec({ targetId: 'moon' }));
      expect(toastText()).toBe('같은 대상의 기록끼리만 나란히 볼 수 있어.');
      expect(app.compareScreen.isOpen()).toBe(false);
      expect(app.journalScreen.isOpen()).toBe(true);
      app.compareRecords(obsRec(), obsRec({ equipment: { kind: 'binocular', binocularId: 'gone' } }));
      expect(toastText()).toBe('이 기록의 장비는 지금 자료에 없어서 다시 볼 수 없어.');
      expect(app.compareScreen.isOpen()).toBe(false);
      expect(app.journalScreen.isOpen()).toBe(true);
    });

    describe('replay is kept out of the saved settings', () => {
      const writes = (key: string) => storage.setItem.mock.calls.filter((c) => c[0] === key).length;
      test('no place or equipment write during replay; a later equipment change saves only the equipment', () => {
        const placeBefore = storage.data.get(LAST_PLACE_KEY);
        const eqBefore = storage.data.get(EQUIPMENT_KEY);
        expect(placeBefore).toContain('sydney');
        storage.setItem.mockClear();
        app.replay(obsRec());
        expect(app.store.get().place).toBe(SEOUL);
        expect(writes(LAST_PLACE_KEY)).toBe(0);
        expect(writes(EQUIPMENT_KEY)).toBe(0);
        expect(storage.data.get(EQUIPMENT_KEY)).toBe(eqBefore);
        // 사용자가 장비만 바꾼다: 장비는 저장, 장소는 다시 보기 전의 것 그대로
        app.store.setEquipment({ ...S203X });
        expect(JSON.parse(storage.data.get(EQUIPMENT_KEY)!)).toMatchObject(S203X);
        expect(storage.data.get(LAST_PLACE_KEY)).toBe(placeBefore);
        // 시간만 바꿔도 장소는 저장하지 않는다
        app.store.setInstant(new Date('2026-11-21T11:00:00Z'));
        expect(storage.data.get(LAST_PLACE_KEY)).toBe(placeBefore);
        // 사용자가 장소를 바꾸면 저장한다
        app.store.setPlace(placeById('tokyo')!);
        expect(storage.data.get(LAST_PLACE_KEY)).toContain('tokyo');
      });

      test('a replayed "내 위치" never becomes the saved place, even after the user changes the equipment', () => {
        const placeBefore = storage.data.get(LAST_PLACE_KEY);
        storage.setItem.mockClear();
        app.replay(obsRec({ place: { id: 'my-location', nameKo: '내 위치', latDeg: -33.9, lonDeg: 18.4, elevationM: 0, timeZone: 'Africa/Johannesburg' } }));
        expect(app.store.get().place.id).toBe('my-location');
        expect(writes(LAST_PLACE_KEY)).toBe(0);
        app.store.setEquipment({ kind: 'eye' });
        expect(storage.data.get(LAST_PLACE_KEY)).toBe(placeBefore);
        expect(storage.data.get(LAST_PLACE_KEY)).not.toContain('my-location');
      });

      test('a replayed sky comparison and equipment comparison write nothing either', () => {
        storage.setItem.mockClear();
        app.replay(skyRec());
        app.replay(eqRec());
        expect(writes(LAST_PLACE_KEY)).toBe(0);
        expect(writes(EQUIPMENT_KEY)).toBe(0);
      });
    });
  });

  describe('이전 기록과 나란히', () => {
    const notes = () => [...cs().querySelectorAll('.cs-note')].map((l) => l.textContent);
    const captions = () => [...cs().querySelectorAll('.cs-caption')].map((c) => c.textContent);
    const paneNotes = () => [...cs().querySelectorAll<HTMLElement>('.cs-pane-note')].map((n) => (n.hidden ? '' : n.textContent));

    test('from the journal: saveable false, the note says only the equipment differs, panes drawn with their own conditions, the store unchanged; closing returns to the journal', () => {
      const older = obsRec({}, '2026-11-20T11:00:00.000Z');
      const newer = obsRec({ equipment: { ...S203X }, zoom: 1 }, '2026-11-20T11:05:00.000Z');
      app.journal.add(older);
      app.journal.add(newer);
      openSaturnCell();
      const before = structuredClone(app.store.get());
      const heard = vi.fn();
      app.store.subscribe(heard);
      click(journalBtn('이전 기록과 나란히', newer.id)!);
      expect(app.journalScreen.isOpen()).toBe(false);
      expect(app.compareScreen.isOpen()).toBe(true);
      expect(cs().querySelector('.cs-save-btn')).toBeNull();
      expect(notes()).toEqual(['두 기록은 장비만 달라.']);
      expect(captions()).toEqual(['서울 · 2026-11-20 20:00 · 70mm 굴절 망원경 · 20mm', '서울 · 2026-11-20 20:00 · 203mm 반사 망원경 · X-Cel LX 9mm']);
      const inputs = renderSpy.mock.calls.slice(-2).map((c) => c[2]);
      expect(inputs.map((i) => i.equipment)).toEqual([S70, S203X]);
      expect(heard).not.toHaveBeenCalled();
      expect(app.store.get()).toEqual(before);
      click(byText('닫기', cs()));
      expect(app.journalScreen.isOpen()).toBe(true);
      expect(document.activeElement).toBe(q('.journal-screen .js-title'));
    });

    test('Escape also returns to the journal', () => {
      const older = obsRec({}, '2026-11-20T11:00:00.000Z');
      const newer = obsRec({ equipment: { ...S203X } }, '2026-11-20T11:05:00.000Z');
      app.journal.add(older);
      app.journal.add(newer);
      openSaturnCell();
      click(journalBtn('이전 기록과 나란히', newer.id)!);
      expect(app.compareScreen.isOpen()).toBe(true);
      escape();
      expect(app.compareScreen.isOpen()).toBe(false);
      expect(app.journalScreen.isOpen()).toBe(true);
      expect(document.activeElement).toBe(q('.journal-screen .js-title'));
    });

    test('different instants and places: "여러 가지가 달라: 장소, 시간." and each pane its own place and instant', () => {
      const older = obsRec({}, '2026-11-20T11:00:00.000Z');
      const newer = obsRec({ place: saved(SYDNEY), instantIso: '2026-11-21T11:00:00.000Z' }, '2026-11-21T11:00:00.000Z');
      app.compareRecords(older, newer);
      expect(notes()).toEqual(['두 기록은 여러 가지가 달라: 장소, 시간.']);
      const inputs = renderSpy.mock.calls.slice(-2).map((c) => c[2]);
      expect(inputs.map((i) => i.place.id)).toEqual(['seoul', 'sydney']);
      expect(inputs.map((i) => i.when.toISOString())).toEqual([older.state.instantIso, newer.state.instantIso]);
      expect(captions()[1]).toMatch(/^시드니 · 2026-11-21 22:00 · /);
    });

    test('same conditions: "두 기록은 조건이 같아."; only the instant: "두 기록은 시간만 달라."', () => {
      app.compareRecords(obsRec(), obsRec());
      expect(notes()).toEqual(['두 기록은 조건이 같아.']);
      app.compareScreen.close('parent');
      app.compareRecords(obsRec(), obsRec({ instantIso: '2026-11-20T12:00:00.000Z' }));
      expect(notes()).toEqual(['두 기록은 시간만 달라.']);
    });

    test('one side below the horizon: only that pane says so', () => {
      const up = obsRec({}, '2026-11-20T11:00:00.000Z');
      const down = obsRec({ instantIso: '2026-11-20T19:00:00.000Z' }, '2026-11-20T19:00:00.000Z');
      expect(targetHorizontal(targetById('saturn')!, SEOUL, new Date(up.state.instantIso)).altDeg).toBeGreaterThan(0);
      expect(targetHorizontal(targetById('saturn')!, SEOUL, new Date(down.state.instantIso)).altDeg).toBeLessThan(0);
      app.compareRecords(up, down);
      expect(paneNotes()).toEqual(['', '땅 아래에 있어서 안 보여.']);
      expect(cs().querySelector<HTMLElement>('.cs-warn')!.hidden).toBe(true);
    });

    test('one side too close to the Sun: neither pane is drawn and the warning shows', () => {
      const night = obsRec({ targetId: 'mercury', instantIso: '2026-11-20T21:00:00.000Z' });
      const sun = obsRec({ targetId: 'mercury', instantIso: '2026-12-20T03:00:00.000Z' });
      const drawCalls = renderSpy.mock.calls.length;
      app.compareRecords(night, sun);
      const inputs = renderSpy.mock.calls.slice(drawCalls).map((c) => c[2]);
      expect(inputs.length).toBeGreaterThanOrEqual(2);
      for (const i of inputs) expect(i.drawers).toEqual({});
      expect(cs().querySelector<HTMLElement>('.cs-warn')!.hidden).toBe(false);
      expect(cs().querySelector('.cs-warn')!.textContent).toBe(SUN_WARNING);
      expect(paneNotes()).toEqual(['', '']);
    });

    test('a sky comparison running is stopped first; conditions are left alone', () => {
      app.skyCompare!.start('sameDirection', { type: 'sky' });
      const before = structuredClone(app.store.get());
      app.compareRecords(obsRec(), obsRec({ equipment: { ...S203X } }));
      expect(app.skyCompare!.active()).toBe(false);
      expect(app.store.get()).toEqual(before);
      expect(app.compareScreen.isOpen()).toBe(true);
    });

    test('a condition change does not close the records comparison', () => {
      app.compareRecords(obsRec(), obsRec({ equipment: { ...S203X } }));
      app.store.setInstant(new Date('2026-06-02T03:00:00Z'));
      expect(app.compareScreen.isOpen()).toBe(true);
    });
  });
});

describe('createApp: 미션 (task 18)', () => {
  let realSky: SkyData;
  const SEOUL = placeById('seoul')!;
  const T0 = new Date('2026-01-15T12:00:00Z'); // 서울 21:00
  const S70 = { kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' } as const;
  const known = () => ({ constellations: new Set(realSky.constellations.map((c) => c.iau)) as ReadonlySet<string> });

  beforeEach(async () => {
    realSky ??= await loadSkyData((async (input: RequestInfo | URL) => {
      const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch);
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true });
    fake = fakeScene();
    storage = memoryStorage({ [EQUIPMENT_KEY]: JSON.stringify(S70) });
    rafQueue = [];
    app = createApp({
      scene: fake.scene,
      canvas: canvas as HTMLCanvasElement,
      skyStars: STARS,
      sky: realSky,
      storage,
      matchMedia: null,
      now: () => NOW,
      requestFrame: (cb) => rafQueue.push(cb),
      cancelFrame: () => void (rafQueue = []),
      observe: { createContext: () => createFakeContext().ctx, canvasSize: () => ({ width: 300, height: 300 }) },
      map: { createContext: () => ({ setTransform: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn() }) as unknown as CanvasRenderingContext2D, mapArea: () => ({ width: 360, height: 180 }) },
    });
    app.store.setPlace(SEOUL);
    app.store.setInstant(T0);
  });

  const panel = () => q('.mission-panel');
  const inPanel = (text: string) => byText(text, panel());
  const openMenu = () => click(byText('메뉴', q('.ctl-top-right')));
  const openMissions = () => {
    openMenu();
    click(byText('미션', q('.menu-sheet')));
  };
  const barLine = () => q('.activity-mission .mb-line').textContent;
  const barShown = () => !q('.activity-bar').hidden && !q('.activity-mission').hidden;
  const name = () => panel().querySelector('.mp-name')!.textContent;
  const stampOfMissions = () => [...document.querySelectorAll('.js-stamp')].find((li) => li.querySelector('.js-stamp-name')!.textContent === '미션 여섯 개')!.querySelector('.js-stamp-state')!.textContent;

  test('the app never opens the panel by itself: start, walking, condition changes', () => {
    expect(app.missionPanel).not.toBeNull();
    expect(app.missionPanel!.isOpen()).toBe(false);
    key('keydown', 'KeyW');
    fake.frame(16, 10);
    key('keyup', 'KeyW');
    app.store.setPlace(placeById('sydney')!);
    app.store.setInstant(new Date('2026-07-01T00:00:00Z'));
    app.store.setTarget('saturn');
    expect(app.missionPanel!.isOpen()).toBe(false);
    expect(app.overlays.isOpen('mission-panel')).toBe(false);
  });

  test('provenance: a qualifying comparison imported during the mission (dated 2027) or added by another tab does not open the result; the mission ends quietly (fix wave C, 11)', async () => {
    const savedPlace = (p: Place) => ({ id: p.id, nameKo: p.nameKo, latDeg: p.latDeg, lonDeg: p.lonDeg, elevationM: p.elevationM, timeZone: p.timeZone });
    const st = (p: Place): SavedState => ({
      place: savedPlace(p), instantIso: T0.toISOString(), equipment: { kind: 'eye' }, targetId: null,
      view: { azDeg: 120, altDeg: 30, fovDeg: 60, mode: 'sky' }, zoom: 1, options: { lines: true, names: false }, data: { ...DATA_VERSION },
    });
    const qualifying = (id: string) => makeComparison(id, '2027-01-01T00:00:00.000Z', 'sky', { type: 'constellation', iau: 'Ori' }, 'sameSubject', st(SEOUL), st(placeById('sydney')!))!;
    for (const how of ['import', 'other tab'] as const) {
      app.journal.reload();
      for (const r of [...app.journal.all()]) app.journal.remove(r.id);
      openMissions();
      expect(name()).toBe('지구 반대편의 오리온자리');
      click(inPanel('시작'));
      click(inPanel('옆으로 누워서'));
      expect(barShown()).toBe(true);
      const rec = qualifying(`imp-${how.replace(' ', '')}`);
      if (how === 'import') expect(app.journal.addMany([rec]).added).toBe(1);
      else expect(app.journal.add(rec).ok).toBe(true);
      await flush();
      expect(app.missionPanel!.isOpen()).toBe(false);
      expect(document.querySelector('.mission-panel .mp-verdict')).toBeNull();
      expect(q('.toast').textContent).toBe('이 미션은 가져온 기록으로 이미 끝났어.');
      expect(barShown()).toBe(false);
    }
  });

  test('an import during a mission that ends it quietly keeps the import result visible: the toast holds both the counts and the mission sentence (follow-up 1)', async () => {
    const savedPlace = (p: Place) => ({ id: p.id, nameKo: p.nameKo, latDeg: p.latDeg, lonDeg: p.lonDeg, elevationM: p.elevationM, timeZone: p.timeZone });
    const st = (p: Place): SavedState => ({
      place: savedPlace(p), instantIso: T0.toISOString(), equipment: { kind: 'eye' }, targetId: null,
      view: { azDeg: 120, altDeg: 30, fovDeg: 60, mode: 'sky' }, zoom: 1, options: { lines: true, names: false }, data: { ...DATA_VERSION },
    });
    const rec = makeComparison('impq1', '2027-01-01T00:00:00.000Z', 'sky', { type: 'constellation', iau: 'Ori' }, 'sameSubject', st(SEOUL), st(placeById('sydney')!))!;
    openMissions();
    expect(name()).toBe('지구 반대편의 오리온자리');
    click(inPanel('시작'));
    click(inPanel('옆으로 누워서'));
    expect(barShown()).toBe(true);
    openMenu();
    click(byText('도감', q('.menu-sheet')));
    const seen: string[] = [];
    new MutationObserver(() => seen.push(q('.toast-box').textContent ?? '')).observe(q('.toast-box'), { childList: true, characterData: true, subtree: true });
    const text = JSON.stringify({ app: 'sky-explorer', kind: 'journal', v: 1, exportedAt: NOW.toISOString(), records: [rec, 'junk', { kind: 'nope' }] });
    const input = q<HTMLInputElement>('.journal-screen input[type=file]');
    const file = new File([text], 'journal.json', { type: 'application/json' });
    if (typeof file.text !== 'function') Object.defineProperty(file, 'text', { value: async () => text });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change'));
    for (let i = 0; i < 5; i++) await flush();
    const shown = q('.toast-box');
    expect(shown.hidden).toBe(false);
    expect(shown.textContent).toContain('기록 1개를 가져왔어.');
    expect(shown.textContent).toContain('2개는 읽을 수 없었어.');
    expect(shown.textContent).toContain('이 미션은 가져온 기록으로 이미 끝났어.');
    expect(app.missionPanel!.isOpen()).toBe(false);
    await flush();
    expect(seen.at(-1)).toBe(shown.textContent);
  });

  test('place mission end to end: offer → predict → each "다음에 할 일" → save → found with the match line → explanation → stamp', () => {
    openMissions();
    expect(app.missionPanel!.isOpen()).toBe(true);
    expect(app.menu.isOpen()).toBe(false);
    expect(name()).toBe('지구 반대편의 오리온자리');
    expect(panel().querySelector('.mp-line')!.textContent).toBe('두 곳에서 오리온자리를 견줘 보자.');
    click(inPanel('시작'));
    click(inPanel('옆으로 누워서'));
    expect(app.missionPanel!.isOpen()).toBe(false);
    // 1) 막대
    expect(barShown()).toBe(true);
    expect(barLine()).toBe('지구 반대편의 오리온자리: 먼저 이 하늘을 기억하자.');
    click(byText('하늘 비교 시작', q('.activity-mission')));
    // 2) 비교 막대의 첫 줄(미션 막대는 비교 뒤에 숨는다)
    expect(app.skyCompare!.snapshot()).toMatchObject({ aim: 'sameSubject', subject: { type: 'constellation', iau: 'Ori' } });
    expect(q('.activity-mission').hidden).toBe(true);
    expect(q('.sky-compare-bar .sc-hint').textContent).toBe('지구 반대편의 오리온자리: 위쪽의 장소 버튼을 눌러 먼 도시를 골라 봐.');
    // 지도에서 시드니로
    click(q('.ctl-place'));
    click(byText('시드니', q('.map-screen')));
    click(byText('여기로 이동', q('.map-screen')));
    expect(app.mapScreen.isOpen()).toBe(false);
    expect(app.store.get().place.id).toBe('sydney');
    expect(q('.sky-compare-bar .sc-hint').textContent).toBe("지구 반대편의 오리온자리: 이제 '도감에 기록'을 눌러 봐.");
    click(byText('도감에 기록', q('.sky-compare-bar')));
    // 3) 결과
    const rec = app.journal.all().find((r) => r.kind === 'comparison')!;
    expect(rec.kind).toBe('comparison');
    if (rec.kind !== 'comparison') return;
    const m = MISSIONS.find((x) => x.id === 'placeOrion')!;
    const d = describeDifference(orderForMission(m, rec), realSky);
    expect(app.missionPanel!.isOpen()).toBe(true);
    expect(q('.sky-compare-bar .sc-hint').hidden).toBe(true);
    const lines = [...panel().querySelectorAll('.mp-result li')].map((li) => li.textContent);
    expect(lines).toEqual(d.lines.map((l) => `${l.text} ${{ calculated: '계산', cited: '출처 있음', derived: '근사', assumed: '가정' }[l.basis]}`));
    expect(d.findings.tilt).toBeDefined();
    const want = m.choices[1].findings.includes(d.findings.tilt!) ? '예상이 맞았어!' : '예상과 달랐네!';
    expect(panel().querySelector('.mp-verdict')!.textContent).toBe(want);
    expect(panel().querySelector('.mp-guess')!.textContent).toBe('네 예상: 옆으로 누워서');
    click(inPanel('설명 보기'));
    expect(panel().querySelector('.mp-tag')!.textContent).toBe('설명');
    expect(panel().querySelector('.mp-explain-text')!.textContent).toBe(m.explain);
    click(inPanel('끝'));
    expect(app.missionPanel!.isOpen()).toBe(false);
    expect(document.activeElement).toBe(byText('메뉴', q('.ctl-top-right')));
    expect(missionsDone(app.journal.all(), known())).toEqual(['placeOrion']);
    expect(barShown()).toBe(false);
    expect(app.skyCompare!.active()).toBe(true); // 비교는 그대로
    expect(q('.sky-compare-bar .sc-hint').hidden).toBe(true);
    // 도감의 스탬프
    app.skyCompare!.stop();
    openMenu();
    click(byText('도감', q('.menu-sheet')));
    expect(stampOfMissions()).toBe('1/6');
  });

  /** 도구: 활동 막대·관측 화면·비교 막대 가운데 지금 "다음에 할 일"이 보이는 곳과 글. */
  const hintNow = (): [string, string] | null => {
    const vis = (sel: string) => {
      const e = document.querySelector<HTMLElement>(sel);
      return e && !e.hidden && !e.closest('[hidden]') && e.textContent ? e.textContent : null;
    };
    const bar = vis('.activity-mission .mb-line');
    const os = vis('.observe-screen .os-hint');
    const sc = vis('.sky-compare-bar .sc-hint');
    const shown = [bar && ['bar', bar], os && ['eyepiece', os], sc && ['compare', sc]].filter(Boolean) as [string, string][];
    expect(shown.length).toBeLessThanOrEqual(1);
    return shown[0] ?? null;
  };
  const bagItem = (name: string) => [...q('.equipment-bag').querySelectorAll<HTMLElement>('.eb-item')].find((b) => b.querySelector('.eb-name')!.textContent === name)!;

  test.each([
    ['saturnTwoScopes', '배율이 다른 두 장비로 본 토성', '더 크게', '토성'],
    ['pleiadesTwoViews', '쌍안경과 망원경의 플레이아데스', '쌍안경', '플레이아데스'],
  ] as const)('equipment mission %s from the naked eye: following the lines literally completes it without a shortfall; right after saving the screens close and the result opens', (id, title, guess, name) => {
    app.store.setEquipment({ kind: 'eye' });
    app.store.setInstant(new Date('2026-01-15T10:00:00Z')); // 서울 19:00: 토성과 플레이아데스가 떠 있고 어둡다
    openMissions();
    for (let i = 0; i < 6 && panel().querySelector('.mp-name')!.textContent !== title; i++) click(inPanel('다른 미션'));
    expect(panel().querySelector('.mp-name')!.textContent).toBe(title);
    click(inPanel('시작'));
    click(inPanel(guess));
    const seen: [string, string][] = [];
    const note = () => {
      const h = hintNow();
      if (h && (seen.length === 0 || seen.at(-1)![1] !== h[1])) seen.push(h);
      return h;
    };
    // 1) 관측하러 가기
    expect(note()).toEqual(['bar', `${title}: 먼저 ${name}${name === '토성' ? '을' : '를'} 관측하자.`]);
    click(byText('관측하러 가기', q('.activity-mission')));
    expect(app.observeScreen.isOpen()).toBe(true);
    // 2) 위쪽의 장비 버튼(관측 화면이 열린 채로 쓴다)
    const line2 = id === 'saturnTwoScopes' ? "위쪽의 '맨눈' 버튼을 눌러 망원경을 골라 봐." : "위쪽의 '맨눈' 버튼을 눌러 쌍안경을 골라 봐.";
    expect(note()).toEqual(['eyepiece', `${title}: ${line2}`]);
    const eqBtn = q('.ctl-equipment');
    expect(eqBtn.closest('[inert]')).toBeNull();
    click(eqBtn);
    if (id === 'saturnTwoScopes') {
      click(bagItem('70mm 굴절 망원경'));
      click(byText('20mm · 45배', q('.equipment-bag')));
    } else {
      click(bagItem('쌍안경'));
    }
    if (app.overlays.isOpen('equipment-bag')) click(eqBtn);
    expect(app.observeScreen.isOpen()).toBe(true);
    // 3) 장비 비교
    const line3 = id === 'saturnTwoScopes' ? "'장비 비교'를 눌러 같은 망원경에 X-Cel LX 9mm를 골라 봐." : "'장비 비교'를 눌러 망원경을 골라 봐.";
    expect(note()).toEqual(['eyepiece', `${title}: ${line3}`]);
    for (const cb of rafQueue.splice(0)) cb(0);
    click(byText('장비 비교', q('.observe-screen')));
    if (id === 'saturnTwoScopes') click(byText('X-Cel LX 9mm · 100배', q('.equipment-bag'))); // 같은 70mm 에 X-Cel
    else {
      click(bagItem('203mm 반사 망원경'));
      click(byText('X-Cel LX 9mm · 133배', q('.equipment-bag')));
    }
    click(q('.equipment-bag .eb-confirm'));
    expect(app.compareScreen.isOpen()).toBe(true);
    // 4) 도감에 기록 → 화면이 닫히고 결과가 바로 열린다
    click(byText('도감에 기록', q('.compare-screen')));
    expect(app.compareScreen.isOpen()).toBe(false);
    expect(app.observeScreen.isOpen()).toBe(false); // 'parent' 로 닫혀 접안경 화면으로 돌아가지 않는다
    expect(app.missionPanel!.isOpen()).toBe(true);
    expect(q('.toast-box').hidden).toBe(true); // 모자람 알림이 없다
    expect(seen.map((x) => x[0])).toEqual(['bar', 'eyepiece', 'eyepiece']);
    const rec = app.journal.all().find((r) => r.kind === 'comparison')!;
    if (rec.kind !== 'comparison') throw new Error('no comparison');
    const m = MISSIONS.find((x) => x.id === id)!;
    const d = describeDifference(orderForMission(m, rec), realSky);
    expect([...panel().querySelectorAll('.mp-result li')].map((li) => li.textContent)).toEqual(
      d.lines.map((l) => `${l.text} ${{ calculated: '계산', cited: '출처 있음', derived: '근사', assumed: '가정' }[l.basis]}`));
    const f = d.findings[m.dimension];
    const choice = m.choices.find((c) => c.text === guess)!;
    const verdict = f === undefined ? '이번에는 답을 확인할 수 없었어. 두 쪽 모두에서 잘 보일 때 다시 해 보면 알 수 있어.' : choice.findings.includes(f) ? '예상이 맞았어!' : '예상과 달랐네!';
    expect(panel().querySelector('.mp-verdict')!.textContent).toBe(verdict);
    expect(panel().querySelector('.mp-guess')!.textContent).toBe(`네 예상: ${guess}`);
    click(inPanel('설명 보기'));
    expect(panel().querySelector('.mp-explain-text')!.textContent).toBe(m.explain);
    click(inPanel('끝'));
    expect(missionsDone(app.journal.all(), known())).toEqual([id]);
    openMenu();
    click(byText('도감', q('.menu-sheet')));
    expect(stampOfMissions()).toBe('1/6');
  });

  test('both equipment missions in a row from the naked eye: no shortfall toast at any step', () => {
    const toastSpy = vi.spyOn(app.toast, 'show');
    const lines: string[] = [];
    app.store.setEquipment({ kind: 'eye' });
    app.store.setInstant(new Date('2026-01-15T10:00:00Z'));
    for (const [title, guess, pick] of [['배율이 다른 두 장비로 본 토성', '더 크게', 'scope'], ['쌍안경과 망원경의 플레이아데스', '쌍안경', 'bino']] as const) {
      openMissions();
      for (let i = 0; i < 6 && panel().querySelector('.mp-name')!.textContent !== title; i++) click(inPanel('다른 미션'));
      click(inPanel('시작'));
      click(inPanel(guess));
      click(byText('관측하러 가기', q('.activity-mission')));
      const line = q('.observe-screen .os-hint').textContent!;
      if (line.includes("' 버튼을 눌러")) {
        click(q('.ctl-equipment'));
        if (pick === 'scope') {
          click(bagItem('70mm 굴절 망원경'));
          click(byText('20mm · 45배', q('.equipment-bag')));
        } else click(bagItem('쌍안경'));
        if (app.overlays.isOpen('equipment-bag')) click(q('.ctl-equipment'));
      }
      for (const cb of rafQueue.splice(0)) cb(0);
      const compareLine = q('.observe-screen .os-hint').textContent!;
      lines.push(line, compareLine);
      click(byText('장비 비교', q('.observe-screen')));
      const same = /같은 망원경에 (.+)(을|를) 골라 봐\.$/.exec(compareLine);
      if (same) click([...q('.equipment-bag').querySelectorAll('.eb-eyepiece')].find((b) => b.textContent!.startsWith(`${same[1]} ·`))!);
      else if (compareLine.endsWith("'장비 비교'를 눌러 쌍안경을 골라 봐.")) click(bagItem('쌍안경'));
      else {
        click(bagItem('203mm 반사 망원경'));
        click(byText('X-Cel LX 9mm · 133배', q('.equipment-bag')));
      }
      click(q('.equipment-bag .eb-confirm'));
      click(byText('도감에 기록', q('.compare-screen')));
      expect(app.missionPanel!.isOpen()).toBe(true);
      click(inPanel('설명 보기'));
      click(inPanel('끝'));
    }
    expect(missionsDone(app.journal.all(), known()).sort()).toEqual(['pleiadesTwoViews', 'saturnTwoScopes']);
    expect(toastSpy.mock.calls.filter(([t]) => t !== '')).toEqual([]);
    // 둘째 미션은 첫 미션의 망원경(70mm·20mm)을 들고 시작한다: 쌍안경과 비교하라는 줄을 따른다
    expect(lines).toEqual([
      "배율이 다른 두 장비로 본 토성: 위쪽의 '맨눈' 버튼을 눌러 망원경을 골라 봐.",
      "배율이 다른 두 장비로 본 토성: '장비 비교'를 눌러 같은 망원경에 X-Cel LX 9mm를 골라 봐.",
      "쌍안경과 망원경의 플레이아데스: '장비 비교'를 눌러 쌍안경을 골라 봐.",
      "쌍안경과 망원경의 플레이아데스: '장비 비교'를 눌러 쌍안경을 골라 봐.",
    ]);
  });

  test('two cities in opposite hemispheres less than 50° apart (Singapore → Nairobi): the latitudeFar toast, the mission stays in progress', () => {
    app.store.setPlace(placeById('singapore')!); // 1.4°N
    openMissions();
    for (let i = 0; i < 6 && panel().querySelector('.mp-name')!.textContent !== '지구 반대편의 오리온자리'; i++) click(inPanel('다른 미션'));
    click(inPanel('시작'));
    click(inPanel('똑같이'));
    click(byText('하늘 비교 시작', q('.activity-mission')));
    app.store.setPlace(placeById('nairobi')!); // 1.3°S: 적도 건너편, 위도 차 2.6°
    click(byText('도감에 기록', q('.sky-compare-bar')));
    expect(q('.toast-box').textContent).toBe('위도가 50도 넘게 다른 두 곳을 비교해 봐.');
    expect(app.missionPanel!.isOpen()).toBe(false);
    expect(q('.sky-compare-bar .sc-hint').textContent).toBe('지구 반대편의 오리온자리: 위쪽의 장소 버튼을 눌러 먼 도시를 골라 봐.');
  });

  test('"다른 미션" from Sydney at night cycles through every undone mission', () => {
    app.store.setPlace(placeById('sydney')!); // 2026-01-15T12:00Z = 시드니 23:00
    openMissions();
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) {
      seen.add(panel().querySelector('.mp-name')!.textContent!);
      click(inPanel('다른 미션'));
    }
    expect(seen.size).toBe(6);
  });

  test('a place comparison in the same hemisphere: the hemisphere toast, the mission stays in progress', () => {
    openMissions();
    click(inPanel('시작'));
    click(inPanel('똑같이'));
    click(byText('하늘 비교 시작', q('.activity-mission')));
    app.store.setPlace(placeById('singapore')!); // 북반구: 적도 건너편이 아니다
    click(byText('도감에 기록', q('.sky-compare-bar')));
    expect(q('.toast-box').textContent).toBe('적도 건너편의 도시와 비교해 봐.');
    expect(app.missionPanel!.isOpen()).toBe(false);
    expect(q('.sky-compare-bar .sc-hint').textContent).toBe('지구 반대편의 오리온자리: 위쪽의 장소 버튼을 눌러 먼 도시를 골라 봐.');
  });

  test('the panel and the other sheets are one at a time; Escape closes it and keeps the mission', () => {
    openMissions();
    click(inPanel('시작'));
    openMenu(); // 메뉴가 열리면 패널은 닫힌다
    expect(app.menu.isOpen()).toBe(true);
    expect(app.missionPanel!.isOpen()).toBe(false);
    click(byText('미션', q('.menu-sheet')));
    expect(app.menu.isOpen()).toBe(false);
    expect(panel().querySelector('.mp-line')!.textContent).toBe('적도 건너편에서는 오리온자리가 어떻게 놓여 보일까?');
    escape();
    expect(app.missionPanel!.isOpen()).toBe(false);
    expect(app.overlays.inputPaused()).toBe(false);
  });

  test('"그만두기" in doing nulls every hint and leaves the sky comparison running', () => {
    openMissions();
    click(inPanel('시작'));
    click(inPanel('똑같이'));
    click(byText('하늘 비교 시작', q('.activity-mission')));
    expect(q('.sky-compare-bar .sc-hint').hidden).toBe(false);
    openMissions();
    expect(byText('그만두기', panel())).toBeUndefined();
    click(inPanel('미션 그만두기'));
    expect(q('.sky-compare-bar .sc-hint').hidden).toBe(true);
    expect(app.skyCompare!.active()).toBe(true);
    app.skyCompare!.stop();
    expect(barShown()).toBe(false);
  });
});

describe('createApp: 도감의 "하늘에서 찾기" (fix wave C, 14)', () => {
  let realSky: SkyData;
  const SEOUL = placeById('seoul')!;
  const NIGHT = new Date('2026-01-15T12:00:00Z'); // 서울 21:00
  const NOON = new Date('2026-01-15T03:00:00Z'); // 서울 12:00

  beforeEach(async () => {
    realSky ??= await loadSkyData((async (input: RequestInfo | URL) => {
      const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch);
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true });
    fake = fakeScene();
    storage = memoryStorage();
    rafQueue = [];
    app = createApp({
      scene: fake.scene,
      canvas: canvas as HTMLCanvasElement,
      skyStars: STARS,
      sky: realSky,
      storage,
      matchMedia: null,
      now: () => NOW,
      requestFrame: (cb) => rafQueue.push(cb),
      cancelFrame: () => void (rafQueue = []),
      observe: { createContext: () => createFakeContext().ctx, canvasSize: () => ({ width: 300, height: 300 }) },
      map: { createContext: () => ({ setTransform: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn() }) as unknown as CanvasRenderingContext2D, mapArea: () => ({ width: 360, height: 180 }) },
    });
    app.store.setPlace(SEOUL);
    app.store.setInstant(NIGHT);
  });

  const nameOf = (iau: string) => realSky.constellations.find((c) => c.iau === iau)!.nameKo;
  /** 메뉴 → 도감 → 별자리 → 그 별자리 칸(기록이 없어 "하늘에서 찾기" 단추). */
  function findFromJournal(iau: string): void {
    click(byText('메뉴', q('.ctl-top-right')));
    click(byText('도감', q('.menu-sheet')));
    expect(app.journalScreen.isOpen()).toBe(true);
    click(byText('별자리', q('.journal-screen')));
    const cell = byText(`${nameOf(iau)} 하늘에서 찾기`, q('.journal-screen'));
    expect(cell).toBeDefined();
    cell.focus();
    click(cell);
  }
  const toastText = () => (q('.toast-box').hidden ? '' : q('.toast-box').textContent);
  const sheet = () => q('.info-sheet');

  test('success: the journal closes, the sky view turns to the constellation\'s centre (within 1°) keeping the field of view, and its sheet is open with focus inside', () => {
    const fov = app.explorer.state().view.fovDeg;
    expect(app.explorer.state().mode).toBe('walk');
    findFromJournal('Ori');
    expect(app.journalScreen.isOpen()).toBe(false);
    const st = app.explorer.state();
    expect(st.mode).toBe('sky');
    expect(st.view.fovDeg).toBe(fov);
    const c = constellationSky(realSky.constellations.find((x) => x.iau === 'Ori')!, realSky, SEOUL, NIGHT).centre;
    expect(c.altDeg).toBeGreaterThan(0);
    expect(c.altDeg).toBeLessThan(85);
    const DEG = Math.PI / 180;
    const cosD = Math.sin(st.view.altDeg * DEG) * Math.sin(c.altDeg * DEG) + Math.cos(st.view.altDeg * DEG) * Math.cos(c.altDeg * DEG) * Math.cos((st.view.azDeg - c.azDeg) * DEG);
    expect(Math.acos(Math.min(1, cosD)) / DEG).toBeLessThan(1);
    expect(app.overlays.isOpen('info-sheet')).toBe(true);
    expect(sheet().hidden).toBe(false);
    expect(sheet().querySelector('.is-name')!.textContent).toBe('오리온자리');
    const record = byText('도감에 기록', sheet());
    expect(record).toBeDefined();
    expect(record.hidden).toBe(false);
    expect(sheet().contains(document.activeElement)).toBe(true);
  });

  test('Crux from Seoul is below the horizon: "남십자자리는 지금 여기서 땅 아래에 있어." and the journal stays open', () => {
    const view = { ...app.explorer.state().view };
    findFromJournal('Cru');
    expect(nameOf('Cru')).toBe('남십자자리');
    expect(toastText()).toBe('남십자자리는 지금 여기서 땅 아래에 있어.');
    expect(app.journalScreen.isOpen()).toBe(true);
    expect(app.explorer.state().view).toEqual(view);
    expect(app.overlays.isOpen('info-sheet')).toBe(false);
  });

  test('the topic particle follows the name (은 after a final consonant, 는 otherwise)', () => {
    expect(FIND_BELOW_TEXT('남십자자리')).toBe('남십자자리는 지금 여기서 땅 아래에 있어.');
    expect(FIND_BELOW_TEXT('북극성')).toBe('북극성은 지금 여기서 땅 아래에 있어.');
  });

  test('a daytime instant: "지금은 하늘이 밝아서 별자리를 찾기 어려워." and the journal stays open (Ursa Minor is up but the sky is bright)', () => {
    app.store.setInstant(NOON);
    expect(starVisibility(bodyState('sun', SEOUL, NOON).horizontal.altDeg)).toBeLessThan(SKY_TAP_MIN_VISIBILITY);
    findFromJournal('UMi');
    expect(toastText()).toBe('지금은 하늘이 밝아서 별자리를 찾기 어려워.');
    expect(app.journalScreen.isOpen()).toBe(true);
    expect(app.overlays.isOpen('info-sheet')).toBe(false);
  });

  test('an active same-subject sky comparison (look locked): "하늘 비교를 그만둔 뒤에 찾아볼 수 있어." and nothing turns', () => {
    app.skyCompare!.start('sameSubject', { type: 'constellation', iau: 'Ori' });
    expect(app.skyCompare!.active()).toBe(true);
    const view = { ...app.explorer.state().view };
    findFromJournal('UMi');
    expect(toastText()).toBe('하늘 비교를 그만둔 뒤에 찾아볼 수 있어.');
    expect(app.journalScreen.isOpen()).toBe(true);
    expect(app.explorer.state().view).toEqual(view);
    expect(app.overlays.isOpen('info-sheet')).toBe(false);
  });

  test('ANY active sky comparison refuses (same direction too): the toast, the journal stays, nothing turns (follow-up 2)', () => {
    app.skyCompare!.start('sameDirection', { type: 'sky' });
    expect(app.skyCompare!.active()).toBe(true);
    const view = { ...app.explorer.state().view };
    findFromJournal('UMi');
    expect(toastText()).toBe('하늘 비교를 그만둔 뒤에 찾아볼 수 있어.');
    expect(app.journalScreen.isOpen()).toBe(true);
    expect(app.explorer.state().view).toEqual(view);
    expect(app.overlays.isOpen('info-sheet')).toBe(false);
  });

  test('a constellation with records: the expanded list\'s "하늘에서 찾기" does the same', () => {
    expect(app.journal.add(app.records.found('Ori')).ok).toBe(true);
    click(byText('메뉴', q('.ctl-top-right')));
    click(byText('도감', q('.menu-sheet')));
    click(byText('별자리', q('.journal-screen')));
    click(byText('오리온자리 기록 1개', q('.journal-screen')));
    click(byText('하늘에서 찾기', q('.journal-screen .js-records-head')));
    expect(app.journalScreen.isOpen()).toBe(false);
    expect(sheet().querySelector('.is-name')!.textContent).toBe('오리온자리');
  });
});

describe('createApp: a sky comparison that fails to start (follow-up 3)', () => {
  let realSky: SkyData;
  const SEOUL = placeById('seoul')!;
  const T0 = new Date('2026-01-15T12:00:00Z');
  let errors: { mock: { calls: unknown[][] }; mockRestore(): void };

  beforeEach(async () => {
    realSky ??= await loadSkyData((async (input: RequestInfo | URL) => {
      const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch);
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true });
    fake = fakeScene();
    fake.scene.captureStill.mockImplementation(() => {
      throw new Error('capture broke');
    });
    errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    rafQueue = [];
    app = createApp({
      scene: fake.scene,
      canvas: canvas as HTMLCanvasElement,
      skyStars: STARS,
      sky: realSky,
      storage: memoryStorage(),
      matchMedia: null,
      now: () => NOW,
      requestFrame: (cb) => rafQueue.push(cb),
      cancelFrame: () => void (rafQueue = []),
      observe: { createContext: () => createFakeContext().ctx, canvasSize: () => ({ width: 300, height: 300 }) },
      map: { createContext: () => ({ setTransform: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn() }) as unknown as CanvasRenderingContext2D, mapArea: () => ({ width: 360, height: 180 }) },
    });
    app.store.setPlace(SEOUL);
    app.store.setInstant(T0);
  });
  afterEach(() => errors.mockRestore());

  const toastText = () => (q('.toast-box').hidden ? '' : q('.toast-box').textContent);
  const FAIL = '하늘 비교를 시작하지 못했어.';
  const startErrors = () => errors.mock.calls.filter((c: unknown[]) => c.some((x: unknown) => x instanceof Error && x.message === 'capture broke')).length;
  function expectFailed(): void {
    expect(app.skyCompare!.active()).toBe(false);
    expect(toastText()).toBe(FAIL);
    expect(startErrors()).toBe(1);
  }

  test('menu "하늘 비교": no throw escapes, the toast, one console.error', () => {
    click(byText('메뉴', q('.ctl-top-right')));
    expect(() => click(byText('하늘 비교', q('.menu-sheet')))).not.toThrow();
    expectFailed();
  });

  test('the info sheet\'s "이것으로 하늘 비교" (constellation)', () => {
    click(byText('메뉴', q('.ctl-top-right')));
    click(byText('도감', q('.menu-sheet')));
    click(byText('별자리', q('.journal-screen')));
    click(byText('오리온자리 하늘에서 찾기', q('.journal-screen')));
    expect(() => click(byText('이것으로 하늘 비교', q('.info-sheet')))).not.toThrow();
    expectFailed();
  });

  test('the target sheet\'s "이것으로 하늘 비교"', () => {
    const up = TARGETS.find((t) => t.body !== 'sun' && targetHorizontal(t, SEOUL, T0).altDeg > 10)!;
    const moonH = targetHorizontal(up, SEOUL, T0);
    fake.scene.projectHorizontal.mockImplementation((h) => (Math.abs(h.azDeg - moonH.azDeg) < 1e-6 && Math.abs(h.altDeg - moonH.altDeg) < 1e-6 ? { x: 300, y: 200 } : null));
    const fire = (type: string) => {
      const e = new MouseEvent(type, { bubbles: true, clientX: 300, clientY: 200 });
      Object.defineProperty(e, 'pointerId', { value: 9 });
      Object.defineProperty(e, 'pointerType', { value: 'mouse' });
      canvas.dispatchEvent(e);
    };
    fire('pointerdown');
    fire('pointerup');
    const sheet = q('.target-sheet');
    expect(sheet.hidden).toBe(false);
    expect(() => click(byText('이것으로 하늘 비교', sheet))).not.toThrow();
    expectFailed();
  });

  test('the mission bar\'s "하늘 비교 시작": the toast; the mission stays in progress', () => {
    click(byText('메뉴', q('.ctl-top-right')));
    click(byText('미션', q('.menu-sheet')));
    click(byText('시작', q('.mission-panel')));
    click(q('.mission-panel .mp-choice'));
    expect(() => click(byText('하늘 비교 시작', q('.activity-mission')))).not.toThrow();
    expectFailed();
    expect(q('.activity-mission .mb-line').textContent).toContain('먼저 이 하늘을 기억하자.');
  });

  test('replay of a sky comparison: the toast; the conditions it already applied stay (place b)', () => {
    const savedPlace = (p: Place) => ({ id: p.id, nameKo: p.nameKo, latDeg: p.latDeg, lonDeg: p.lonDeg, elevationM: p.elevationM, timeZone: p.timeZone });
    const st = (p: Place): SavedState => ({
      place: savedPlace(p), instantIso: T0.toISOString(), equipment: { kind: 'eye' }, targetId: null,
      view: { azDeg: 120, altDeg: 30, fovDeg: 60, mode: 'sky' }, zoom: 1, options: { lines: true, names: false }, data: { ...DATA_VERSION },
    });
    const rec = makeComparison('rpl1', T0.toISOString(), 'sky', { type: 'constellation', iau: 'Ori' }, 'sameSubject', st(SEOUL), st(placeById('sydney')!))!;
    expect(() => app.replay(rec)).not.toThrow();
    expectFailed();
    expect(app.store.get().place.id).toBe('sydney');
  });
});

describe('createApp: the sky tap passes the screen size to pickSky (follow-up 4)', () => {
  const mkStar = (id: number, hip: number | null, raHours: number, decDeg: number, mag: number): Star => ({ id, hip, raHours, decDeg, mag, ci: 0.5, pmRaMasYr: 0, pmDecMasYr: 0 });
  // 서울에서 늘 떠 있는 세 별: 11·12 는 이름 있는 선의 별, 13 은 이름 없는 별. 선 11–12, 12–13.
  const STARS3 = [mkStar(11, 201, 3, 85, 2), mkStar(12, 202, 5, 80, 2.5), mkStar(13, 203, 7, 75, 3)];
  const CONS3: Constellation[] = [{ iau: 'Ccc', nameKo: '짧은자리', lines: [[201, 202], [202, 203]] }];

  test('a constellation whose ON-SCREEN line hugs its own stars is offered with the star; its long part is off the 800×400 canvas', () => {
    const sky: SkyData = {
      stars: STARS3,
      byHip: new Map(STARS3.map((st) => [st.hip!, st])),
      names: new Map([[11, 'Aleph'], [12, 'Beth']]),
      constellations: CONS3,
    };
    fake = fakeScene();
    rafQueue = [];
    app = createApp({
      scene: fake.scene, canvas: canvas as HTMLCanvasElement, skyStars: STARS, sky, storage: memoryStorage(), matchMedia: null, now: () => NOW,
      requestFrame: (cb) => rafQueue.push(cb), cancelFrame: () => void (rafQueue = []),
      observe: { createContext: () => createFakeContext().ctx, canvasSize: () => ({ width: 300, height: 300 }) },
      map: { createContext: () => ({ setTransform: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn() }) as unknown as CanvasRenderingContext2D, mapArea: () => ({ width: 360, height: 180 }) },
    });
    const { place, instant } = app.store.get();
    expect(starVisibility(bodyState('sun', place, instant).horizontal.altDeg)).toBeGreaterThanOrEqual(SKY_TAP_MIN_VISIBILITY);
    const hs = STARS3.map((st) => starHorizontal(st, place, instant));
    for (const h of hs) expect(h.altDeg).toBeGreaterThan(0);
    const near = (a: Horizontal, b: Horizontal) => Math.abs(a.azDeg - b.azDeg) < 1e-6 && Math.abs(a.altDeg - b.altDeg) < 1e-6;
    // 11 → (400, 3), 12 → (410, 3), 13 → (410, −3000): 화면 안의 선은 두 이름 있는 별의 8px 안뿐
    const at = [{ x: 400, y: 3 }, { x: 410, y: 3 }, { x: 410, y: -3000 }];
    fake.scene.projectUnclipped.mockImplementation((h) => {
      const i = hs.findIndex((x) => near(x, h));
      return i < 0 ? null : at[i];
    });
    const fire = (type: string) => {
      const e = new MouseEvent(type, { bubbles: true, clientX: 401, clientY: 3 });
      Object.defineProperty(e, 'pointerId', { value: 5 });
      Object.defineProperty(e, 'pointerType', { value: 'mouse' });
      canvas.dispatchEvent(e);
    };
    fire('pointerdown');
    fire('pointerup');
    const sheet = q('.info-sheet');
    expect(sheet.hidden).toBe(false);
    const picks = [...sheet.querySelectorAll('.is-pick')].map((b) => b.textContent);
    expect(picks).toEqual(['Aleph', 'Beth', '짧은자리']); // 화면 크기를 넘기지 않으면 짧은자리가 빠진다
  });
});

describe('createApp: 첫 안내 (task 19)', () => {
  let realSky: SkyData;
  const DONE_JOINED = "잘했어! 이제 마음대로 탐험해 봐. 내 위치의 하늘도 볼 수 있어. 지도에서 '내 위치'를 눌러 봐.";
  const LOCATION_ONLY = "내 위치의 하늘도 볼 수 있어. 지도에서 '내 위치'를 눌러 봐.";
  const guideSlot = () => q('.activity-guide');
  const guideText = () => guideSlot().textContent!;
  const guideShown = () => !q('.activity-bar').hidden && !guideSlot().hidden;
  const toastText = () => (q('.toast-box').hidden ? '' : q('.toast-box').textContent);
  const guideBtn = (label: string) => byText(label, guideSlot());
  const walkAway = () => {
    key('keydown', 'KeyW');
    fake.frame(100, 30);
    key('keyup', 'KeyW');
  };

  function startGuide(opts: { storage?: Parameters<typeof createApp>[0]['storage']; coarse?: boolean; sky?: boolean; initial?: Record<string, string> } = {}): void {
    fake = fakeScene();
    storage = memoryStorage({ [GUIDE_KEY]: '', ...(opts.initial ?? {}) });
    rafQueue = [];
    app = createApp({
      scene: fake.scene,
      canvas: canvas as HTMLCanvasElement,
      skyStars: STARS,
      ...(opts.sky ? { sky: realSky } : {}),
      storage: opts.storage === undefined ? storage : opts.storage,
      matchMedia: opts.coarse ? ((q: string) => ({ matches: q.includes('coarse'), addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList) : null,
      now: () => NOW,
      requestFrame: (cb) => rafQueue.push(cb),
      cancelFrame: () => void (rafQueue = []),
      observe: { createContext: () => createFakeContext().ctx, canvasSize: () => ({ width: 300, height: 300 }) },
      map: { createContext: () => ({ setTransform: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn() }) as unknown as CanvasRenderingContext2D, mapArea: () => ({ width: 360, height: 180 }) },
    });
  }
  const runFrames = () => {
    const q2 = rafQueue.splice(0);
    for (const cb of q2) cb(0);
  };

  beforeEach(async () => {
    realSky ??= await loadSkyData((async (input: RequestInfo | URL) => {
      const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch);
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true });
  });

  test('first run: step 1 is shown and the guide exists', () => {
    startGuide();
    expect(app.firstGuide).not.toBeNull();
    expect(guideShown()).toBe(true);
    expect(guideText()).toContain('걸어 보자. W, A, S, D 키로 움직여.');
  });

  test('touch devices get the touch wording', () => {
    startGuide({ coarse: true });
    expect(guideText()).toContain('걸어 보자. 화면 왼쪽을 누르고 밀어 봐.');
  });

  test('already done: no guide, no bar', () => {
    startGuide({ initial: { [GUIDE_KEY]: '{"v":1,"done":true}' } });
    expect(app.firstGuide).toBeNull();
    expect(guideShown()).toBe(false);
    expect(q('.activity-bar').hidden).toBe(true);
  });

  test('full flow: walk → step 2 → sky view → step 3 names the target → 관측하러 가기 opens its eyepiece → drew finishes it with ONE joined toast', () => {
    startGuide();
    walkAway();
    expect(guideText()).toContain('하늘을 올려다보자');
    click(byText('하늘 보기', q('.ctl-top-right')));
    expect(app.explorer.state().mode).toBe('sky');
    const { target } = firstTarget(app.store.get().place, app.store.get().instant)!;
    expect(guideText()).toContain(`지금은 ${target.nameKo}`);
    expect(storage.data.has(GUIDE_KEY)).toBe(false);
    click(guideBtn('관측하러 가기'));
    expect(app.store.get().targetId).toBe(target.id);
    expect(app.observeScreen.isOpen()).toBe(true);
    expect(app.observeScreen.snapshot()?.drew).toBe(true);
    expect(toastText()).toBe(DONE_JOINED);
    expect(storage.data.get(GUIDE_KEY)).toBe('{"v":1,"done":true}');
    expect(guideShown()).toBe(false);
    expect(guideText()).toBe('');
    // 이후 다시 그려도 둘째 알림이 없다
    app.toast.show('');
    app.observeScreen.close();
    app.observeScreen.open();
    expect(toastText()).toBe('');
  });

  test('observing right away (without walking) also finishes it', () => {
    startGuide();
    app.store.setTarget('moon');
    app.observeScreen.open();
    expect(toastText()).toBe(DONE_JOINED);
    expect(storage.data.get(GUIDE_KEY)).toBe('{"v":1,"done":true}');
  });

  test('skipping at step 1: only the location sentence, stored, and a new app shows nothing', () => {
    startGuide();
    click(guideBtn('건너뛰기'));
    expect(toastText()).toBe(LOCATION_ONLY);
    expect(storage.data.get(GUIDE_KEY)).toBe('{"v":1,"done":true}');
    expect(guideShown()).toBe(false);
    const saved = new Map(storage.data);
    app.destroy();
    startGuide({ initial: Object.fromEntries(saved) });
    expect(app.firstGuide).toBeNull();
  });

  test('"건너뛰기" pressed with keyboard focus on it: focus lands on the visible 메뉴 button, not <body> (fix wave C, 16)', () => {
    startGuide();
    const skip = guideBtn('건너뛰기');
    skip.focus();
    expect(document.activeElement).toBe(skip);
    click(skip);
    expect(guideShown()).toBe(false);
    expect(document.activeElement).toBe(byText('메뉴', q('.ctl-top-right')));
  });

  test('a storage that throws: the guide still runs and ends for this session without errors', () => {
    const bad = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    startGuide({ storage: bad });
    expect(guideShown()).toBe(true);
    expect(() => click(guideBtn('건너뛰기'))).not.toThrow();
    expect(guideShown()).toBe(false);
    expect(toastText()).toBe(LOCATION_ONLY);
  });

  test('the controls stay usable during the guide: nothing is disabled or inert, menu, map and equipment bag open', () => {
    startGuide();
    const offOf = () => [...document.querySelectorAll('[inert], [aria-disabled="true"], button[disabled]')].map((e) => `${e.className}|${e.textContent}`);
    const withGuide = offOf();
    app.destroy();
    startGuide({ initial: { [GUIDE_KEY]: '{"v":1,"done":true}' } });
    expect(withGuide).toEqual(offOf()); // 안내가 꺼 둔 것은 하나도 없다(그 밖에 꺼진 것은 안내와 상관없는 것)
    app.destroy();
    startGuide();
    expect(guideShown()).toBe(true);
    expect(guideSlot().querySelectorAll('[inert], [aria-disabled], [disabled]').length).toBe(0);
    click(byText('메뉴', q('.ctl-top-right')));
    expect(app.menu.isOpen()).toBe(true);
    app.menu.close();
    click(q('.ctl-place'));
    expect(app.mapScreen.isOpen()).toBe(true);
    app.mapScreen.close();
    click(q('.ctl-equipment'));
    expect(app.overlays.isOpen('equipment-bag')).toBe(true);
    expect(guideText()).toContain('걸어 보자'); // 그동안 단계는 그대로
  });

  test('daytime: step 3 gives the suggestion sentence/button, and the jump button moves the instant', async () => {
    startGuide();
    app.store.setPlace(placeById('seoul')!);
    app.store.setInstant(new Date('2026-11-20T03:00:00Z')); // 서울 정오
    walkAway();
    click(byText('하늘 보기', q('.ctl-top-right')));
    expect(guideText()).not.toContain('보기 좋아');
    const before = app.store.get().instant.getTime();
    const go = byText('보이는 때로 이동', guideSlot());
    expect(go).toBeDefined();
    click(go);
    expect(app.store.get().instant.getTime()).toBeGreaterThan(before);
    runFrames();
    await new Promise((r) => setTimeout(r, 600)); // 다시 계산은 500 ms 이상 간격
    expect(guideText()).toContain('첫 관측을 해 보자. 지금은');
  });

  test('with the guide at step 1: the journal opens and closes, and a sky comparison starts and stops; the guide is back afterwards', () => {
    startGuide({ sky: true });
    expect(guideText()).toContain('걸어 보자');
    click(byText('메뉴', q('.ctl-top-right')));
    click(byText('도감', q('.menu-sheet')));
    expect(app.journalScreen.isOpen()).toBe(true);
    expect(q('.activity-bar').hidden).toBe(true); // 화면이 열려 있는 동안 막대는 숨는다
    app.journalScreen.close();
    expect(guideShown()).toBe(true);
    expect(guideText()).toContain('걸어 보자'); // 같은 단계
    click(byText('메뉴', q('.ctl-top-right')));
    click(byText('하늘 비교', q('.menu-sheet')));
    expect(app.skyCompare!.active()).toBe(true);
    expect(guideSlot().hidden).toBe(true); // 비교가 막대를 쓴다
    app.skyCompare!.stop();
    expect(guideShown()).toBe(true);
    // 비교가 하늘 시점으로 바꿨으므로 안내는 올려다본 것으로 3단계에 와 있다. 끝나지는 않았다.
    expect(app.firstGuide).not.toBeNull();
    expect(storage.data.has(GUIDE_KEY)).toBe(false);
    expect(guideText()).toContain('첫 관측을 해 보자');
  });

  test('a mission in "doing" hides the guide in the bar; it comes back at the same step', () => {
    startGuide({ sky: true });
    app.store.setPlace(placeById('seoul')!);
    app.store.setInstant(new Date('2026-01-15T12:00:00Z'));
    walkAway();
    expect(guideText()).toContain('하늘을 올려다보자');
    click(byText('메뉴', q('.ctl-top-right')));
    click(byText('미션', q('.menu-sheet')));
    click(byText('시작', q('.mission-panel')));
    click(byText('옆으로 누워서', q('.mission-panel')));
    expect(q('.activity-mission').hidden).toBe(false);
    expect(guideSlot().hidden).toBe(true);
    app.missionPanel!.open();
    click(byText('미션 그만두기', q('.mission-panel')));
    expect(q('.activity-mission').hidden).toBe(true);
    expect(guideShown()).toBe(true);
    expect(guideText()).toContain('하늘을 올려다보자');
  });
});

describe('createApp: constellation illustrations (phase 5 task 6)', () => {
  const inMenu = (text: string) => byText(text, q('.menu-sheet'));
  const openMenu = () => click(byText('메뉴', q('.ctl-top-right')));

  test('alignment data that failed to load: the menu switch shows the toast and stays off', () => {
    start({}, { art: null });
    expect(app.artExcludedCount).toBeNull();
    openMenu();
    click(inMenu('별자리 그림'));
    expect(q('.toast').hidden).toBe(false);
    expect(q('.toast').textContent).toBe(ART_LOAD_FAIL_TEXT);
    expect(ART_LOAD_FAIL_TEXT).toBe('별자리 그림을 불러오지 못했어.');
    expect(inMenu('별자리 그림').getAttribute('aria-pressed')).toBe('false');
    expect(app.controls.options().art).toBe(false);
    expect(fake.scene.setOptions).not.toHaveBeenCalledWith(expect.objectContaining({ art: true }));
    // 다른 단추는 그대로 쓸 수 있다
    click(inMenu('별자리 이름'));
    expect(app.controls.options().names).toBe(false);
  });

  test('loaded alignment data: the switch turns the illustrations on and off; the excluded count is on the app', () => {
    start({}, { art: { items: shippedArt(76), excludedCount: 9 } });
    expect(app.artExcludedCount).toBe(9);
    openMenu();
    click(inMenu('별자리 그림'));
    expect(app.controls.options().art).toBe(true);
    expect(fake.scene.setOptions).toHaveBeenLastCalledWith({ lines: true, names: true, art: true });
    expect(inMenu('별자리 그림').getAttribute('aria-pressed')).toBe('true');
    click(inMenu('별자리 그림'));
    expect(app.controls.options().art).toBe(false);
  });

  const loadRealSky = () => loadSkyData((async (input: RequestInfo | URL) => {
    const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch);

  test('no alignment data: replaying a record with art: true leaves art off everywhere (controls, menu, scene, next record)', async () => {
    start({}, { art: null, sky: await loadRealSky() });
    const rec = app.records.found('Ori');
    const withArt = { ...rec, state: { ...rec.state, options: { lines: true, names: false, art: true as const } } };
    app.replay(withArt);
    expect(app.controls.options()).toStrictEqual({ lines: true, names: false, art: false });
    expect(fake.scene.setOptions).toHaveBeenLastCalledWith({ lines: true, names: false, art: false });
    expect(fake.scene.setOptions).not.toHaveBeenCalledWith(expect.objectContaining({ art: true }));
    openMenu();
    expect(inMenu('별자리 그림').getAttribute('aria-pressed')).toBe('false');
    const next = app.records.found('Ori');
    expect(next.state.options).toStrictEqual({ lines: true, names: false });
    expect('art' in next.state.options).toBe(false);
  });

  test('alignment data still loading: the app is up, the switch says it is loading and stays off; when it arrives the requested pictures turn on and the count shows (fix wave B 1)', () => {
    start({}, { art: 'loading' });
    expect(app.artExcludedCount).toBeNull();
    openMenu();
    click(inMenu('별자리 그림'));
    expect(q('.toast').textContent).toBe(ART_LOADING_TEXT);
    expect(app.controls.options().art).toBe(false);
    // 그동안에도 앱은 쓸 수 있다(다른 단추는 켜 달라는 뜻을 지우지 않는다)
    click(inMenu('별자리 이름'));
    expect(app.controls.options().names).toBe(false);
    app.menu.close();
    app.setArtData({ items: shippedArt(76), excludedCount: 9 });
    expect(app.artExcludedCount).toBe(9);
    expect(app.controls.options().art).toBe(true);
    expect(fake.scene.setOptions).toHaveBeenLastCalledWith({ lines: true, names: false, art: true });
    openMenu();
    expect(inMenu('별자리 그림').getAttribute('aria-pressed')).toBe('true');
    click(inMenu('자료 출처'));
    expect(q('.sources-screen').textContent).toContain('원본의 별자리 그림 85장 가운데 9장은 넣지 않았어. 까닭은 저장소의 검토표에 적혀 있어.');
  });

  test('alignment data that fails after loading: the switch still shows the toast and stays off; the sources screen has no count', () => {
    start({}, { art: 'loading' });
    app.setArtData(null);
    expect(app.artExcludedCount).toBeNull();
    openMenu();
    click(inMenu('별자리 그림'));
    expect(q('.toast').textContent).toBe(ART_LOAD_FAIL_TEXT);
    expect(app.controls.options().art).toBe(false);
    click(inMenu('자료 출처'));
    expect(q('.sources-screen').textContent).not.toContain('까닭은 저장소의 검토표');
  });
});

describe('createApp: the illustration option while its alignment data loads (fix wave B 1)', () => {
  const inMenu = (text: string) => byText(text, q('.menu-sheet'));
  const openMenu = () => click(byText('메뉴', q('.ctl-top-right')));
  const DATA = { items: shippedArt(76), excludedCount: 9 };
  let sky: SkyData;
  beforeEach(async () => {
    sky ??= await loadSkyData((async (input: RequestInfo | URL) => {
      const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch);
  });
  /** 그림을 켜고(또는 끄고) 기록한 하늘 비교(같은 방향, 한 시간 차이). */
  const skyRecord = (art: boolean): ComparisonRecord => {
    const base = app.records.found('Ori').state;
    const options = art ? { lines: true, names: false, art: true as const } : { lines: true, names: false };
    const a: SavedState = { ...base, targetId: null, zoom: 1, view: { ...base.view, mode: 'sky' }, options };
    const b: SavedState = { ...a, instantIso: new Date(new Date(a.instantIso).getTime() + 3600_000).toISOString() };
    const r = app.records.comparison('sky', { type: 'sky' }, 'sameDirection', a, b);
    if (!r) throw new Error('record refused');
    return r;
  };
  const foundWith = (art: boolean): FoundRecord => {
    const r = app.records.found('Ori');
    return { ...r, state: { ...r.state, options: art ? { lines: true, names: false, art: true } : { lines: true, names: false } } };
  };
  const captures = () => fake.scene.captureStill.mock.calls as unknown as [{ options: { art: boolean } }, HTMLCanvasElement][];
  const toastShows = (text: string, spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter((c) => String(c[0]).includes(text)).length;

  test('the loading text is new copy; the failure text is unchanged', () => {
    expect(ART_LOADING_TEXT).toBe('별자리 그림을 불러오는 중이야.');
    expect(ART_LOAD_FAIL_TEXT).toBe('별자리 그림을 불러오지 못했어.');
  });

  test('menu while loading: the loading toast, the button stays unpressed; when the data arrives art turns on and an open menu shows it pressed', () => {
    start({}, { art: 'loading', sky });
    openMenu();
    click(inMenu('별자리 그림'));
    expect(q('.toast').textContent).toBe(ART_LOADING_TEXT);
    expect(inMenu('별자리 그림').getAttribute('aria-pressed')).toBe('false');
    expect(app.controls.options().art).toBe(false);
    expect(fake.scene.setOptions).not.toHaveBeenCalledWith(expect.objectContaining({ art: true }));
    app.setArtData(DATA);
    expect(app.controls.options().art).toBe(true);
    expect(fake.scene.setOptions).toHaveBeenLastCalledWith(expect.objectContaining({ art: true }));
    expect(inMenu('별자리 그림').getAttribute('aria-pressed')).toBe('true'); // 열려 있던 메뉴도 맞춘다
  });

  test('loading → replay of a sky comparison with art: true → data arrives: art on, menu pressed, the comparison retaken once with art', () => {
    start({}, { art: 'loading', sky });
    app.replay(skyRecord(true));
    expect(app.skyCompare!.active()).toBe(true);
    expect(app.controls.options().art).toBe(false); // 아직 자료가 없다
    const n = captures().length;
    expect(captures().at(-1)![0].options.art).toBe(false);
    app.setArtData(DATA);
    expect(app.controls.options().art).toBe(true);
    expect(captures().length).toBe(n + 1); // 바로 한 번(두 쪽 모두 지금의 표시 설정)
    expect(captures().at(-1)![0].options.art).toBe(true);
    // 다시 보기가 남긴 뜻은 optionsChanged 로 두 쪽에 함께 간다(한 쪽만 바뀌는 일이 없다)
    expect(app.skyCompare!.snapshot()!.a.options).toStrictEqual({ lines: true, names: false, art: true });
    expect(app.skyCompare!.snapshot()!.b.options).toStrictEqual({ lines: true, names: false, art: true });
    openMenu();
    expect(inMenu('별자리 그림').getAttribute('aria-pressed')).toBe('true');
  });

  test('loading → replay of a found record with art: true → data arrives: art on', () => {
    start({}, { art: 'loading', sky });
    app.replay(foundWith(true));
    expect(app.controls.options().art).toBe(false);
    app.setArtData(DATA);
    expect(app.controls.options().art).toBe(true);
  });

  test('loading → replay with art: true → the user presses the switch (it shows unpressed, so it means "on") → data arrives: art on, pressed (re-review item 3)', () => {
    start({}, { art: 'loading', sky });
    app.replay(skyRecord(true));
    openMenu();
    expect(inMenu('별자리 그림').getAttribute('aria-pressed')).toBe('false');
    click(inMenu('별자리 그림'));
    expect(q('.toast').textContent).toBe(ART_LOADING_TEXT);
    expect(inMenu('별자리 그림').getAttribute('aria-pressed')).toBe('false');
    expect(app.controls.options().art).toBe(false);
    app.setArtData(DATA);
    expect(app.controls.options().art).toBe(true);
    expect(inMenu('별자리 그림').getAttribute('aria-pressed')).toBe('true');
    // 자료가 온 뒤에는 단추가 여느 때처럼 끈다
    click(inMenu('별자리 그림'));
    expect(app.controls.options().art).toBe(false);
  });

  test('two presses while loading: still requested, one loading toast per press (no more), art on when the data arrives', () => {
    start({}, { art: 'loading', sky });
    const show = vi.spyOn(app.toast, 'show');
    openMenu();
    click(inMenu('별자리 그림'));
    click(inMenu('별자리 그림'));
    expect(toastShows(ART_LOADING_TEXT, show)).toBe(2);
    expect(inMenu('별자리 그림').getAttribute('aria-pressed')).toBe('false');
    fake.frame(16, 10);
    expect(toastShows(ART_LOADING_TEXT, show)).toBe(2); // 프레임마다 띄우지 않는다
    app.setArtData(DATA);
    expect(app.controls.options().art).toBe(true);
    expect(inMenu('별자리 그림').getAttribute('aria-pressed')).toBe('true');
  });

  test('one rule for comparison starts: a mission start freezes the shown options (art off) and drops the pending request, like a menu start', () => {
    start({}, { art: 'loading', sky });
    app.store.setPlace(placeById('seoul')!);
    app.store.setInstant(new Date('2026-01-15T12:00:00Z'));
    openMenu();
    click(inMenu('별자리 그림')); // 켜 달라고 했다
    app.menu.close();
    openMenu();
    click(inMenu('미션'));
    const panel = q('.mission-panel');
    for (let i = 0; i < 6 && panel.querySelector('.mp-name')!.textContent !== '지구 반대편의 오리온자리'; i++) click(byText('다른 미션', panel));
    click(byText('시작', panel));
    click(byText('똑같이', panel));
    click(byText('하늘 비교 시작', q('.activity-mission')));
    expect(app.skyCompare!.active()).toBe(true);
    const n = captures().length;
    app.setArtData(DATA);
    expect(app.controls.options().art).toBe(false); // 두 쪽 모두 얼린 대로(그림 끔)
    expect(captures().length).toBe(n);
    expect(app.skyCompare!.snapshot()!.a.options).toStrictEqual(app.skyCompare!.snapshot()!.b.options);
  });

  test('changing lines or names while loading keeps the request', () => {
    start({}, { art: 'loading', sky });
    openMenu();
    click(inMenu('별자리 그림'));
    click(inMenu('별자리 선'));
    app.setArtData(DATA);
    expect(app.controls.options()).toStrictEqual({ lines: false, names: true, art: true });
  });

  test('loading → the data fails: art stays off and the failure toast shows once', () => {
    start({}, { art: 'loading', sky });
    const show = vi.spyOn(app.toast, 'show');
    app.replay(foundWith(true));
    app.setArtData(null);
    expect(app.controls.options().art).toBe(false);
    expect(toastShows(ART_LOAD_FAIL_TEXT, show)).toBe(1);
    expect(q('.toast').textContent).toContain(ART_LOAD_FAIL_TEXT);
    app.setArtData(null); // 다시 알려도 또 띄우지 않는다
    expect(toastShows(ART_LOAD_FAIL_TEXT, show)).toBe(1);
  });

  test('a later options application that says art off cancels the request: another replay', () => {
    start({}, { art: 'loading', sky });
    app.replay(foundWith(true));
    app.replay(foundWith(false));
    app.setArtData(DATA);
    expect(app.controls.options().art).toBe(false);
  });

  test('the end of the replay comparison cancels a request that came from it', () => {
    start({}, { art: 'loading', sky });
    app.replay(skyRecord(true));
    app.skyCompare!.stop();
    app.setArtData(DATA);
    expect(app.controls.options().art).toBe(false);
  });

  test('a new comparison that copies the current options (art off) cancels the request', () => {
    start({}, { art: 'loading', sky });
    openMenu();
    click(inMenu('별자리 그림'));
    click(inMenu('하늘 비교')); // 메뉴는 아직 열려 있다
    expect(app.skyCompare!.active()).toBe(true);
    app.setArtData(DATA);
    expect(app.controls.options().art).toBe(false);
  });

  test('a record saved while the request is pending stores no art key (saved = shown)', () => {
    start({}, { art: 'loading', sky });
    openMenu();
    click(inMenu('별자리 그림'));
    const r = app.records.found('Ori');
    expect(r.state.options).toStrictEqual({ lines: true, names: true });
    expect('art' in r.state.options).toBe(false);
  });

  test('the data has failed: replaying an art: true record keeps art off and shows the failure toast once', () => {
    start({}, { art: null, sky });
    const show = vi.spyOn(app.toast, 'show');
    app.replay(foundWith(true));
    expect(app.controls.options().art).toBe(false);
    expect(toastShows(ART_LOAD_FAIL_TEXT, show)).toBe(1);
    expect(q('.toast').textContent).toContain(ART_LOAD_FAIL_TEXT);
    app.replay(foundWith(false));
    expect(toastShows(ART_LOAD_FAIL_TEXT, show)).toBe(1); // art 없는 기록은 알리지 않는다
  });

  test('the data has failed: the menu switch shows the failure toast (not the loading one)', () => {
    start({}, { art: 'loading', sky });
    app.setArtData(null);
    openMenu();
    click(inMenu('별자리 그림'));
    expect(q('.toast').textContent).toBe(ART_LOAD_FAIL_TEXT);
  });
});

describe('createApp: the one-time dark-sky notice (8-18)', () => {
  const TEXT = '여기는 불빛이 없는 아주 어두운 곳의 하늘이야. 도시에서는 별이 이만큼 많이 보이지 않아.';
  const LOCATION_ONLY = "내 위치의 하늘도 볼 수 있어. 지도에서 '내 위치'를 눌러 봐.";
  const toastText = () => (q('.toast-box').hidden ? '' : q('.toast-box').textContent);
  const stored = () => JSON.parse(storage.data.get(SETTINGS_KEY) ?? 'null') as Record<string, unknown> | null;
  const toSky = () => click(byText('하늘 보기', q('.ctl-top-right')));
  const toggleMode = () => click(q('.explore-mode-btn'));
  let realSky: SkyData;

  beforeEach(async () => {
    realSky ??= await loadSkyData((async (input: RequestInfo | URL) => {
      const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch);
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 720, configurable: true });
  });
  afterEach(() => vi.useRealTimers());

  test('the start is a night sky with stars showing (the premise of the tests below)', () => {
    start({ [SETTINGS_KEY]: '' });
    const { place, instant } = app.store.get();
    expect(starVisibility(bodyState('sun', place, instant).horizontal.altDeg)).toBeGreaterThan(0);
  });

  test('the first time in the sky view at night it shows ONE toast, stores it, and never shows it again in this session', () => {
    start({ [SETTINGS_KEY]: '' });
    fake.frame();
    expect(toastText()).toBe(''); // 걷기 시점에서는 아니다
    toSky();
    fake.frame();
    expect(toastText()).toBe(TEXT);
    expect(stored()).toEqual({ v: 1, autoSkyView: true, darkSkyNoticeShown: true });
    app.toast.show('');
    toggleMode(); // 걷기로
    expect(app.explorer.state().mode).toBe('walk');
    toggleMode(); // 다시 하늘로
    expect(app.explorer.state().mode).toBe('sky');
    fake.frame(16, 5);
    expect(toastText()).toBe('');
  });

  test('it lasts DARK_SKY_TOAST_MS (two sentences)', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    start({ [SETTINGS_KEY]: '' });
    toSky();
    fake.frame();
    expect(DARK_SKY_TOAST_MS).toBeGreaterThanOrEqual(6000);
    vi.advanceTimersByTime(DARK_SKY_TOAST_MS - 1);
    expect(toastText()).toBe(TEXT);
    vi.advanceTimersByTime(1);
    expect(toastText()).toBe('');
  });

  test('once per device: a stored notice is not shown again', () => {
    start({ [SETTINGS_KEY]: '' });
    toSky();
    fake.frame();
    const kept = storage.data.get(SETTINGS_KEY)!;
    app.destroy();
    document.body.replaceChildren();
    document.body.append(canvas);
    start({ [SETTINGS_KEY]: kept });
    toSky();
    fake.frame(16, 5);
    expect(toastText()).toBe('');
  });

  test('a setting stored before the notice existed (autoSkyView only) still gets the notice, and keeps autoSkyView', () => {
    start({ [SETTINGS_KEY]: JSON.stringify({ autoSkyView: false }) });
    toSky();
    fake.frame();
    expect(toastText()).toBe(TEXT);
    expect(stored()).toEqual({ v: 1, autoSkyView: false, darkSkyNoticeShown: true });
  });

  /** 서울의 저녁에서 해 고도가 처음으로 −14°(별이 다 보이는 어둠, STAR_FULL_SUN_ALT_DEG) 이하가 되는 1초와 그 1초 앞. */
  function fullDarkBoundary(): { before: Date; at: Date } {
    const seoul = placeById('seoul')!;
    const alt = (ms: number) => bodyState('sun', seoul, new Date(ms)).horizontal.altDeg;
    let lo = Date.parse('2026-11-20T08:00:00Z'); // 서울 17시: 해가 아직 위
    let hi = Date.parse('2026-11-20T11:00:00Z'); // 서울 20시: −14° 아래
    while (hi - lo > 1000) {
      const mid = Math.round((lo + hi) / 2 / 1000) * 1000;
      if (alt(mid) > -14) lo = mid;
      else hi = mid;
    }
    return { before: new Date(lo), at: new Date(hi) };
  }

  test('not at dusk while stars only begin to show (Seoul, Sun −2.24°, star visibility 0.02)', () => {
    start({ [SETTINGS_KEY]: '' });
    const seoul = placeById('seoul')!;
    // 해 고도가 −2.24° 가까이인 때를 찾는다(리뷰의 재현)
    let t = Date.parse('2026-11-20T08:00:00Z');
    while (bodyState('sun', seoul, new Date(t)).horizontal.altDeg > -2.24) t += 10_000;
    const sunAlt = bodyState('sun', seoul, new Date(t)).horizontal.altDeg;
    expect(starVisibility(sunAlt)).toBeGreaterThan(0);
    expect(starVisibility(sunAlt)).toBeLessThan(0.05);
    app.store.setInstant(new Date(t));
    toSky();
    fake.frame(16, 5);
    expect(toastText()).toBe('');
    expect(stored()).toBeNull();
  });

  test('boundary: one second before the full star field (Sun just above −14°) nothing; at full darkness it is shown', () => {
    start({ [SETTINGS_KEY]: '' });
    const { before, at } = fullDarkBoundary();
    const seoul = placeById('seoul')!;
    expect(starVisibility(bodyState('sun', seoul, before).horizontal.altDeg)).toBeLessThan(1);
    expect(starVisibility(bodyState('sun', seoul, at).horizontal.altDeg)).toBe(1);
    app.store.setInstant(before);
    toSky();
    fake.frame(16, 5);
    expect(toastText()).toBe('');
    app.store.setInstant(at);
    fake.frame();
    expect(toastText()).toBe(TEXT);
  });

  test('not while a mission is in progress; it is shown after the mission is quit', () => {
    start({ [SETTINGS_KEY]: '' }, { sky: realSky });
    toSky();
    click(byText('메뉴', q('.ctl-top-right')));
    click(byText('미션', q('.menu-sheet')));
    click(byText('시작', q('.mission-panel')));
    click([...q('.mission-panel').querySelectorAll('button')][0]); // 첫 보기를 고른다: 미션이 진행 중이 된다
    expect(app.missionPanel!.isOpen()).toBe(false);
    expect(app.missionPanel!.inProgress()).toBe(true);
    app.toast.show('');
    fake.frame(16, 5);
    expect(toastText()).toBe('');
    expect(stored()).toBeNull();
    click(byText('메뉴', q('.ctl-top-right')));
    click(byText('미션', q('.menu-sheet')));
    click(byText('미션 그만두기', q('.mission-panel')));
    expect(app.missionPanel!.inProgress()).toBe(false);
    if (app.missionPanel!.isOpen()) app.missionPanel!.close();
    app.toast.show('');
    fake.frame();
    expect(toastText()).toBe(TEXT);
  });

  test.each([
    ['v: 2', '{"v":2,"autoSkyView":false,"darkSkyNoticeShown":true}'],
    ['v: 2.5', '{"v":2.5,"autoSkyView":false,"darkSkyNoticeShown":true}'],
  ])('a newer settings format (%s) is never overwritten by the notice\'s automatic write', (_n, newer) => {
    start({ [SETTINGS_KEY]: newer });
    toSky();
    fake.frame();
    expect(toastText()).toBe(TEXT); // 이번 세션에서 한 번(받아들인 동작)
    expect(storage.data.get(SETTINGS_KEY)).toBe(newer);
    expect(storage.setItem.mock.calls.filter((c) => c[0] === SETTINGS_KEY)).toHaveLength(0);
  });

  test('a string version ("2") is a broken value: the notice may replace it with v: 1', () => {
    start({ [SETTINGS_KEY]: '{"v":"2","autoSkyView":false}' });
    toSky();
    fake.frame();
    expect(toastText()).toBe(TEXT);
    expect(stored()).toEqual({ v: 1, autoSkyView: true, darkSkyNoticeShown: true });
  });

  test.each(['{"v":2,"kind":"binocular","binocularId":"cometron-7x50"}', '{"v":2.5,"kind":"eye"}'])(
    'newer stored equipment (%s) is not written automatically; only a pick in the bag replaces it with v: 1',
    (newer) => {
      start({ [EQUIPMENT_KEY]: newer });
      expect(app.store.get().equipment).toEqual({ kind: 'eye' });
      toSky();
      fake.frame(16, 5);
      app.store.setTarget('moon');
      expect(storage.data.get(EQUIPMENT_KEY)).toBe(newer);
      click(q('.ctl-equipment'));
      click([...q('.equipment-bag').querySelectorAll('.eb-item')].find((b) => b.querySelector('.eb-name')!.textContent === '쌍안경')!);
      expect(JSON.parse(storage.data.get(EQUIPMENT_KEY)!)).toMatchObject({ v: 1, kind: 'binocular' });
    },
  );

  test('not in daytime (no stars showing); it waits for the night', () => {
    start({ [SETTINGS_KEY]: '' });
    app.store.setInstant(new Date('2026-11-20T03:00:00Z')); // 서울 낮 12시
    toSky();
    fake.frame(16, 5);
    expect(toastText()).toBe('');
    expect(stored()).toBeNull();
    app.store.setInstant(NOW);
    fake.frame();
    expect(toastText()).toBe(TEXT);
  });

  test('not in the walking view at night', () => {
    start({ [SETTINGS_KEY]: '' });
    fake.frame(16, 10);
    expect(app.explorer.state().mode).toBe('walk');
    expect(toastText()).toBe('');
    expect(stored()).toBeNull();
  });

  test('not while a screen is open (map); after it closes it is shown', () => {
    start({ [SETTINGS_KEY]: '' });
    toSky();
    app.mapScreen.open();
    fake.frame(16, 5);
    expect(toastText()).toBe('');
    app.mapScreen.close();
    fake.frame();
    expect(toastText()).toBe(TEXT);
  });

  test('not while a sheet or dialog is open (menu)', () => {
    start({ [SETTINGS_KEY]: '' });
    toSky();
    click(byText('메뉴', q('.ctl-top-right')));
    fake.frame(16, 5);
    expect(toastText()).toBe('');
    app.menu.close();
    fake.frame();
    expect(toastText()).toBe(TEXT);
  });

  test('not over another toast: it waits until that one is gone, never replaces it or joins it', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    start({ [SETTINGS_KEY]: '' });
    toSky();
    app.toast.show('아직 준비 중이야.');
    fake.frame(16, 3);
    expect(toastText()).toBe('아직 준비 중이야.');
    vi.advanceTimersByTime(4000);
    fake.frame();
    expect(toastText()).toBe(TEXT);
  });

  test('not during the first guide; after it is skipped, only once the guide\'s own "내 위치" notice has had its turn', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    start({ [SETTINGS_KEY]: '', [GUIDE_KEY]: '' });
    expect(app.firstGuide).not.toBeNull();
    toSky();
    fake.frame(16, 5);
    expect(toastText()).toBe('');
    click(byText('건너뛰기', q('.activity-guide')));
    expect(toastText()).toBe(LOCATION_ONLY);
    fake.frame(16, 5);
    expect(toastText()).toBe(LOCATION_ONLY); // 붙이지도 바꾸지도 않는다
    expect(stored()).toBeNull();
    vi.advanceTimersByTime(6000);
    fake.frame();
    expect(toastText()).toBe(TEXT);
  });

  test('not during a sky comparison; it is shown after the comparison ends', () => {
    start({ [SETTINGS_KEY]: '' }, { sky: realSky });
    toSky();
    app.skyCompare!.start('sameDirection', { type: 'sky' });
    fake.frame(16, 5);
    expect(toastText()).toBe('');
    app.skyCompare!.stop();
    app.toast.show(''); // 비교가 남긴 알림이 있으면 지운다
    fake.frame();
    expect(toastText()).toBe(TEXT);
  });

  test('not during a replay: the replay\'s own sentence stays alone', () => {
    start({ [SETTINGS_KEY]: '' }, { sky: realSky });
    const rec = app.records.found('Ori');
    app.replay(rec);
    expect(app.explorer.state().mode).toBe('sky');
    expect(toastText()).toBe('오리온자리를 찾았던 하늘이야.');
    fake.frame(16, 5);
    expect(toastText()).toBe('오리온자리를 찾았던 하늘이야.');
    expect(stored()).toBeNull();
  });

  test('a storage that cannot write never blocks it: shown once in this session, nothing thrown', () => {
    const mem = memoryStorage({ [SETTINGS_KEY]: '' });
    const bad = { getItem: mem.getItem, setItem: () => { throw new Error('denied'); } };
    start({}, { storage: bad });
    toSky();
    expect(() => fake.frame()).not.toThrow();
    expect(toastText()).toBe(TEXT);
    app.toast.show('');
    fake.frame(16, 5);
    expect(toastText()).toBe('');
  });

  test('settings stored by a newer app version (v > 1) are not overwritten by the notice; a user change does write v: 1', () => {
    const newer = '{"v":2,"autoSkyView":false,"darkSkyNoticeShown":true}';
    start({ [SETTINGS_KEY]: newer });
    toSky();
    fake.frame();
    expect(toastText()).toBe(TEXT); // 읽지 못한 값은 없는 것으로 본다(이번 세션에서 한 번)
    expect(storage.data.get(SETTINGS_KEY)).toBe(newer);
    click(byText('메뉴', q('.ctl-top-right')));
    click(byText('올려다보면 하늘 보기', q('.menu-sheet')));
    expect(stored()).toEqual({ v: 1, autoSkyView: false, darkSkyNoticeShown: true });
  });

  test('it never opens anything by itself', () => {
    start({ [SETTINGS_KEY]: '' });
    toSky();
    fake.frame();
    expect(toastText()).toBe(TEXT);
    expect(app.overlays.isOpen()).toBe(false);
  });

  // 알림이 떠 있는 동안 아이가 무언가를 열면 알림이 바로 걷힌다(대상 시트의 문장과 단추를 가리지 않게).
  function tapStar() {
    const { place, instant } = app.store.get();
    const want = targetHorizontal(targetById('orion-nebula')!, place, instant);
    fake.scene.projectHorizontal.mockImplementation((h) => (Math.abs(h.azDeg - want.azDeg) < 1e-6 && Math.abs(h.altDeg - want.altDeg) < 1e-6 ? { x: 300, y: 200 } : null));
    for (const type of ['pointerdown', 'pointerup']) {
      const e = new MouseEvent(type, { bubbles: true, clientX: 300, clientY: 200 });
      Object.defineProperty(e, 'pointerId', { value: 21 });
      Object.defineProperty(e, 'pointerType', { value: 'mouse' });
      canvas.dispatchEvent(e);
    }
  }
  const showNotice = () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    start({ [SETTINGS_KEY]: '' });
    toSky();
    fake.frame();
    expect(toastText()).toBe(TEXT);
  };

  test('it is hidden at once when the target sheet opens over it (a tap on a target)', () => {
    showNotice();
    vi.advanceTimersByTime(1000);
    tapStar();
    expect(app.overlays.isOpen('target-sheet')).toBe(true);
    expect(toastText()).toBe('');
  });

  test('it is hidden at once when the menu opens over it', () => {
    showNotice();
    click(byText('메뉴', q('.ctl-top-right')));
    expect(app.menu.isOpen()).toBe(true);
    expect(toastText()).toBe('');
  });

  // 화면·시트가 열리지 않고 하늘이 덮이는 때는 그리는 훅이 걷는다(ov 구독은 불리지 않는다).
  test('it is hidden on the next frame when the child goes back to walking (the mode button)', () => {
    showNotice();
    toggleMode();
    expect(app.explorer.state().mode).toBe('walk');
    expect(app.overlays.isOpen()).toBe(false);
    fake.frame();
    expect(toastText()).toBe('');
  });

  test('it is hidden on the next frame when a sky comparison starts without any layer opening', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    start({ [SETTINGS_KEY]: '' }, { sky: realSky });
    toSky();
    fake.frame();
    expect(toastText()).toBe(TEXT);
    app.skyCompare!.start('sameDirection', { type: 'sky' });
    expect(app.overlays.isOpen()).toBe(false);
    expect(toastText()).toBe(TEXT); // 아직 그리는 훅이 돌지 않았다
    fake.frame();
    expect(toastText()).toBe('');
  });

  test('another toast that replaced the notice is left alone when a layer opens', () => {
    showNotice();
    app.toast.show('도감에 기록했어!');
    click(byText('메뉴', q('.ctl-top-right')));
    fake.frame();
    expect(toastText()).toBe('도감에 기록했어!');
  });

  test('another toast appended to the notice is left alone when a layer opens', () => {
    showNotice();
    app.toast.append('도감에 기록했어!');
    expect(toastText()).toBe(`${TEXT} 도감에 기록했어!`);
    click(byText('메뉴', q('.ctl-top-right')));
    fake.frame();
    expect(toastText()).toBe(`${TEXT} 도감에 기록했어!`);
  });

  test('after an early hide it does not come back: same session, or after a reload with the saved settings', () => {
    showNotice();
    click(byText('메뉴', q('.ctl-top-right')));
    expect(toastText()).toBe('');
    app.menu.close();
    fake.frame(16, 5);
    expect(toastText()).toBe('');
    expect(stored()).toEqual({ v: 1, autoSkyView: true, darkSkyNoticeShown: true });
    const kept = storage.data.get(SETTINGS_KEY)!;
    app.destroy();
    document.body.replaceChildren();
    document.body.append(canvas);
    start({ [SETTINGS_KEY]: kept });
    toSky();
    fake.frame(16, 5);
    expect(toastText()).toBe('');
  });
});

describe('createApp: the date picker and the sheets over it (final review, A3)', () => {
  const menuBtn = () => byText('메뉴', q('.ctl-top-right'));
  const dateOpen = () => q('.ctl-date').getAttribute('aria-expanded') === 'true';
  const pickerShown = () => !q('.ctl-top-left .ctl-popover').hidden;

  // 좁은 화면(360)에서 열린 날짜 고르기(x 8–162, z 11)와 메뉴(x 72–352, z 12)는 겹친다: 둘은 한 번에 하나다.
  test('date picker → 메뉴: the menu closes the picker, so one Escape closes the menu and focus returns to 메뉴', () => {
    start();
    click(q('.ctl-date'));
    expect(dateOpen()).toBe(true);
    click(menuBtn());
    expect(app.menu.isOpen()).toBe(true);
    expect(dateOpen()).toBe(false);
    expect(pickerShown()).toBe(false);
    expect(document.activeElement).toBe(q('.ms-title'));
    escape();
    expect(app.menu.isOpen()).toBe(false);
    expect(dateOpen()).toBe(false);
    expect(document.activeElement).toBe(menuBtn());
  });

  test('메뉴 → date picker: the picker closes the menu, so one Escape closes the picker and focus returns to the date button', () => {
    start();
    click(menuBtn());
    expect(app.menu.isOpen()).toBe(true);
    click(q('.ctl-date'));
    expect(dateOpen()).toBe(true);
    expect(app.menu.isOpen()).toBe(false);
    expect(document.activeElement).toBe(q('.ctl-date'));
    escape();
    expect(dateOpen()).toBe(false);
    expect(app.menu.isOpen()).toBe(false);
    expect(document.activeElement).toBe(q('.ctl-date'));
  });

  describe('the one-time dark-sky notice', () => {
    const TEXT = '여기는 불빛이 없는 아주 어두운 곳의 하늘이야. 도시에서는 별이 이만큼 많이 보이지 않아.';
    const toastText = () => (q('.toast-box').hidden ? '' : q('.toast-box').textContent);
    const toSky = () => click(byText('하늘 보기', q('.ctl-top-right')));
    afterEach(() => vi.useRealTimers());

    test('waits while the date picker is open and is shown once it closes', () => {
      start({ [SETTINGS_KEY]: '' });
      click(q('.ctl-date'));
      toSky();
      fake.frame(16, 5);
      expect(toastText()).toBe('');
      expect(storage.data.has(SETTINGS_KEY)).toBe(false);
      escape();
      expect(dateOpen()).toBe(false);
      fake.frame();
      expect(toastText()).toBe(TEXT);
    });

    test('is hidden at once when the date picker opens over it', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      start({ [SETTINGS_KEY]: '' });
      toSky();
      fake.frame();
      expect(toastText()).toBe(TEXT);
      vi.advanceTimersByTime(1000);
      click(q('.ctl-date'));
      fake.frame();
      expect(toastText()).toBe('');
    });
  });
});

describe('createApp: the menu and the equipment bag are one at a time (final review, A4)', () => {
  const menuBtn = () => byText('메뉴', q('.ctl-top-right'));
  const eq = () => q('.ctl-equipment');
  const bagOpen = () => app.overlays.isOpen('equipment-bag');

  test('메뉴 → equipment button: the bag opens, the menu closes, focus is in the bag; Escape closes the bag and focus returns to its button', () => {
    start();
    click(menuBtn());
    expect(app.menu.isOpen()).toBe(true);
    click(eq());
    expect(bagOpen()).toBe(true);
    expect(app.menu.isOpen()).toBe(false);
    expect(q('.menu-sheet').hidden).toBe(true);
    expect(menuBtn().getAttribute('aria-expanded')).toBe('false');
    expect(eq().getAttribute('aria-expanded')).toBe('true');
    expect(q('.equipment-bag').contains(document.activeElement)).toBe(true);
    escape();
    expect(bagOpen()).toBe(false);
    expect(app.overlays.isOpen()).toBe(false);
    expect(document.activeElement).toBe(eq());
  });

  test('equipment button → 메뉴: the menu opens, the bag closes, focus is in the menu; Escape closes the menu and focus returns to 메뉴', () => {
    start();
    click(eq());
    expect(bagOpen()).toBe(true);
    click(menuBtn());
    expect(app.menu.isOpen()).toBe(true);
    expect(bagOpen()).toBe(false);
    expect(q('.equipment-bag').hidden).toBe(true);
    expect(eq().getAttribute('aria-expanded')).toBe('false');
    expect(menuBtn().getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(q('.ms-title'));
    escape();
    expect(app.menu.isOpen()).toBe(false);
    expect(app.overlays.isOpen()).toBe(false);
    expect(document.activeElement).toBe(menuBtn());
  });
});

describe('createApp: the date picker and the bag in pick mode (final review, A4 neighbours)', () => {
  // 낮은 화면(높이 ≤ 480)의 고르기 가방은 위 왼쪽 판을 덮는다(equipment-bag.css, z 12): 열린 날짜 고르기는 그 아래에 숨는다.
  test('observe screen → date picker → 장비 비교: the pick closes the picker, one Escape closes the bag, the next the screen', () => {
    start({ [EQUIPMENT_KEY]: JSON.stringify({ kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' }) });
    app.store.setTarget('saturn');
    app.observeScreen.open();
    click(q('.ctl-date'));
    expect(q('.ctl-date').getAttribute('aria-expanded')).toBe('true');
    click(byText('장비 비교', q('.observe-screen')));
    expect(app.overlays.isOpen('equipment-bag')).toBe(true);
    expect(q('.ctl-date').getAttribute('aria-expanded')).toBe('false');
    expect(q('.ctl-top-left .ctl-popover').hidden).toBe(true);
    expect(q('.equipment-bag').contains(document.activeElement)).toBe(true);
    escape();
    expect(app.overlays.isOpen('equipment-bag')).toBe(false);
    expect(app.overlays.isOpen('observe-screen')).toBe(true);
    expect(document.activeElement).toBe(byText('장비 비교', q('.observe-screen')));
    escape();
    expect(app.overlays.isOpen('observe-screen')).toBe(false);
  });
});

/** 초점이 보이는 곳에 있다: <body> 가 아니고, 숨은([hidden]) 것이나 막힌([inert]) 것 안이 아니다(jsdom 은 배치를 모르므로 이것만 본다). */
function focusVisible(): boolean {
  const a = document.activeElement;
  return a instanceof HTMLElement && a !== document.body && a.closest('[hidden]') === null && a.closest('[inert]') === null;
}

describe('createApp: a sky tap with the equipment bag open (final review, E1)', () => {
  // 360×640 에서 가방(z 12, x 8–328, y 139–465) 옆이나 아래의 하늘을 누르면 시트(z 7)가 가방 밑에 열려 첫 Escape 를 받았다.
  const SKY: SkyData = {
    stars: [],
    byHip: new Map(),
    names: new Map(),
    constellations: [{ iau: 'Aaa', nameKo: '가나자리', lines: [] }],
  };
  const eq = () => q('.ctl-equipment');
  const bagOpen = () => app.overlays.isOpen('equipment-bag');
  function tapAt(x: number, y: number) {
    for (const type of ['pointerdown', 'pointerup']) {
      const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
      Object.defineProperty(e, 'pointerId', { value: 31 });
      Object.defineProperty(e, 'pointerType', { value: 'mouse' });
      canvas.dispatchEvent(e);
    }
  }
  /** 가짜 장면이 그 대상의 지금 방향에 (334, 300) 을 주게 하고 그 자리를 누른다. */
  function tapTarget(id: string) {
    const { place, instant } = app.store.get();
    const want = targetHorizontal(targetById(id)!, place, instant);
    expect(want.altDeg).toBeGreaterThan(0);
    fake.scene.projectHorizontal.mockImplementation((h) =>
      Math.abs(h.azDeg - want.azDeg) < 1e-6 && Math.abs(h.altDeg - want.altDeg) < 1e-6 ? { x: 334, y: 300 } : null,
    );
    tapAt(334, 300);
  }
  /** 대상이 없는 자리를 눌러 pickSky 가 별자리를 돌려주게 한다. */
  function tapConstellation() {
    fake.scene.projectHorizontal.mockImplementation(() => null);
    vi.mocked(pickSkyModule.pickSky).mockReturnValueOnce([{ type: 'constellation', iau: 'Aaa' }]);
    tapAt(334, 300);
  }
  beforeEach(() => start({}, { sky: SKY }));

  test('bag → tap a target: the bag closes first, the target sheet is the only sheet and has the focus; Escape closes it and focus is on the canvas', () => {
    click(eq());
    expect(bagOpen()).toBe(true);
    tapTarget('saturn');
    expect(app.overlays.isOpen('target-sheet')).toBe(true);
    expect(bagOpen()).toBe(false);
    expect(q('.equipment-bag').hidden).toBe(true);
    expect(eq().getAttribute('aria-expanded')).toBe('false');
    expect(q('.target-sheet').contains(document.activeElement)).toBe(true);
    escape();
    expect(app.overlays.isOpen()).toBe(false);
    expect(document.activeElement).toBe(canvas);
    expect(focusVisible()).toBe(true);
  });

  test('bag → tap a constellation: the bag closes first, the info sheet is the only sheet and has the focus; Escape closes it and focus is on the canvas', () => {
    click(eq());
    expect(bagOpen()).toBe(true);
    tapConstellation();
    expect(app.overlays.isOpen('info-sheet')).toBe(true);
    expect(bagOpen()).toBe(false);
    expect(q('.equipment-bag').hidden).toBe(true);
    expect(eq().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(q('.info-sheet .is-name'));
    escape();
    expect(app.overlays.isOpen()).toBe(false);
    expect(document.activeElement).toBe(canvas);
    expect(focusVisible()).toBe(true);
  });

  test('target sheet → equipment button (intended): the bag opens over the sheet and takes Escape first, focus returns to the equipment button; the next Escape closes the sheet', () => {
    tapTarget('saturn');
    expect(app.overlays.isOpen('target-sheet')).toBe(true);
    click(eq());
    expect(bagOpen()).toBe(true);
    expect(app.overlays.isOpen('target-sheet')).toBe(true); // 대상 시트는 장비를 따라간다(target-sheet.ts)
    expect(q('.equipment-bag').contains(document.activeElement)).toBe(true);
    escape();
    expect(bagOpen()).toBe(false);
    expect(app.overlays.isOpen('target-sheet')).toBe(true);
    expect(document.activeElement).toBe(eq());
    expect(focusVisible()).toBe(true);
    escape();
    expect(app.overlays.isOpen()).toBe(false);
    expect(document.activeElement).toBe(canvas);
  });

  test('target sheet → bag → tap another target: the bag closes and the sheet (now on top) shows the new target with the focus', () => {
    tapTarget('saturn');
    click(eq());
    expect(bagOpen()).toBe(true);
    tapTarget('orion-nebula');
    expect(bagOpen()).toBe(false);
    expect(q('.target-sheet .ts-name').textContent).not.toBe('토성');
    expect(q('.target-sheet').contains(document.activeElement)).toBe(true);
    escape();
    expect(app.overlays.isOpen()).toBe(false);
    expect(document.activeElement).toBe(canvas);
  });

  test('a tap on empty sky with the bag open leaves the bag open (the bag is not closed by tapping outside)', () => {
    click(eq());
    fake.scene.projectHorizontal.mockImplementation(() => null);
    vi.mocked(pickSkyModule.pickSky).mockReturnValueOnce([]);
    tapAt(334, 300);
    expect(bagOpen()).toBe(true);
    expect(app.overlays.isOpen('target-sheet') || app.overlays.isOpen('info-sheet')).toBe(false);
  });

  test('the bag in pick mode lives over the observe screen, where sky taps open nothing: the pick stays and no sheet opens', () => {
    app.store.setTarget('saturn');
    app.observeScreen.open();
    click(byText('장비 비교', q('.observe-screen')));
    expect(q('.equipment-bag').classList.contains('is-pick')).toBe(true);
    tapTarget('saturn');
    expect(bagOpen()).toBe(true);
    expect(q('.equipment-bag').classList.contains('is-pick')).toBe(true);
    expect(app.overlays.isOpen('target-sheet')).toBe(false);
  });
});

describe('createApp: the date picker and the equipment bag are one at a time, both orders and both bag modes (final review, E2)', () => {
  const eq = () => q('.ctl-equipment');
  const date = () => q('.ctl-date');
  const bagOpen = () => app.overlays.isOpen('equipment-bag');
  const pickerOpen = () => date().getAttribute('aria-expanded') === 'true';
  const pickerShown = () => !q('.ctl-top-left .ctl-popover').hidden;
  const SCOPE = { [EQUIPMENT_KEY]: JSON.stringify({ kind: 'scope', scopeId: 'astromaster-70az', eyepieceId: 'astromaster-20mm' }) };
  const openPick = () => {
    app.store.setTarget('saturn');
    app.observeScreen.open();
    click(byText('장비 비교', q('.observe-screen')));
    expect(q('.equipment-bag').classList.contains('is-pick')).toBe(true);
  };

  test('bag → date picker: the picker closes the bag; one Escape closes the picker and focus is on the date button', () => {
    start();
    click(eq());
    expect(bagOpen()).toBe(true);
    click(date());
    expect(pickerOpen()).toBe(true);
    expect(pickerShown()).toBe(true);
    expect(bagOpen()).toBe(false);
    expect(q('.equipment-bag').hidden).toBe(true);
    expect(eq().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(date());
    escape();
    expect(pickerOpen()).toBe(false);
    expect(app.overlays.isOpen()).toBe(false);
    expect(document.activeElement).toBe(date());
    expect(focusVisible()).toBe(true);
  });

  test('date picker → bag: the equipment button closes the picker; one Escape closes the bag and focus is on the equipment button', () => {
    start();
    click(date());
    expect(pickerOpen()).toBe(true);
    click(eq());
    expect(bagOpen()).toBe(true);
    expect(pickerOpen()).toBe(false);
    expect(pickerShown()).toBe(false);
    expect(eq().getAttribute('aria-expanded')).toBe('true');
    expect(q('.equipment-bag').contains(document.activeElement)).toBe(true);
    escape();
    expect(bagOpen()).toBe(false);
    expect(pickerOpen()).toBe(false);
    expect(document.activeElement).toBe(eq());
    expect(focusVisible()).toBe(true);
  });

  test('bag in pick mode → date picker: the picker ends the pick as "닫기" does; one Escape closes the picker (focus on the date button), the next the observe screen', () => {
    start(SCOPE);
    openPick();
    expect(bagOpen()).toBe(true);
    click(date()); // 낮은 화면에서는 고르기 가방이 날짜 단추를 덮는다: 키보드로 가거나, 덮이지 않았을 때 누른 뒤 화면 크기가 바뀐 경우
    expect(pickerOpen()).toBe(true);
    expect(bagOpen()).toBe(false);
    expect(q('.equipment-bag').hidden).toBe(true);
    expect(q('.equipment-bag').classList.contains('is-pick')).toBe(false); // 고르기는 끝났다(취소)
    expect(app.compareScreen.isOpen()).toBe(false);
    expect(app.overlays.isOpen('observe-screen')).toBe(true);
    expect(document.activeElement).toBe(date());
    escape();
    expect(pickerOpen()).toBe(false);
    expect(app.overlays.isOpen('observe-screen')).toBe(true);
    expect(document.activeElement).toBe(date());
    expect(focusVisible()).toBe(true);
    escape();
    expect(app.overlays.isOpen('observe-screen')).toBe(false);
  });

  test('date picker → bag in pick mode: the pick closes the picker; one Escape closes the bag (focus on 장비 비교), the next the observe screen', () => {
    start(SCOPE);
    app.store.setTarget('saturn');
    app.observeScreen.open();
    click(date());
    expect(pickerOpen()).toBe(true);
    click(byText('장비 비교', q('.observe-screen')));
    expect(bagOpen()).toBe(true);
    expect(pickerOpen()).toBe(false);
    expect(pickerShown()).toBe(false);
    expect(q('.equipment-bag').contains(document.activeElement)).toBe(true);
    escape();
    expect(bagOpen()).toBe(false);
    expect(document.activeElement).toBe(byText('장비 비교', q('.observe-screen')));
    expect(focusVisible()).toBe(true);
    escape();
    expect(app.overlays.isOpen('observe-screen')).toBe(false);
  });

  test('after the picker ended a pick, the same "장비 비교" opens a fresh pick that still works', () => {
    start(SCOPE);
    openPick();
    click(date());
    click(byText('장비 비교', q('.observe-screen')));
    expect(q('.equipment-bag').classList.contains('is-pick')).toBe(true);
    expect(pickerOpen()).toBe(false);
    click([...q('.equipment-bag').querySelectorAll<HTMLElement>('.eb-item')].find((b) => b.querySelector('.eb-name')!.textContent === '맨눈')!);
    click(q('.equipment-bag .eb-confirm'));
    expect(app.compareScreen.isOpen()).toBe(true);
  });
});

describe('createApp: the mission panel, the equipment bag and the date picker (final review, E2 pair re-check)', () => {
  // 미션 패널(z 11)은 받침 바로 위에서 280px 이상 자란다: 360×640 에서 가방(z 12, y 139–465) 밑에 그려지는데 늦게 열리면 첫 Escape 를 받았다.
  // 막대의 "미션 열기"는 메뉴(가방을 닫는다)를 거치지 않고 패널을 연다.
  let realSky: SkyData;
  const eq = () => q('.ctl-equipment');
  const date = () => q('.ctl-date');
  const bagOpen = () => app.overlays.isOpen('equipment-bag');
  const pickerOpen = () => date().getAttribute('aria-expanded') === 'true';
  const missionOpen = () => !q('.mission-panel').hidden;
  const panelBtn = (text: string) => byText(text, q('.mission-panel'));
  /** 메뉴의 "미션"으로 미션을 시작하고(예측까지) 패널을 닫는다: 그러면 활동 막대에 "미션 열기"가 보인다. */
  function startMissionToBar() {
    click(byText('메뉴', q('.ctl-top-right')));
    click(byText('미션', q('.menu-sheet')));
    click(panelBtn('시작'));
    click(panelBtn('옆으로 누워서'));
    expect(missionOpen()).toBe(false);
    expect(q('.activity-bar').hidden).toBe(false);
    expect(q('.activity-mission').hidden).toBe(false);
  }
  const barOpenBtn = () => q('.activity-mission .mb-open');
  beforeEach(async () => {
    realSky ??= await loadSkyData((async (input: RequestInfo | URL) => {
      const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch);
    start({}, { sky: realSky });
    app.store.setPlace(placeById('seoul')!);
    app.store.setInstant(new Date('2026-01-15T12:00:00Z'));
  });

  test('bag → the mission bar\'s "미션 열기": the panel closes the bag; one Escape closes the panel and focus is on a visible element', () => {
    startMissionToBar();
    click(eq());
    expect(bagOpen()).toBe(true);
    expect(barOpenBtn().textContent).toBe('미션 열기');
    click(barOpenBtn());
    expect(missionOpen()).toBe(true);
    expect(bagOpen()).toBe(false);
    expect(eq().getAttribute('aria-expanded')).toBe('false');
    expect(q('.mission-panel').contains(document.activeElement)).toBe(true);
    escape();
    expect(missionOpen()).toBe(false);
    expect(app.overlays.isOpen()).toBe(false);
    expect(focusVisible()).toBe(true);
  });

  test('mission panel → bag (unchanged): the bag opens on top and takes the first Escape, focus returns to the equipment button', () => {
    startMissionToBar();
    click(barOpenBtn());
    click(eq());
    expect(bagOpen()).toBe(true);
    expect(q('.equipment-bag').contains(document.activeElement)).toBe(true);
    escape();
    expect(bagOpen()).toBe(false);
    expect(document.activeElement).toBe(eq());
    expect(focusVisible()).toBe(true);
  });

  // 날짜 고르기와 미션 패널은 겹치지 않는다(브라우저 측정, 2026-11-22: 360×640 고르기 x 15–197, y 130–224 / 패널 x 8–352, y 330–467;
  // 640×360 고르기 x 15–336, y 65–109 / 패널 x 60–580, y 151–288). 둘 다 열려 있어도 된다: 미션이 날짜를 바꾸라고 할 때 패널이 남는다.
  test('date picker → mission panel (they do not overlap at 360×640 and 640×360, browser measurement 2026-11-22): both stay open; Escape closes the picker first and focus returns to the date button, the panel stays', () => {
    startMissionToBar();
    click(date());
    click(barOpenBtn());
    expect(missionOpen()).toBe(true);
    expect(pickerOpen()).toBe(true);
    escape();
    expect(pickerOpen()).toBe(false);
    expect(missionOpen()).toBe(true);
    expect(document.activeElement).toBe(date());
    escape();
    expect(missionOpen()).toBe(false);
  });

  test('mission panel → date picker (they do not overlap at 360×640 and 640×360, browser measurement 2026-11-22): both stay open; Escape closes the picker first and focus returns to the date button, the panel stays', () => {
    startMissionToBar();
    click(barOpenBtn());
    click(date());
    expect(pickerOpen()).toBe(true);
    expect(missionOpen()).toBe(true);
    expect(document.activeElement).toBe(date());
    escape();
    expect(pickerOpen()).toBe(false);
    expect(missionOpen()).toBe(true);
    expect(document.activeElement).toBe(date());
    escape();
    expect(missionOpen()).toBe(false);
  });
});


describe('createApp: real photos', () => {
  beforeEach(() => start());
  function tapTarget(id: string) {
    const { place, instant } = app.store.get();
    const want = targetHorizontal(targetById(id)!, place, instant);
    fake.scene.projectHorizontal.mockImplementation((h) =>
      Math.abs(h.azDeg - want.azDeg) < 1e-6 && Math.abs(h.altDeg - want.altDeg) < 1e-6 ? { x: 300, y: 200 } : null,
    );
    for (const type of ['pointerdown', 'pointerup']) {
      const ev = new MouseEvent(type, { bubbles: true, clientX: 300, clientY: 200 });
      Object.defineProperty(ev, 'pointerId', { value: 11 });
      Object.defineProperty(ev, 'pointerType', { value: 'mouse' });
      canvas.dispatchEvent(ev);
    }
  }
  const viewerShown = () => !q('.photo-viewer').hidden;
  const escape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

  test('no photo is requested on start: there is no <img> in the app until the button is pressed', () => {
    expect(document.querySelector('img')).toBeNull();
    expect(viewerShown()).toBe(false);
  });

  test('target sheet → 실제 사진 보기: the photo opens as a modal, the sheet closes; Escape brings the sheet back with the focus on the button', () => {
    tapTarget('pleiades');
    expect(q('.target-sheet').hidden).toBe(false);
    click(byText('실제 사진 보기', q('.target-sheet')));
    expect(viewerShown()).toBe(true);
    expect(app.overlays.anyModalOpen()).toBe(true);
    expect(q('.target-sheet').hidden).toBe(true);
    expect(q<HTMLImageElement>('.photo-viewer img').getAttribute('src')).toMatch(/data\/photos\/pleiades\.webp$/);
    expect(q('.photo-viewer h2').textContent).toBe('플레이아데스');
    // 뒤의 판은 막혀 있다
    expect(q('.ctl-dock').hasAttribute('inert')).toBe(true);
    expect(q('.ctl-top-left').hasAttribute('inert')).toBe(true);
    escape();
    expect(viewerShown()).toBe(false);
    expect(document.querySelector('.photo-viewer img')).toBeNull();
    expect(q('.target-sheet').hidden).toBe(false);
    expect(q('.target-sheet .ts-name').textContent).toBe('플레이아데스');
    expect(document.activeElement).toBe(q('.target-sheet .ts-photo'));
    expect(q('.ctl-dock').hasAttribute('inert')).toBe(false);
  });

  test('a target without a photo has no visible button on the sheet', () => {
    tapTarget('saturn');
    expect(document.querySelector('.target-sheet .ts-photo:not([hidden])')).toBeNull();
  });

  test('observe screen → 실제 사진 보기: the screen stays open under the modal, 3D stays stopped; 닫기 gives the focus back to the button', () => {
    tapTarget('pleiades');
    click(byText('관측', q('.target-sheet')));
    expect(app.observeScreen.isOpen()).toBe(true);
    const renderingCalls = fake.scene.setRendering.mock.calls.length;
    click(byText('실제 사진 보기', q('.observe-screen')));
    expect(viewerShown()).toBe(true);
    expect(app.observeScreen.isOpen()).toBe(true);
    expect(fake.scene.setRendering.mock.calls.length).toBe(renderingCalls);
    click(byText('닫기', q('.photo-viewer')));
    expect(viewerShown()).toBe(false);
    expect(app.observeScreen.isOpen()).toBe(true);
    expect(document.activeElement).toBe(q('.observe-screen .os-photo-btn'));
    expect(fake.scene.setRendering.mock.calls.length).toBe(renderingCalls);
  });

  test('with the date picker open under it, one Escape closes the photo (the picker is inert under the modal)', () => {
    tapTarget('pleiades');
    click(byText('관측', q('.target-sheet')));
    click(q('.ctl-date'));
    expect(app.controls.datePickerOpen()).toBe(true);
    click(byText('실제 사진 보기', q('.observe-screen')));
    expect(viewerShown()).toBe(true);
    escape();
    expect(viewerShown()).toBe(false);
    expect(app.observeScreen.isOpen()).toBe(true);
  });

  test('while the photo is open the menu does not open (like the location dialog)', () => {
    tapTarget('pleiades');
    click(byText('실제 사진 보기', q('.target-sheet')));
    app.menu.open();
    expect(app.menu.isOpen()).toBe(false);
  });
});
