// @vitest-environment jsdom
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import shippedArt from '../../public/data/constellation-art.v1.json';
import type { SkyData, Star } from '../data/load';
import { PLACES } from '../data/places';
import { parseArtData, type ArtData } from './art-data';
import { artMesh, placeArt } from './art-geometry';
import { ART_MAX_DRAWN, ART_OPACITY } from './art-layer';
import type { RgbaImage } from './art-textures';
import { sceneToHorizontal } from './labels';
import { QUALITY_SETTINGS } from './quality';
import { SkyScene, type SkySceneDeps } from './sky-scene';

const ART = parseArtData(shippedArt) as ArtData;

const star = (hip: number, raHours: number, decDeg: number, mag: number): Star => ({
  id: hip, hip, raHours, decDeg, mag, ci: null, pmRaMasYr: 3, pmDecMasYr: -4,
});
const stars = [star(1, 5.9, 7.4, 0.5), star(2, 5.2, -8.2, 0.1), star(3, 5.6, -1.9, 1.7), star(4, 4.6, 16.5, 0.9)];
const data: SkyData = {
  stars,
  byHip: new Map(stars.map((s) => [s.hip!, s])),
  names: new Map(),
  constellations: [{ iau: 'Ori', nameKo: '오리온자리', lines: [[1, 3, 2]] }],
};

type Internals = {
  scene: THREE.Scene;
  skyGroup: THREE.Group;
  layers: { stars: { object: THREE.Points }; milkyWay: { object: THREE.Mesh } };
  artLayer: { group: THREE.Group };
};

/** 그리기 호출을 보이는 메시·점·선마다 하나로 센다. 그리는 순간의 그림 층과 별 층의 값을 적는다. */
function countingRenderer() {
  const info = { render: { calls: 0, triangles: 0 } };
  const snapshots: { calls: number; starGain: number; art: { name: string; gain: number }[] }[] = [];
  let internals: Internals | null = null;
  const renderer = {
    info,
    attach: (i: Internals) => (internals = i),
    snapshots,
    render: vi.fn((root: THREE.Scene) => {
      let calls = 0;
      const art: { name: string; gain: number }[] = [];
      const visit = (o: THREE.Object3D) => {
        if (!o.visible) return;
        if ((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints || (o as THREE.LineSegments).isLineSegments) {
          calls++;
          if (o.name.startsWith('art:')) art.push({ name: o.name, gain: ((o as THREE.Mesh).material as THREE.ShaderMaterial).uniforms.uGain.value as number });
        }
        o.children.forEach(visit);
      };
      visit(root);
      info.render.calls = calls;
      const starGain = internals ? ((internals.layers.stars.object.material as THREE.ShaderMaterial).uniforms.uGain.value as number) : NaN;
      snapshots.push({ calls, starGain, art });
    }),
    setSize: vi.fn(),
    setPixelRatio: vi.fn(),
    setClearColor: vi.fn(),
    dispose: vi.fn(),
    getContext: () => ({ ALIASED_POINT_SIZE_RANGE: 0x846d, getParameter: () => new Float32Array([1, 63]) }),
  };
  return renderer;
}

const grey = (w: number, h: number): RgbaImage => ({ width: w, height: h, rgba: new Uint8ClampedArray(w * h * 4).fill(120) });

let frames: FrameRequestCallback[] = [];
let renderer: ReturnType<typeof countingRenderer>;
let canvas: HTMLCanvasElement;
let scene: SkyScene;
let fetchArtImage: ReturnType<typeof vi.fn<(url: string) => Promise<RgbaImage>>>;
const milkyWayImage = { width: 1024, height: 512 } as unknown as TexImageSource;

const deps = (over: Partial<SkySceneDeps> = {}): SkySceneDeps => ({
  createRenderer: () => renderer as unknown as THREE.WebGLRenderer,
  requestFrame: (cb) => {
    frames.push(cb);
    return frames.length;
  },
  cancelFrame: () => {
    frames = [];
  },
  loadImage: () => Promise.resolve(milkyWayImage),
  matchMedia: null,
  fetchArtImage,
  resizeImage: (_img, w, h) => ({ width: w, height: h }) as unknown as TexImageSource,
  ...over,
});
const internals = () => scene as unknown as Internals;
const flushFrame = (time: number) => {
  const pending = frames;
  frames = [];
  for (const cb of pending) cb(time);
};
const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const make = (over: Partial<SkySceneDeps> = {}) => {
  scene?.dispose();
  scene = new SkyScene(canvas, data, deps(over));
  renderer.attach(internals());
  scene.update(PLACES[0], night);
  scene.resize(1280, 720, 1);
  scene.setAdaptation(1);
  return scene;
};
/** 그 그림의 가운데를 지금 하늘에서 바라보게 한다(장면의 회전을 거쳐). */
const aimAt = (iau: string, fovDeg = 70) => {
  const p = placeArt(ART.items.find((i) => i.iau === iau)!)!;
  const v = new THREE.Vector3(...p.centre).applyMatrix4(internals().skyGroup.matrix).normalize();
  const h = sceneToHorizontal(v);
  scene.setView({ azDeg: h.azDeg, altDeg: h.altDeg, fovDeg });
  return h;
};
/** 그림이 다 올라올 때까지 프레임을 돌린다. */
const loadUp = async (t0 = 0) => {
  let t = t0;
  for (let i = 0; i < 20; i++) {
    flushFrame((t += 16));
    await settle();
  }
  return t;
};

// 서울 2026-01-15 12:00Z = 현지 21:00: 황소자리가 높이 떠 있다.
const night = new Date('2026-01-15T12:00:00Z');
const noon = new Date('2026-01-15T03:00:00Z');
const seoul = PLACES[0];

beforeEach(() => {
  frames = [];
  renderer = countingRenderer();
  canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  fetchArtImage = vi.fn((_url: string) => Promise.resolve(grey(512, 512)));
  make();
});

afterEach(() => {
  scene.dispose();
  document.body.replaceChildren();
});

describe('art layer in the sky scene', () => {
  test('seoul is the first place', () => {
    expect(seoul.id).toBe('seoul');
  });

  test('the layer sits in the same rotated group as the stars, lines and Milky Way; the rotation keeps handedness', () => {
    const i = internals();
    expect(i.artLayer.group.parent).toBe(i.skyGroup);
    expect(i.layers.stars.object.parent).toBe(i.skyGroup);
    expect(i.skyGroup.matrix.determinant()).toBeCloseTo(1, 9);
  });

  test('art off (default): nothing is requested and nothing is drawn', async () => {
    scene.setArtData(ART);
    aimAt('Tau');
    await loadUp();
    expect(fetchArtImage).not.toHaveBeenCalled();
    expect(internals().artLayer.group.visible).toBe(false);
    expect(scene.artState()).toEqual({ on: false, wanted: [], drawn: [], bytes: 0, pinned: [] });
  });

  test('no alignment data: turning art on requests nothing and draws nothing', async () => {
    scene.setArtData(null);
    scene.setOptions({ lines: true, names: true, art: true });
    aimAt('Tau');
    await loadUp();
    expect(fetchArtImage).not.toHaveBeenCalled();
    expect(internals().artLayer.group.visible).toBe(false);
  });

  test('centre is the view direction turned back by the transpose of the sky rotation: the picture looked at is chosen first', async () => {
    scene.setArtData(ART);
    scene.setOptions({ lines: true, names: true, art: true });
    for (const iau of ['Tau', 'Gem', 'CMa', 'Aur']) {
      aimAt(iau, 30);
      flushFrame(1);
      expect(scene.artState().wanted[0]).toBe(ART.items.find((i) => i.iau === iau)!.file);
    }
  });

  test('art on: only the wanted files are requested (same origin data/art/), and they are drawn after loading', async () => {
    scene.setArtData(ART);
    scene.setOptions({ lines: true, names: true, art: true });
    aimAt('Tau');
    await loadUp();
    const s = scene.artState();
    expect(s.on).toBe(true);
    expect(s.wanted.length).toBeGreaterThan(0);
    expect(s.drawn).toEqual(s.wanted);
    expect(s.bytes).toBeGreaterThan(0);
    const urls = fetchArtImage.mock.calls.map((c) => c[0]);
    expect(urls.every((u) => u.startsWith(`${import.meta.env.BASE_URL}data/art/`))).toBe(true);
    expect(new Set(urls.map((u) => u.split('/').pop()))).toEqual(new Set(s.wanted));
  });

  test('a picture that finishes loading reaches onArtLoaded and is drawn on the next frame', async () => {
    let resolve!: (img: RgbaImage) => void;
    fetchArtImage.mockImplementation(() => new Promise((r) => (resolve = r)));
    make();
    scene.setArtData(ART);
    scene.setOptions({ lines: true, names: true, art: true });
    aimAt('Tau', 10);
    const loaded: string[] = [];
    scene.onArtLoaded((f) => loaded.push(f));
    flushFrame(16);
    expect(scene.artState().drawn).toEqual([]);
    resolve(grey(64, 64));
    await settle();
    expect(loaded.length).toBe(1);
    expect(frames.length).toBe(1); // 그리기 루프가 돌고 있다
    flushFrame(32);
    expect(scene.artState().drawn).toContain(loaded[0]);
  });

  test('the art gain is ART_OPACITY × the star brightness factor of the same draw: dark adaptation, steady view, twilight, day', async () => {
    scene.setArtData(ART);
    scene.setOptions({ lines: true, names: true, art: true });
    aimAt('Tau');
    await loadUp();
    const check = () => {
      const last = renderer.snapshots.at(-1)!;
      for (const a of last.art) expect(a.gain).toBe(ART_OPACITY * last.starGain);
      return last;
    };
    expect(check().art.length).toBeGreaterThan(0);
    scene.setAdaptation(0);
    flushFrame(2000);
    const dim = check();
    expect(dim.starGain).toBeLessThan(1);
    expect(dim.art.length).toBeGreaterThan(0);
    scene.setSteadyView(true);
    flushFrame(2016);
    check();
    scene.setSteadyView(false);
    // 박명: 서울 17:50 무렵(08:50Z)
    scene.update(seoul, new Date('2026-01-15T08:50:00Z'));
    aimAt('Tau');
    flushFrame(2100);
    const dusk = check();
    expect(dusk.starGain).toBeGreaterThan(0);
    // 낮: 별의 밝기 0 → 그림도 그리지 않는다
    scene.update(seoul, noon);
    flushFrame(2200);
    const day = check();
    expect(day.starGain).toBe(0);
    expect(day.art).toEqual([]);
    expect(internals().artLayer.group.visible).toBe(false);
  });

  test('turning art on and off changes nothing the star layer receives (count, positions, motion, sizes, brightness factor)', async () => {
    scene.setArtData(ART);
    aimAt('Tau');
    const starInputs = () => {
      const o = internals().layers.stars.object;
      const g = o.geometry;
      const u = (o.material as THREE.ShaderMaterial).uniforms;
      return {
        count: g.getAttribute('position').count,
        position: Array.from(g.getAttribute('position').array),
        pm: Array.from(g.getAttribute('aPm').array),
        mag: Array.from(g.getAttribute('aMag').array),
        color: Array.from(g.getAttribute('aColor').array),
        uniforms: Object.fromEntries(Object.entries(u).map(([k, v]) => [k, v.value as number])),
        visible: o.visible,
        renderOrder: o.renderOrder,
      };
    };
    await loadUp();
    const off = starInputs();
    scene.setOptions({ lines: true, names: true, art: true });
    await loadUp(1000);
    expect(scene.artState().drawn.length).toBeGreaterThan(0);
    const on = { ...starInputs(), uniforms: { ...starInputs().uniforms, uTime: off.uniforms.uTime } };
    expect(on).toEqual(off);
  });

  test('draw calls: baseline + one per drawn picture, never more than baseline + 24', async () => {
    scene.setArtData(ART);
    aimAt('Tau', 120);
    flushFrame(16);
    const baseline = renderer.snapshots.at(-1)!.calls;
    scene.setOptions({ lines: true, names: true, art: true });
    await loadUp(100);
    const s = scene.artState();
    const calls = scene.stats().drawCalls;
    expect(s.drawn.length).toBe(ART_MAX_DRAWN);
    expect(calls).toBe(baseline + s.drawn.length);
    expect(calls).toBeLessThanOrEqual(baseline + 24);
  });

  test('moving the instant by 6 hours rotates the group; the meshes are not rebuilt', async () => {
    scene.setArtData(ART);
    scene.setOptions({ lines: true, names: true, art: true });
    aimAt('Tau');
    await loadUp();
    const group = internals().artLayer.group;
    const before = new Map(group.children.map((m) => [m.name, { mesh: m, geometry: (m as THREE.Mesh).geometry }]));
    const matrix = internals().skyGroup.matrix.clone();
    scene.update(seoul, new Date(night.getTime() + 6 * 3600_000));
    aimAt('Tau');
    await loadUp(5000);
    expect(internals().skyGroup.matrix.equals(matrix)).toBe(false);
    for (const m of group.children) {
      const was = before.get(m.name);
      if (!was) continue;
      expect(m).toBe(was.mesh);
      expect((m as THREE.Mesh).geometry).toBe(was.geometry);
    }
    expect([...before.keys()].every((n) => group.children.some((m) => m.name === n))).toBe(true);
  });

  test('context restore: the layer stays in the group, textures come back from the kept images without a new download', async () => {
    scene.setArtData(ART);
    scene.setOptions({ lines: true, names: true, art: true });
    aimAt('Tau', 30);
    await loadUp();
    const drawn = scene.artState().drawn;
    expect(drawn.length).toBeGreaterThan(0);
    const fetched = fetchArtImage.mock.calls.length;
    const tex = (name: string) => ((internals().artLayer.group.children.find((m) => m.name === name) as THREE.Mesh).material as THREE.ShaderMaterial).uniforms.uMap.value as THREE.Texture | null;
    const old = tex(`art:${drawn[0]}`);
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(internals().artLayer.group.parent).toBe(internals().skyGroup);
    await loadUp(3000);
    expect(scene.artState().drawn).toEqual(drawn);
    expect(tex(`art:${drawn[0]}`)).not.toBe(old);
    expect(fetchArtImage.mock.calls.length).toBe(fetched);
  });

  test('dispose releases the art meshes and clears the kept pictures', async () => {
    scene.setArtData(ART);
    scene.setOptions({ lines: true, names: true, art: true });
    aimAt('Tau');
    await loadUp();
    const children = [...internals().artLayer.group.children] as THREE.Mesh[];
    expect(children.length).toBeGreaterThan(0);
    const disposed = vi.fn();
    for (const m of children) m.geometry.addEventListener('dispose', disposed);
    scene.dispose();
    expect(disposed).toHaveBeenCalledTimes(children.length);
    expect(scene.artState().bytes).toBe(0);
  });

  test('turning art off releases the pictures after the idle time', async () => {
    scene.setArtData(ART);
    scene.setOptions({ lines: true, names: true, art: true });
    aimAt('Tau');
    const t = await loadUp();
    expect(scene.artState().bytes).toBeGreaterThan(0);
    scene.setOptions({ lines: true, names: true, art: false });
    flushFrame(t + 100);
    expect(scene.artState().bytes).toBeGreaterThan(0);
    flushFrame(t + 11_000);
    expect(scene.artState().bytes).toBe(0);
  });

  test('captureStill: the still rotation, up vector and gain reach the layer; the restore-live update uploads nothing; live state and pictures are kept', async () => {
    make({ copyTo: vi.fn() });
    scene.setArtData(ART);
    scene.setOptions({ lines: true, names: true, art: true });
    const sydney = PLACES.find((p) => p.id === 'sydney')!;
    const stillWhen = new Date(night.getTime() + 6 * 3600_000);
    // 정지 화면의 조건(시드니, 6시간 뒤)에서 높이 떠 있는 그림을 골라 그쪽을 본다.
    scene.update(sydney, stillWhen);
    const stillMatrix = internals().skyGroup.matrix.clone();
    const up = (m: THREE.Matrix4) => new THREE.Vector3(0, 1, 0).applyMatrix3(new THREE.Matrix3().setFromMatrix4(m).transpose());
    const target = ART.items.map(placeArt).find((p) => p && new THREE.Vector3(...p.centre).applyMatrix4(stillMatrix).y > 0.6)!;
    expect(target).toBeTruthy();
    const h = aimAt(target.iau, 30);
    const view = { azDeg: h.azDeg, altDeg: h.altDeg, fovDeg: 30 };
    scene.update(seoul, night);
    scene.setView(view); // 살아 있는 화면도 같은 방위·고도를 본다(하늘은 다르다)
    const t = await loadUp();
    const liveMatrix = internals().skyGroup.matrix.clone();
    expect(liveMatrix.equals(stillMatrix)).toBe(false);
    const before = scene.artState();
    expect(before.wanted[0]).not.toBe(target.file);

    const layer = internals().artLayer as unknown as { update: (...a: unknown[]) => { wanted: string[]; drawn: string[] } };
    const real = layer.update.bind(layer);
    const calls: { args: unknown[]; out: { wanted: string[]; drawn: string[] }; matrix: THREE.Matrix4 }[] = [];
    layer.update = (...args: unknown[]) => {
      const out = real(...args);
      calls.push({ args, out, matrix: internals().skyGroup.matrix.clone() });
      return out;
    };
    const into = document.createElement('canvas');
    into.getContext = (() => ({ save() {}, restore() {}, fillRect() {}, fillText() {} })) as unknown as HTMLCanvasElement['getContext'];
    renderer.snapshots.length = 0;
    expect(scene.captureStill({ place: sydney, when: stillWhen, view, options: { lines: false, names: false, art: true } }, into)).toBe(true);

    expect(calls).toHaveLength(2);
    const [still, restore] = calls;
    expect(still.matrix.equals(stillMatrix)).toBe(true);
    const sv = still.args[0] as { centre: number[]; up: number[] };
    const wantUp = up(stillMatrix);
    expect(sv.up[0]).toBeCloseTo(wantUp.x, 9);
    expect(sv.up[1]).toBeCloseTo(wantUp.y, 9);
    expect(sv.up[2]).toBeCloseTo(wantUp.z, 9);
    expect(still.out.wanted[0]).toBe(target.file); // 정지 화면의 회전으로 고른다
    expect(still.args[4]).toEqual(before.wanted); // 살아 있는 그림을 붙들어 둔다
    expect(still.args[5] ?? 2).toBe(2);
    const stillDraw = renderer.snapshots[0];
    for (const a of stillDraw.art) expect(a.gain).toBe(ART_OPACITY * stillDraw.starGain);

    expect(restore.matrix.equals(liveMatrix)).toBe(true);
    expect(restore.args[5]).toBe(0); // 되돌리는 그리기에서는 텍스처를 새로 만들지 않는다
    const rv = restore.args[0] as { up: number[] };
    expect(rv.up[1]).toBeCloseTo(up(liveMatrix).y, 9);
    // 살아 있는 상태: 고른 것·그린 것·보관한 바이트가 그대로이고, 마지막 그리기는 살아 있는 그림 층이다.
    expect(scene.artState()).toEqual(before);
    const back = renderer.snapshots.at(-1)!;
    expect(back.art.map((a) => a.name).sort()).toEqual(before.drawn.map((f) => `art:${f}`).sort());
    flushFrame(t + 16);
    expect(scene.artState().drawn).toEqual(before.drawn);
    // art 꺼진 정지 화면: 그림 없음
    renderer.snapshots.length = 0;
    scene.captureStill({ place: sydney, when: stillWhen, view, options: { lines: false, names: false, art: false } }, into);
    expect(renderer.snapshots[0].art).toEqual([]);
  });

  test('real data, Seoul 2026-01-15T12:00Z: no chosen picture lies wholly below the horizon (36 azimuths at 5°, 30°, 60°)', () => {
    scene.setArtData(ART);
    scene.setOptions({ lines: true, names: true, art: true });
    const meshes = new Map(ART.items.map((i) => [i.file, artMesh(placeArt(i)!)]));
    const m = internals().skyGroup.matrix;
    let checked = 0;
    for (const alt of [5, 30, 60]) {
      for (let az = 0; az < 360; az += 10) {
        scene.setView({ azDeg: az, altDeg: alt, fovDeg: 70 });
        flushFrame(az + alt * 1000);
        for (const f of scene.artState().wanted) {
          const pos = meshes.get(f)!.positions;
          let top = -Infinity;
          const v = new THREE.Vector3();
          for (let k = 0; k < pos.length; k += 3) top = Math.max(top, v.set(pos[k], pos[k + 1], pos[k + 2]).applyMatrix4(m).y);
          expect(top, `${f} az ${az} alt ${alt}`).toBeGreaterThanOrEqual(0);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(36 * 3 * 10);
  });

  test('debug: the anchors computed through the placement land on the stars (same projection)', () => {
    scene.setArtData(ART);
    aimAt('Tau', 70);
    const r = scene.artAnchorsScreen('Tau')!;
    expect(r.anchors.map((a) => a.hip)).toEqual(ART.items.find((i) => i.iau === 'Tau')!.anchors.map((a) => a.hip));
    for (const a of r.anchors) {
      const anchor = ART.items.find((i) => i.iau === 'Tau')!.anchors.find((x) => x.hip === a.hip)!;
      const ra = (anchor.raDeg * Math.PI) / 180;
      const dec = (anchor.decDeg * Math.PI) / 180;
      const v = new THREE.Vector3(Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)).applyMatrix4(internals().skyGroup.matrix);
      const p = scene.projectUnclipped(sceneToHorizontal(v))!;
      expect(Math.hypot(p.x - a.x, p.y - a.y)).toBeLessThan(1e-3);
    }
    expect(scene.artAnchorsScreen('Ori')).toBeNull(); // 빠진 그림
  });
});

describe('low quality', () => {
  test('settings: art 1024 / 256 on the long side, Milky Way unchanged / 512×256', () => {
    expect(QUALITY_SETTINGS.high.artMaxSide).toBe(1024);
    expect(QUALITY_SETTINGS.low.artMaxSide).toBe(256);
    expect(QUALITY_SETTINGS.high.milkyWayMaxSize).toEqual([1024, 512]);
    expect(QUALITY_SETTINGS.low.milkyWayMaxSize).toEqual([512, 256]);
  });

  test('pictures are reduced to 256 on the long side; the 512 originals stay 512 in high quality', async () => {
    const side = async (quality: 'high' | 'low') => {
      make({ quality });
      scene.setArtData(ART);
      scene.setOptions({ lines: true, names: true, art: true });
      aimAt('Tau', 10);
      await loadUp();
      const m = internals().artLayer.group.children.find((c) => c.name === 'art:taurus.webp') as THREE.Mesh;
      const tex = (m.material as THREE.ShaderMaterial).uniforms.uMap.value as THREE.DataTexture;
      return [tex.image.width, tex.image.height, scene.artState().bytes];
    };
    const high = await side('high');
    const low = await side('low');
    expect(high.slice(0, 2)).toEqual([512, 512]);
    expect(low.slice(0, 2)).toEqual([256, 256]);
    expect(low[2]).toBeLessThan(high[2]);
  });

  test('the Milky Way is uploaded at 512×256 in low quality and at its own size otherwise', async () => {
    const resizeImage = vi.fn((_img: TexImageSource, w: number, h: number) => ({ width: w, height: h }) as unknown as TexImageSource);
    make({ quality: 'low', resizeImage });
    await settle();
    expect(resizeImage).toHaveBeenCalledWith(milkyWayImage, 512, 256);
    expect(scene.milkyWayTextureSize()).toEqual([512, 256]);
    resizeImage.mockClear();
    make({ quality: 'high', resizeImage });
    await settle();
    expect(resizeImage).not.toHaveBeenCalled();
    expect(scene.milkyWayTextureSize()).toEqual([1024, 512]);
  });

  test('star count and positions are the same in both qualities', () => {
    const read = (quality: 'high' | 'low') => {
      make({ quality });
      const g = internals().layers.stars.object.geometry;
      return { count: g.getAttribute('position').count, position: Array.from(g.getAttribute('position').array), pm: Array.from(g.getAttribute('aPm').array) };
    };
    const high = read('high');
    expect(read('low')).toEqual(high);
    expect(high.count).toBe(stars.length);
  });
});
