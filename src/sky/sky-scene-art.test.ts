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
    // 이 시험은 그림의 그리기 호출만 센다: 연출(별똥별, 반짝이는 별)은 Math.random 으로 아무 때나 하나를 더하므로 끈다.
    scene.setEffects({ meteors: false });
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
    expect(still.args[5]).toBe(Infinity); // 작업 7: 정지 화면은 불러온 그림을 모두 올린다
    const stillDraw = renderer.snapshots[0];
    for (const a of stillDraw.art) expect(a.gain).toBe(ART_OPACITY * stillDraw.starGain);

    expect(restore.matrix.equals(liveMatrix)).toBe(true);
    expect(restore.args[5]).toBe(0); // 되돌리는 그리기에서는 텍스처를 새로 만들지 않는다
    const rv = restore.args[0] as { up: number[] };
    expect(rv.up[1]).toBeCloseTo(up(liveMatrix).y, 9);
    // 살아 있는 상태: 고른 것·그린 것·보관한 바이트가 그대로이고, 마지막 그리기는 살아 있는 그림 층이다.
    expect(scene.artState()).toEqual({ ...before, pinned: still.out.wanted }); // 작업 7: 정지 화면이 고른 것을 붙든다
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

describe('pictures in frozen sky pictures (작업 7)', () => {
  const sydney = PLACES.find((p) => p.id === 'sydney')!;
  /** 살아 있는 화면: 서울에서 북쪽. 정지 화면: 시드니에서 남쪽 높이(고르는 그림이 다르다). */
  const liveView = { azDeg: 0, altDeg: 30, fovDeg: 70 };
  const stillReq = (art = true, place = sydney, view = { azDeg: 180, altDeg: 50, fovDeg: 70 }) =>
    ({ place, when: night, view, options: { lines: false, names: false, art } });
  const into = () => {
    const c = document.createElement('canvas');
    c.getContext = (() => ({ save() {}, restore() {}, fillRect() {}, fillText() {} })) as unknown as HTMLCanvasElement['getContext'];
    return c;
  };
  let pending: Map<string, { resolve: () => void; reject: (e: Error) => void }>;
  let failing: Set<string>;
  let t = 0;
  const frame = () => flushFrame((t += 16));
  /** 걸려 있는 받기를 모두 끝낸다(실패로 정한 파일은 404). 사이사이 살아 있는 프레임을 돌린다(그 keep 이 줄을 정리한다). */
  const finishLoads = async (rounds = 30) => {
    for (let i = 0; i < rounds; i++) {
      for (const [f, p] of [...pending]) {
        pending.delete(f);
        if (failing.has(f)) p.reject(new Error('HTTP 404'));
        else p.resolve();
      }
      await settle();
      frame();
    }
  };
  const fetched = () => fetchArtImage.mock.calls.map((c) => c[0].split('/').pop()!);
  const capture = (req = stillReq()) => {
    renderer.snapshots.length = 0;
    const ok = scene.captureStill(req, into());
    return { ok, still: renderer.snapshots[0], drawn: (renderer.snapshots[0]?.art ?? []).map((a) => a.name.slice(4)) };
  };
  type StoreInternals = { artStore: { keep: (files: readonly string[], nowMs: number) => void } };
  const keepCalls = () => {
    const store = (scene as unknown as StoreInternals).artStore;
    const real = store.keep.bind(store);
    const calls: string[][] = [];
    store.keep = (files, nowMs) => {
      calls.push([...files]);
      real(files, nowMs);
    };
    return calls;
  };
  const errorSpy = () => vi.spyOn(console, 'error').mockImplementation(() => {});

  beforeEach(async () => {
    pending = new Map();
    failing = new Set();
    t = 0;
    fetchArtImage = vi.fn((url: string) => new Promise<RgbaImage>((res, rej) => {
      pending.set(url.split('/').pop()!, { resolve: () => res(grey(64, 64)), reject: rej });
    }));
    make({ copyTo: vi.fn() });
    scene.setArtData(ART);
    scene.setOptions({ lines: true, names: true, art: true });
    scene.setView(liveView);
    frame();
    await finishLoads();
  });

  test('setup: the still (Sydney, south) and the live view (Seoul, north) choose different pictures; the live side is loaded', () => {
    const live = scene.artState();
    expect(live.drawn).toEqual(live.wanted);
    expect(live.wanted.length).toBeGreaterThan(0);
    const c = capture();
    expect(c.ok).toBe(true);
    const stillOnly = scene.artState().pinned.filter((f) => !live.wanted.includes(f));
    expect(stillOnly.length).toBeGreaterThan(2);
  });

  test('captureStill wants every picture chosen for the still\'s own conditions; pinned = those files; live state comes back exactly', () => {
    const live = scene.artState();
    const before = fetched().length;
    const c = capture();
    const s = scene.artState();
    expect(s.pinned.length).toBeGreaterThan(0);
    expect(s.pinned.length).toBeLessThanOrEqual(ART_MAX_DRAWN);
    // 정지 화면의 것 가운데 살아 있는 화면에 없던 것은 모두 받기 시작했다(줄에 서 있거나 받는 중)
    const stillOnly = s.pinned.filter((f) => !live.wanted.includes(f));
    const started = fetched().slice(before);
    expect(started.length).toBeGreaterThan(0);
    expect(started.every((f) => stillOnly.includes(f))).toBe(true); // 받기를 시작한 것은 정지 화면만의 것뿐(모두 받아지는 것은 다음 시험)
    // 그린 것은 이미 불러온 것뿐(겹치는 살아 있는 그림)
    expect(c.drawn.every((f) => live.wanted.includes(f))).toBe(true);
    expect({ on: s.on, wanted: s.wanted, drawn: s.drawn }).toEqual({ on: live.on, wanted: live.wanted, drawn: live.drawn });
    const back = renderer.snapshots.at(-1)!;
    expect(back.art.map((a) => a.name.slice(4)).sort()).toEqual([...live.drawn].sort());
  });

  test('pinned files stay queued while live frames run, load, and the next still uploads ALL of them in one call (more than 2)', async () => {
    const live = scene.artState();
    capture();
    const pinned = scene.artState().pinned;
    const stillOnly = pinned.filter((f) => !live.wanted.includes(f));
    expect(stillOnly.length).toBeGreaterThan(2);
    for (let i = 0; i < 5; i++) frame(); // 살아 있는 프레임의 keep 이 붙든 파일을 줄에서 빼지 않는다
    await finishLoads();
    expect(new Set(fetched())).toEqual(new Set([...live.wanted, ...pinned]));
    const c = capture();
    expect(c.drawn.sort()).toEqual([...pinned].sort());
    // 살아 있는 화면은 그대로
    expect(scene.artState().drawn).toEqual(live.drawn);
  });

  test('every keep call — the still, the restore and later live frames — lists live wanted ∪ pinned', async () => {
    const live = scene.artState().wanted;
    const calls = keepCalls();
    capture();
    const pinned = scene.artState().pinned;
    const both = new Set([...live, ...pinned]);
    frame();
    frame();
    await finishLoads(3);
    expect(calls.length).toBeGreaterThan(3);
    for (const c of calls) expect(new Set(c)).toEqual(both);
    // 그림을 끈 살아 있는 프레임(낮과 같은 길)도 붙든 것은 놓지 않는다
    scene.setOptions({ lines: true, names: true, art: false });
    calls.length = 0;
    frame();
    expect(calls.map((c) => new Set(c))).toEqual([new Set(pinned)]);
  });

  test('the pinned list is replaced on every capture, never accumulated', () => {
    const layer = internals().artLayer as unknown as { update: (...a: unknown[]) => { wanted: string[]; drawn: string[] } };
    const real = layer.update.bind(layer);
    const stillWanted: string[][] = [];
    layer.update = (...args: unknown[]) => {
      const out = real(...args);
      if (args[5] === Infinity) stillWanted.push(out.wanted); // 정지 화면의 update
      return out;
    };
    capture();
    const first = scene.artState().pinned;
    expect(first).toEqual(stillWanted[0]);
    capture(stillReq(true, seoul, { azDeg: 90, altDeg: 20, fovDeg: 40 }));
    const second = scene.artState().pinned;
    expect(second).toEqual(stillWanted[1]); // 마지막 정지 화면이 고른 것 그대로(앞의 것과 합치지 않는다)
    expect(first.some((f) => !second.includes(f))).toBe(true); // 앞의 것 가운데 빠진 것이 있다
    expect(second.length).toBeLessThanOrEqual(ART_MAX_DRAWN);
    capture(stillReq(true, seoul, { azDeg: 90, altDeg: 20, fovDeg: 40 }));
    expect(scene.artState().pinned).toEqual(second);
  });

  test('emptied by a capture with art off, by a failed capture and by releaseStillArt()', () => {
    capture();
    expect(scene.artState().pinned.length).toBeGreaterThan(0);
    capture(stillReq(false));
    expect(scene.artState().pinned).toEqual([]);

    capture();
    expect(scene.artState().pinned.length).toBeGreaterThan(0);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    make({ copyTo: () => { throw new Error('copy failed'); } });
    scene.setArtData(ART);
    scene.setOptions({ lines: true, names: true, art: true });
    scene.setView(liveView);
    frame();
    expect(capture().ok).toBe(false);
    expect(scene.artState().pinned).toEqual([]);
    warn.mockRestore();

    make({ copyTo: vi.fn() });
    scene.setArtData(ART);
    scene.setOptions({ lines: true, names: true, art: true });
    scene.setView(liveView);
    frame();
    capture();
    expect(scene.artState().pinned.length).toBeGreaterThan(0);
    scene.releaseStillArt();
    expect(scene.artState().pinned).toEqual([]);
  });

  test('pinned pictures are not released after the idle time; after releaseStillArt() they are, and only live pictures stay', async () => {
    const liveBytes = scene.artState().bytes;
    capture();
    await finishLoads();
    const withPinned = scene.artState().bytes;
    expect(withPinned).toBeGreaterThan(liveBytes);
    t += 11_000;
    frame();
    expect(scene.artState().bytes).toBe(withPinned);
    scene.releaseStillArt();
    frame();
    t += 11_000;
    frame();
    expect(scene.artState().bytes).toBe(liveBytes);
    expect(scene.artState().drawn).toEqual(scene.artState().wanted);
  });

  test('stillArtPinned(file) answers membership in the pinned list', () => {
    capture();
    const pinned = scene.artState().pinned;
    expect(pinned.every((f) => scene.stillArtPinned(f))).toBe(true);
    const other = ART.items.map((i) => i.file).find((f) => !pinned.includes(f))!;
    expect(scene.stillArtPinned(other)).toBe(false);
    scene.releaseStillArt();
    expect(pinned.some((f) => scene.stillArtPinned(f))).toBe(false);
  });

  test('onArtLoaded fires once per successful load of a pinned file; a 404 fires nothing; a retake of loaded files fires nothing', async () => {
    const err = errorSpy();
    const live = scene.artState().wanted;
    capture();
    const pinned = scene.artState().pinned;
    const stillOnly = pinned.filter((f) => !live.includes(f));
    failing.add(stillOnly[0]);
    const loaded: string[] = [];
    scene.onArtLoaded((f) => loaded.push(f));
    await finishLoads();
    expect([...loaded].sort()).toEqual(stillOnly.slice(1).sort());
    loaded.length = 0;
    const n = fetched().length;
    const c = capture();
    await finishLoads();
    expect(loaded).toEqual([]);
    expect(fetched().length).toBe(n); // 404 의 파일도 붙들려 있는 동안은 다시 받지 않는다
    expect(c.drawn.sort()).toEqual(pinned.filter((f) => f !== stillOnly[0]).sort());
    err.mockRestore();
  });

  test('context loss while pinned pictures load, then the real restore path: pinned list and store survive; the next still has all of them', async () => {
    const live = scene.artState();
    capture();
    const pinned = scene.artState().pinned;
    canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    // 잃은 동안 받기가 끝나고, 비교가 다시 찍으려 해도 던지지 않는다
    await finishLoads();
    expect(() => capture()).not.toThrow();
    expect(capture().ok).toBe(false);
    expect(scene.artState().pinned).toEqual(pinned);
    const bytes = scene.artState().bytes;
    expect(bytes).toBeGreaterThan(live.bytes);
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    expect(scene.artState().pinned).toEqual(pinned);
    expect(scene.artState().bytes).toBe(bytes);
    const n = fetched().length;
    const c = capture();
    expect(c.ok).toBe(true);
    expect(c.drawn.sort()).toEqual([...pinned].sort());
    for (let i = 0; i < 20; i++) frame();
    expect(scene.artState().drawn).toEqual(live.drawn); // 살아 있는 그림도 돌아온다
    expect(fetched().length).toBe(n); // 다시 받지 않는다
  });

  test('a still of the live view while live pictures are only partly uploaded: the live side may gain already-loaded pictures, never others; the rest is restored (fix wave B 3)', async () => {
    make({ copyTo: vi.fn() });
    scene.setArtData(ART);
    scene.setOptions({ lines: true, names: true, art: true });
    scene.setView(liveView);
    frame(); // 고르고 받기를 시작한다
    for (let i = 0; i < 30 && pending.size > 0; i++) {
      for (const [f, p] of [...pending]) {
        pending.delete(f);
        p.resolve();
      }
      await settle(); // 프레임 없이 다 받는다(올리기는 프레임마다 둘)
    }
    frame();
    const before = scene.artState();
    expect(before.drawn.length).toBe(2); // 한 프레임에 둘만 올렸다
    expect(before.wanted.length).toBeGreaterThan(2);
    type Layers = { world: { object: THREE.Object3D }; meteors: { object: THREE.Object3D }; lines: { object: THREE.Object3D } };
    const layers = (scene as unknown as { layers: Layers }).layers;
    const vis = () => [layers.world.object.visible, layers.meteors.object.visible, layers.lines.object.visible];
    const visBefore = vis();
    const quat = scene.camera.quaternion.clone();
    const optionsBefore = scene.artState().on;
    const c = capture({ place: seoul, when: night, view: liveView, options: { lines: false, names: false, art: true } });
    expect(c.ok).toBe(true);
    const after = scene.artState();
    // 정지 화면이 함께 올린 텍스처 때문에 살아 있는 쪽이 더 그릴 수 있다(이미 받은 그림이 먼저 보일 뿐)
    expect(after.drawn.length).toBeGreaterThan(before.drawn.length);
    for (const f of before.drawn) expect(after.drawn).toContain(f);
    for (const f of after.drawn) expect(before.wanted).toContain(f); // 살아 있는 쪽이 고르지 않은 그림은 보이지 않는다
    expect(after.wanted).toEqual(before.wanted);
    const back = renderer.snapshots.at(-1)!; // 되돌린 살아 있는 그리기
    expect(back.art.map((a) => a.name.slice(4)).sort()).toEqual([...after.drawn].sort());
    for (const a of back.art) expect(a.gain).toBe(ART_OPACITY * back.starGain);
    expect(scene.camera.quaternion.equals(quat)).toBe(true);
    expect(vis()).toEqual(visBefore);
    expect(scene.artState().on).toBe(optionsBefore);
  });

  test('dispose while pinned pictures load does not throw; late loads are ignored', async () => {
    capture();
    expect(() => scene.dispose()).not.toThrow();
    await finishLoads();
    expect(scene.artState().pinned).toEqual([]);
    expect(scene.artState().bytes).toBe(0);
  });
});
