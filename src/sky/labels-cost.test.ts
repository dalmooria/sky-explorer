// @vitest-environment jsdom
import type * as THREE_NS from 'three';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import shippedConstellations from '../../public/data/constellations.v1.json';
import shippedStars from '../../public/data/stars.v1.json';
import { bodyState } from '../astro/bodies';
import { starVisibility } from '../astro/sky-light';
import { yearsSinceJ2000 } from '../astro/stars';
import { loadSkyData, type SkyData } from '../data/load';
import { placeById } from '../data/places';
import { cameraProjector, labelSpots, sceneToHorizontal } from './labels';
import { SkyScene } from './sky-scene';

// 최종 검토 C2: 흘려보내기의 프레임마다 이름표에 드는 일.
// (a) 하룻밤을 흘려보내는 동안 이름표의 마지막 스타일(자리, 보이기, 투명도)이 바꾸기 전의 계산과 같다.
//     기준은 바꾸기 전(080aa76)의 anchorDirection 을 그대로 옮긴 식과 labelSpots 의 규칙이다.
// (b) 이름 자리를 구하며 만드는 Vector3 의 수와, 값이 그대로인 스타일 쓰기의 수가 다시 늘지 않는다.

const counts = vi.hoisted(() => ({ vectors: 0 }));
vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class Vector3 extends actual.Vector3 {
    constructor(x?: number, y?: number, z?: number) {
      super(x, y, z);
      counts.vectors++;
    }
  }
  return { ...actual, Vector3 };
});
const THREE = await vi.importActual<typeof THREE_NS>('three');

const sky: SkyData = await loadSkyData((async (input: RequestInfo | URL) => {
  const body = String(input).includes('stars') ? shippedStars : shippedConstellations;
  return new Response(JSON.stringify(body), { status: 200 });
}) as typeof fetch);
const SEOUL = placeById('seoul')!;
const W = 1280;
const H = 720;

function fakeRenderer() {
  const info = { render: { calls: 0, triangles: 0 } };
  return {
    info,
    render: vi.fn(),
    setSize: vi.fn(),
    setPixelRatio: vi.fn(),
    setClearColor: vi.fn(),
    dispose: vi.fn(),
    getContext: () => ({ ALIASED_POINT_SIZE_RANGE: 0x846d, getParameter: () => new Float32Array([1, 63]), isContextLost: () => false }),
  };
}

let frames: FrameRequestCallback[] = [];
let scene: SkyScene;
let canvas: HTMLCanvasElement;
let host: HTMLElement;
const writes = { opacity: 0, transform: 0, display: 0 };
let clock = 0;
function flushFrame() {
  clock += 1000 / 60;
  const pending = frames;
  frames = [];
  for (const cb of pending) cb(clock);
}

/** 이름표 div 의 style 쓰기를 센다(값은 그대로 jsdom 에 넘긴다). */
function countStyleWrites(el: HTMLElement): void {
  const style = el.style;
  for (const prop of ['opacity', 'transform', 'display'] as const) {
    const proto = Object.getPrototypeOf(style) as object;
    let d: PropertyDescriptor | undefined;
    for (let p: object | null = proto; p && !d; p = Object.getPrototypeOf(p) as object | null) d = Object.getOwnPropertyDescriptor(p, prop);
    Object.defineProperty(style, prop, {
      configurable: true,
      get: () => d!.get!.call(style),
      set: (v: string) => {
        writes[prop]++;
        d!.set!.call(style, v);
      },
    });
  }
}

beforeEach(() => {
  frames = [];
  host = document.createElement('div');
  canvas = document.createElement('canvas');
  host.appendChild(canvas);
  document.body.appendChild(host);
  scene = new SkyScene(canvas, sky, {
    createRenderer: () => fakeRenderer() as unknown as THREE_NS.WebGLRenderer,
    requestFrame: (cb) => {
      frames.push(cb);
      return frames.length;
    },
    cancelFrame: () => {
      frames = [];
    },
    loadImage: () => Promise.resolve({ width: 2, height: 1 } as unknown as TexImageSource),
    matchMedia: null,
  });
  scene.resize(W, H, 1);
  scene.setOptions({ lines: true, names: true, art: false });
  scene.setView({ azDeg: 160, altDeg: 40, fovDeg: 70 });
  for (const el of labelEls()) countStyleWrites(el);
});
afterEach(() => {
  scene.dispose();
  document.body.replaceChildren();
});

const labelEls = () => [...host.querySelectorAll<HTMLElement>('.sky-labels > div')];

// ---- 바꾸기 전의 계산(oracle)
type Anchor = { dirs: [number, number, number][]; pms: [number, number, number][] };
function oldAnchorDirection(anchor: Anchor, years: number, m: THREE_NS.Matrix4): THREE_NS.Vector3 {
  const sum = new THREE.Vector3();
  anchor.dirs.forEach((d, i) => {
    const p = anchor.pms[i];
    const v = new THREE.Vector3(d[0] + p[0] * years, d[1] + p[1] * years, d[2] + p[2] * years).normalize();
    sum.add(v);
  });
  if (sum.lengthSq() === 0) sum.set(0, 0, 1);
  return sum.normalize().applyMatrix4(m).normalize();
}
interface Internals {
  camera: THREE_NS.PerspectiveCamera;
  anchors: Anchor[];
  skyGroup: THREE_NS.Group;
}
/** 지금 그 이름표가 가져야 할 스타일(바꾸기 전의 코드가 쓰던 값). 숨긴 동안의 transform 은 마지막으로 보였을 때의 값이다. */
function expectedStyles(when: Date, lastTransform: Map<number, string>): { transform: string; display: string; opacity: string }[] {
  const s = scene as unknown as Internals;
  const project = cameraProjector(s.camera, W, H);
  const gain = Math.min(1, Math.max(0, starVisibility(bodyState('sun', SEOUL, when).horizontal.altDeg)));
  const opacity = gain >= 1 ? '' : gain.toFixed(3);
  const years = yearsSinceJ2000(when);
  const items = [
    ...[
      { text: '북', h: { azDeg: 0, altDeg: 2 } },
      { text: '동', h: { azDeg: 90, altDeg: 2 } },
      { text: '남', h: { azDeg: 180, altDeg: 2 } },
      { text: '서', h: { azDeg: 270, altDeg: 2 } },
    ].map((c) => ({ ...c, kind: 'cardinal' as const, visible: true, opacity: '' })),
    ...sky.constellations.map((c, i) => ({
      text: c.nameKo,
      h: sceneToHorizontal(oldAnchorDirection(s.anchors[i], years, s.skyGroup.matrix)),
      kind: 'constellation' as const,
      visible: gain > 0,
      opacity,
    })),
  ];
  return items.map((item, i) => {
    const spot = item.visible ? labelSpots(project, [item], { width: W, height: H })[0] : undefined;
    if (spot) lastTransform.set(i, `translate(${spot.x.toFixed(1)}px, ${spot.y.toFixed(1)}px) translate(-50%, -50%)`);
    return normalised({ transform: lastTransform.get(i) ?? '', display: spot ? 'block' : 'none', opacity: item.opacity });
  });
}
/** 문서가 스타일 값을 읽을 때의 모양으로("0.000" → "0"). */
const probe = document.createElement('div');
function normalised(v: { transform: string; display: string; opacity: string }) {
  probe.style.transform = v.transform;
  probe.style.display = v.display;
  probe.style.opacity = v.opacity;
  return { transform: probe.style.transform, display: probe.style.display, opacity: probe.style.opacity };
}
const actualStyles = () => labelEls().map((el) => ({ transform: el.style.transform, display: el.style.display, opacity: el.style.opacity }));

describe('흘려보내기 동안의 이름표', () => {
  test('해 질 녘부터 하룻밤(6시간, 프레임마다 3분)과 시선 바꾸기: 이름표의 자리·보이기·투명도가 바꾸기 전의 계산과 같다', () => {
    expect(labelEls()).toHaveLength(4 + 88);
    const start = Date.parse('2026-11-20T07:30:00Z'); // 서울 16:30
    const last = new Map<number, string>();
    let shownNames = 0;
    for (let k = 0; k <= 120; k++) {
      const when = new Date(start + k * 3 * 60_000);
      if (k % 30 === 15) scene.setView({ azDeg: (160 + k * 7) % 360, altDeg: 25 + (k % 4) * 10, fovDeg: 60 + (k % 3) * 10 });
      scene.update(SEOUL, when);
      flushFrame();
      const want = expectedStyles(when, last);
      expect(actualStyles(), when.toISOString()).toEqual(want);
      shownNames += want.slice(4).filter((w) => w.display === 'block').length;
    }
    expect(shownNames).toBeGreaterThan(500); // 이름이 실제로 보였다(시험이 비지 않게)
  });

  test('밤의 흘려보내기 60 프레임(프레임마다 10초): Vector3 와 스타일 쓰기의 수', () => {
    const start = Date.parse('2026-11-20T13:00:00Z'); // 서울 22:00, 이름의 세기 1
    scene.update(SEOUL, new Date(start));
    flushFrame();
    counts.vectors = 0;
    writes.opacity = writes.transform = writes.display = 0;
    let visible = 0;
    for (let k = 1; k <= 60; k++) {
      scene.update(SEOUL, new Date(start + k * 10_000));
      flushFrame();
      visible += labelEls().filter((el) => el.style.display === 'block').length;
    }
    const perFrame = { vectors: counts.vectors / 60, opacity: writes.opacity / 60, transform: writes.transform / 60, display: writes.display / 60, visible: visible / 60 };
    // 이름 자리를 구하는 데 프레임마다 Vector3 를 새로 만들지 않는다(바꾸기 전: 88 + 선에 쓰인 별 695 = 783 개 남짓).
    expect(perFrame.vectors).toBeLessThan(20);
    // 세기가 그대로(1)면 투명도를 다시 쓰지 않는다(바꾸기 전: 이름 88 개에 프레임마다).
    expect(perFrame.opacity).toBe(0);
    // 보이기는 바뀐 이름표에만 쓴다(바꾸기 전: 92 개 모두). 10초에 이름표가 보였다 사라지는 일은 드물다.
    expect(perFrame.display).toBeLessThan(2);
    // 자리는 보이는 이름표에만, 글이 바뀔 때만 쓴다(0.1px 단위라 별이 도는 동안 대부분은 바뀐다).
    expect(perFrame.transform).toBeLessThanOrEqual(perFrame.visible);
    expect(perFrame.visible).toBeGreaterThan(10);
  });

  test('아무것도 움직이지 않은 채 배치만 다시 하면(가리개를 다시 넘김) 자리와 보이기를 한 번도 쓰지 않는다', () => {
    scene.update(SEOUL, new Date('2026-11-20T13:00:00Z'));
    flushFrame();
    const before = actualStyles();
    expect(before.filter((s) => s.display === 'block').length).toBeGreaterThan(10);
    writes.opacity = writes.transform = writes.display = 0;
    for (let k = 0; k < 10; k++) {
      scene.setLabelOccluders([]); // 다음 프레임에 이름표 배치를 다시 한다
      flushFrame();
    }
    expect(writes).toEqual({ opacity: 0, transform: 0, display: 0 });
    expect(actualStyles()).toEqual(before);
  });
});
