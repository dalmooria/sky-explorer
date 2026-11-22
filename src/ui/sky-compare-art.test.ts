// @vitest-environment jsdom
// 작업 7: 진짜 SkyScene(가짜 렌더러)과 진짜 하늘 비교를 이어, 정지 화면의 그림이 다 받아지면 다시 찍고 거기서 멈추는지 본다.
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import shippedArt from '../../public/data/constellation-art.v1.json';
import shippedConstellations from '../../public/data/constellations.v1.json';
import shippedStars from '../../public/data/stars.v1.json';
import { loadSkyData, type SkyData } from '../data/load';
import { placeById } from '../data/places';
import { captureState, createRecordFactory } from '../journal/capture';
import type { JournalRecord, SavedState, Subject } from '../journal/record';
import { parseArtData, type ArtData } from '../sky/art-data';
import { mipBytes, type RgbaImage } from '../sky/art-textures';
import type { View } from '../sky/orientation';
import type { SkyOptions } from '../sky/sky-options';
import { SkyScene } from '../sky/sky-scene';
import { createConditionStore, type ConditionStore } from '../state/conditions';
import type { ViewMode } from '../world/camera-rig';
import { createSkyCompare, type SkyCompare } from './sky-compare';

const ART = parseArtData(shippedArt) as ArtData;
const sky: SkyData = await loadSkyData((async (input: RequestInfo | URL) => {
  const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
  return new Response(JSON.stringify(body), { status: 200 });
}) as typeof fetch);
const SEOUL = placeById('seoul')!;
const SYDNEY = placeById('sydney')!;
const T0 = new Date('2026-01-15T12:00:00Z');
const TAURUS: Subject = { type: 'constellation', iau: 'Tau' };
const IMG = 64;

/** 그리는 순간에 보이는 그림 메시의 파일 이름을 적는 렌더러. */
function artRenderer() {
  const draws: string[][] = [];
  return {
    draws,
    info: { render: { calls: 0, triangles: 0 } },
    render: (root: THREE.Scene) => {
      const art: string[] = [];
      const visit = (o: THREE.Object3D) => {
        if (!o.visible) return;
        if (o.name.startsWith('art:')) art.push(o.name.slice(4));
        o.children.forEach(visit);
      };
      visit(root);
      draws.push(art);
    },
    setSize: () => {},
    setPixelRatio: () => {},
    setClearColor: () => {},
    dispose: () => {},
    getContext: () => ({ ALIASED_POINT_SIZE_RANGE: 0x846d, getParameter: () => new Float32Array([1, 63]) }),
  };
}

let scene: SkyScene;
let sc: SkyCompare;
let store: ConditionStore;
let renderer: ReturnType<typeof artRenderer>;
let canvas: HTMLCanvasElement;
let frames: FrameRequestCallback[];
let t: number;
let pending: Map<string, { resolve: () => void; reject: (e: Error) => void }>;
let failing: Set<string>;
let hold: boolean;
let fetchArt: ReturnType<typeof vi.fn<(url: string) => Promise<RgbaImage>>>;
let options: SkyOptions;
/** 정지 화면마다 그린 그림(copyTo 바로 앞의 그리기) */
let stills: string[][];
let captures: number;

function fakeExplorer(initial: View) {
  let view: View = { ...initial };
  const listeners = new Set<(v: View) => void>();
  return {
    state: () => ({ view: { ...view }, mode: 'sky' as ViewMode, walker: { x: 0, z: 0 }, blend: 1, nearTelescope: false }),
    setView(v: View) {
      view = { ...v, altDeg: Math.min(90, Math.max(-10, v.altDeg)) };
      scene.setView(view);
      for (const l of [...listeners]) l({ ...view });
    },
    lockLook: () => {},
    setModeLocked: () => {},
    onView(l: (v: View) => void) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
}

let explorer: ReturnType<typeof fakeExplorer>;

beforeEach(() => {
  frames = [];
  t = 0;
  pending = new Map();
  failing = new Set();
  hold = false;
  stills = [];
  captures = 0;
  options = { lines: true, names: false, art: true };
  // jsdom 에는 2D 컨텍스트가 없다: 정지 화면 캔버스가 쓰는 만큼만 흉내 낸다
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
    save() {}, restore() {}, fillRect() {}, fillText() {}, drawImage() {},
  })) as unknown as HTMLCanvasElement['getContext']);
  fetchArt = vi.fn((url: string) => new Promise<RgbaImage>((res, rej) => {
    pending.set(url.split('/').pop()!, { resolve: () => res({ width: IMG, height: IMG, rgba: new Uint8ClampedArray(IMG * IMG * 4).fill(90) }), reject: rej });
  }));
  renderer = artRenderer();
  canvas = document.createElement('canvas');
  document.body.append(canvas);
  scene = new SkyScene(canvas, sky, {
    createRenderer: () => renderer as unknown as THREE.WebGLRenderer,
    requestFrame: (cb) => frames.push(cb),
    cancelFrame: () => {},
    loadImage: () => new Promise(() => {}),
    matchMedia: null,
    fetchArtImage: fetchArt,
    copyTo: () => stills.push([...renderer.draws.at(-1)!]),
  });
  scene.setArtData(ART);
  scene.resize(1280, 720, 1);
  scene.setAdaptation(1);
  store = createConditionStore({ place: SEOUL, instant: T0 });
  store.subscribe((c, changed) => {
    if (changed.place || changed.instant) scene.update(c.place, c.instant);
  });
  scene.update(SEOUL, T0);
  scene.setOptions(options);
  explorer = fakeExplorer({ azDeg: 180, altDeg: 40, fovDeg: 70 });
  scene.setView(explorer.state().view);
  const realCapture = scene.captureStill.bind(scene);
  scene.captureStill = (req, into) => {
    captures++;
    return realCapture(req, into);
  };
  const stored: JournalRecord[] = [];
  let seq = 0;
  sc = createSkyCompare({
    container: document.body,
    slot: document.createElement('div'),
    setActive: () => {},
    store,
    explorer,
    scene,
    setViewButtonEnabled: () => {},
    controls: { options: () => ({ ...options }), setPlaybackLocked: () => {} },
    sky,
    factory: createRecordFactory({ now: () => T0, random: () => ((seq++ * 7) % 36) / 36, current: () => { throw new Error('not used'); } }),
    journal: { add: (r) => (stored.push(r), { ok: true }), all: () => stored, subscribe: () => () => {} },
    overlays: { anyScreenOpen: () => false, subscribe: () => () => {} },
    viewport: () => ({ width: 1280, height: 720 }),
    toast: { show: () => {}, append: () => {}, showing: () => false, text: () => '', destroy: () => {} },
    requestFrame: (cb) => frames.push(cb),
    cancelFrame: () => {},
    now: () => t,
  });
});

afterEach(() => {
  sc.destroy();
  scene.dispose();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
/** 한 프레임: 장면과 비교의 프레임을 돌리고, (hold 가 아니면) 걸린 받기를 끝낸다. */
const pump = async (n = 1) => {
  for (let i = 0; i < n; i++) {
    t += 16;
    const due = frames;
    frames = [];
    for (const cb of due) cb(t);
    if (!hold) {
      for (const [f, p] of [...pending]) {
        pending.delete(f);
        if (failing.has(f)) p.reject(new Error('HTTP 404'));
        else p.resolve();
      }
    }
    await flush();
  }
};
const fetchedFiles = () => fetchArt.mock.calls.map((c) => c[0].split('/').pop()!);
const lastStill = () => [...stills.at(-1)!].sort();
const sorted = (a: readonly string[]) => [...a].sort();

describe('sky comparison with pictures: the frozen side fills in, then stops (작업 7)', () => {
  test('same target Taurus, Seoul → Sydney: after loads settle the still shows every pinned picture; retakes stop; each file is fetched once', async () => {
    await pump(20);
    sc.start('sameSubject', TAURUS);
    store.setPlace(SYDNEY);
    await pump(200);
    const pinned = scene.artState().pinned;
    expect(pinned.length).toBeGreaterThan(0);
    expect(pinned).toContain('taurus.webp');
    expect(lastStill()).toEqual(sorted(pinned));
    const live = scene.artState();
    expect(live.drawn).toEqual(live.wanted);
    expect(live.drawn.length).toBeGreaterThan(0);
    expect(sc.stillFailed()).toBe(false);
    const n = captures;
    await pump(100);
    expect(captures).toBe(n); // 더 받을 것이 없으면 다시 찍지 않는다
    expect(new Set(fetchedFiles()).size).toBe(fetchedFiles().length); // 같은 파일을 두 번 받지 않는다
  });

  test('a picture that fails (404) is fetched once, is left out, and causes no endless retakes', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await pump(20);
    hold = true;
    sc.start('sameSubject', TAURUS);
    store.setPlace(SYDNEY);
    await pump(10);
    const pinned = scene.artState().pinned;
    const stillOnly = pinned.filter((f) => !scene.artState().wanted.includes(f));
    const bad = stillOnly[0] ?? pinned[0];
    failing.add(bad);
    hold = false;
    await pump(200);
    const n = captures;
    await pump(100);
    expect(captures).toBe(n);
    expect(fetchedFiles().filter((f) => f === bad)).toHaveLength(1);
    expect(lastStill()).toEqual(sorted(pinned.filter((f) => f !== bad)));
    err.mockRestore();
  });

  test('context loss while pinned pictures load, then restore: both sides get their pictures back; the still is not marked failed', async () => {
    await pump(20);
    hold = true;
    sc.start('sameSubject', TAURUS);
    store.setPlace(SYDNEY);
    await pump(5);
    const pinned = scene.artState().pinned;
    expect(pending.size).toBeGreaterThan(0);
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    hold = false;
    await expect(pump(50)).resolves.toBeUndefined(); // 잃은 동안 받기가 끝나도 던지지 않는다
    expect(scene.artState().pinned).toEqual(pinned);
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    await pump(100);
    expect(sc.stillFailed()).toBe(false);
    expect(lastStill()).toEqual(sorted(pinned));
    const live = scene.artState();
    expect(live.drawn).toEqual(live.wanted);
    expect(live.drawn.length).toBeGreaterThan(0);
    const n = captures;
    await pump(50);
    expect(captures).toBe(n);
  });

  test('stop while pictures load: no throw, nothing pinned, late loads capture nothing; after the idle time only live pictures are kept', async () => {
    await pump(20);
    hold = true;
    sc.start('sameSubject', TAURUS);
    store.setPlace(SYDNEY);
    await pump(5);
    expect(scene.artState().pinned.length).toBeGreaterThan(0);
    expect(() => sc.stop()).not.toThrow();
    expect(scene.artState().pinned).toEqual([]);
    const n = captures;
    hold = false;
    await pump(30);
    expect(captures).toBe(n);
    t += 11_000;
    await pump(2);
    const live = scene.artState();
    expect(live.bytes).toBe(live.wanted.length * mipBytes(IMG, IMG));
  });

  test('replay of a comparison record with art: both sides show pictures after the loads complete', async () => {
    // 기록: 서울 T0 에서 황소자리(a), 시드니(b), 그림 켬. 앱의 다시 보기처럼 b 의 조건과 표시 설정을 먼저 넣고 a 를 얼린다.
    const a: SavedState = captureState({ conditions: { ...store.get(), place: SEOUL }, view: explorer.state().view, mode: 'sky', zoom: 1, options: { lines: true, names: false, art: true } });
    options = { lines: true, names: false, art: false };
    scene.setOptions(options);
    await pump(20);
    expect(scene.artState().drawn).toEqual([]);
    store.setPlace(SYDNEY);
    options = { lines: true, names: false, art: true };
    scene.setOptions(options);
    sc.start('sameSubject', TAURUS, a);
    await pump(200);
    const pinned = scene.artState().pinned;
    expect(pinned).toContain('taurus.webp');
    expect(lastStill()).toEqual(sorted(pinned));
    const live = scene.artState();
    expect(live.drawn.length).toBeGreaterThan(0);
    expect(live.drawn).toEqual(live.wanted);
    expect(sc.snapshot()!.replay).toBe(true);
  });
});
