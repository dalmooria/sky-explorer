import * as THREE from 'three';
import { describe, expect, test, vi } from 'vitest';
import shippedArt from '../../public/data/constellation-art.v1.json';
import { parseArtData, type ArtData } from './art-data';
import { artMesh, placeArt, type ArtPlacement, type Vec3 } from './art-geometry';
import { ART_MAX_DRAWN, ART_OPACITY, ART_RENDER_ORDER, ART_UPLOADS_PER_UPDATE, chooseArt, createArtLayer } from './art-layer';
import type { ArtImage, ArtTextureStore } from './art-textures';
import { createConstellationLines } from './constellation-lines';
import { createMilkyWay } from './milky-way';
import { createStarField } from './star-field';

const DEG = Math.PI / 180;
const shipped = parseArtData(shippedArt);
if (!shipped) throw new Error('shipped constellation-art.v1.json did not parse');
const SHIPPED: ArtData = shipped;

const unit = (raDeg: number, decDeg: number): Vec3 => {
  const ra = raDeg * DEG;
  const dec = decDeg * DEG;
  return [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
};
/** 중심만 쓰는 가짜 자리(chooseArt 는 centre 와 radiusDeg 만 읽는다). */
const fakePlacement = (iau: string, centre: Vec3, radiusDeg = 0): ArtPlacement => ({
  iau,
  file: `${iau.toLowerCase()}.webp`,
  m: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  centre,
  radiusDeg,
  grid: 8,
});

/** 보관소 흉내: ready 에 넣은 그림만 돌려준다. 부른 것을 적는다. */
function fakeStore() {
  const ready = new Map<string, ArtImage>();
  const listeners = new Set<(file: string) => void>();
  const store = {
    want: vi.fn((file: string) => ready.get(file) ?? null),
    keep: vi.fn((_files: readonly string[], _nowMs: number) => {}),
    bytes: vi.fn(() => 0),
    onLoaded: vi.fn((l: (file: string) => void) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    }),
    clear: vi.fn(),
  } satisfies ArtTextureStore;
  const image = (w = 4, h = 4, v = 200): ArtImage => ({ width: w, height: h, data: new Uint8Array(w * h).fill(v) });
  const loadAll = (files: readonly string[]) => {
    for (const f of files) ready.set(f, image());
  };
  return { store, ready, image, loadAll, listeners };
}

const item = (iau: string) => SHIPPED.items.find((i) => i.iau === iau)!;
const placed = (iau: string) => placeArt(item(iau))!;
/** 그 그림의 가운데를 보는 시선. */
const lookAt = (iau: string, fovDeg = 70, aspect = 16 / 9) => ({ centre: placed(iau).centre, fovDeg, aspect });

const meshes = (group: THREE.Group) => group.children as THREE.Mesh[];
const meshOf = (group: THREE.Group, file: string) => meshes(group).find((m) => m.name === `art:${file}`);
const materialOf = (m: THREE.Mesh) => m.material as THREE.ShaderMaterial;
const textureOf = (m: THREE.Mesh) => materialOf(m).uniforms.uMap.value as THREE.DataTexture | null;

describe('chooseArt', () => {
  test('at 1280×720 and a 70° vertical field the reach is 55.0° (half diagonal), not the 35° half height', () => {
    const fov = 70;
    const aspect = 1280 / 720;
    const reach = Math.atan(Math.tan((fov / 2) * DEG) * Math.sqrt(1 + aspect * aspect)) / DEG;
    expect(reach).toBeCloseTo(55.0, 1);
    const centre = unit(0, 0);
    const ps = [
      fakePlacement('Aaa', unit(36, 0)), // 35° 보다 멀지만 55° 안
      fakePlacement('Bbb', unit(54.9, 0)),
      fakePlacement('Ccc', unit(55.2, 0)),
      fakePlacement('Ddd', unit(60, 0), 5.1), // 60 ≤ 5.1 + 55.0
      fakePlacement('Eee', unit(60, 0), 4.8),
    ];
    expect(chooseArt(ps, centre, fov, aspect).map((p) => p.iau)).toEqual(['Aaa', 'Bbb', 'Ddd']);
  });

  test('nearest first, ties in abbreviation order, at most 24', () => {
    const centre = unit(0, 0);
    const ps: ArtPlacement[] = [];
    for (let i = 0; i < 30; i++) ps.push(fakePlacement(`Z${String.fromCharCode(97 + (29 - i) % 26)}${i}`.slice(0, 4), unit(i, 0)));
    ps.push(fakePlacement('Abb', unit(3, 0)), fakePlacement('Aab', unit(-3, 0)));
    const out = chooseArt(ps, centre, 70, 16 / 9);
    expect(out).toHaveLength(ART_MAX_DRAWN);
    expect(ART_MAX_DRAWN).toBe(24);
    const dist = out.map((p) => Math.acos(Math.min(1, p.centre[0])) / DEG);
    for (let i = 1; i < dist.length; i++) expect(dist[i]).toBeGreaterThanOrEqual(dist[i - 1] - 1e-9);
    const at3 = out.filter((p) => Math.abs(Math.acos(Math.min(1, p.centre[0])) / DEG - 3) < 1e-6).map((p) => p.iau);
    expect(at3).toEqual([...at3].sort());
    expect(at3.slice(0, 2)).toEqual(['Aab', 'Abb']);
  });

  test('every chosen picture is within the reach, and every one within the reach is chosen when there are fewer than 24', () => {
    const ps = SHIPPED.items.map(placeArt).filter((p): p is ArtPlacement => p !== null);
    const centre = placed('Tau').centre;
    const out = chooseArt(ps, centre, 30, 1);
    const reach = Math.atan(Math.tan(15 * DEG) * Math.SQRT2) / DEG;
    const ang = (p: ArtPlacement) => Math.acos(Math.min(1, p.centre[0] * centre[0] + p.centre[1] * centre[1] + p.centre[2] * centre[2])) / DEG;
    const expected = ps.filter((p) => ang(p) <= p.radiusDeg + reach);
    expect(expected.length).toBeLessThan(24);
    expect(new Set(out.map((p) => p.iau))).toEqual(new Set(expected.map((p) => p.iau)));
  });
});

describe('chooseArt with the horizon (up vector)', () => {
  // 시선은 적도의 적경 0°, 위(천정)는 북극 쪽. 그림의 가운데가 천정에서 90° + radiusDeg 보다 멀면 통째로 지평선 아래다.
  const centre = unit(0, 0);
  const up = unit(0, 60); // 천정은 시선보다 60° 위
  test('a picture just below the horizon is skipped; one just straddling it is kept; without up nothing changes', () => {
    // 그림 가운데의 적위 d: 천정과의 각 = 60 − d. 반지름 10°: 90 + 10 = 100° → d = −40 이 경계.
    const below = fakePlacement('Bel', unit(0, -40.2), 10); // 100.2° > 100°: 통째로 아래
    const straddle = fakePlacement('Str', unit(0, -39.8), 10); // 99.8°: 위쪽 끝이 지평선 위
    const high = fakePlacement('Hig', unit(0, 10), 10);
    const ps = [below, straddle, high];
    expect(chooseArt(ps, centre, 120, 1, up).map((p) => p.iau)).toEqual(['Hig', 'Str']);
    expect(chooseArt(ps, centre, 120, 1).map((p) => p.iau).sort()).toEqual(['Bel', 'Hig', 'Str']);
  });

  test('inside the 90° ± radius band the mesh vertices decide: all below → skipped, one above → kept', () => {
    // m = 단위 행렬: 꼭짓점 방향은 (u, v, 1). 가운데 (0.5, 0.5, 1), 가장 먼 모서리 (0, 0, 1) 까지 35.26°.
    const l = Math.hypot(0.5, 0.5, 1);
    const p = fakePlacement('Box', [0.5 / l, 0.5 / l, 1 / l], 35.3);
    const n = (x: number, y: number, z: number): Vec3 => { const k = Math.hypot(x, y, z); return [x / k, y / k, z / k]; };
    const allBelow = n(0.45, 0.45, -1); // (1, 1, 1) 에서도 0.9 − 1 < 0. 가운데와 112.2°: 띠(≤ 125.3°) 안
    const oneAbove = n(0.55, 0.55, -1); // (1, 1, 1) 에서 1.1 − 1 > 0
    const look = n(0.5, 0.5, 1);
    expect(chooseArt([p], look, 60, 1, allBelow)).toEqual([]);
    expect(chooseArt([p], look, 60, 1, oneAbove)).toEqual([p]);
  });

  test('pictures below the horizon no longer use up the 24 slots', () => {
    const ps: ArtPlacement[] = [];
    for (let i = 0; i < 20; i++) ps.push(fakePlacement(`B${String(i).padStart(2, '0')}`, unit(i - 10, -35), 2)); // 아래(천정에서 95° 넘게), 시선에서 더 가까움
    for (let i = 0; i < 24; i++) ps.push(fakePlacement(`U${String(i).padStart(2, '0')}`, unit(i * 2 - 24, 40), 2)); // 위
    expect(chooseArt(ps, centre, 120, 2).filter((p) => p.iau.startsWith('B'))).toHaveLength(20); // up 없이는 아래 것이 칸을 차지한다
    const out = chooseArt(ps, centre, 120, 2, up);
    expect(out).toHaveLength(24);
    expect(out.every((p) => p.iau.startsWith('U'))).toBe(true);
  });
});

describe('ArtLayer: what is loaded and drawn', () => {
  test('off, or no data: nothing is wanted, the layer is hidden, keep still releases idle pictures (pinned only)', () => {
    const { store } = fakeStore();
    const layer = createArtLayer({ store, radius: 1000 });
    expect(layer.update(lookAt('Tau'), true, 1, 0)).toEqual({ wanted: [], drawn: [] }); // 자료 없음
    expect(layer.group.visible).toBe(false);
    layer.setData(SHIPPED);
    expect(layer.update(lookAt('Tau'), false, 1, 10, ['gemini.webp'])).toEqual({ wanted: [], drawn: [] });
    expect(store.want).not.toHaveBeenCalled();
    expect(layer.group.visible).toBe(false);
    expect(store.keep.mock.calls).toEqual([[[], 0], [['gemini.webp'], 10]]);
    layer.setData(null);
    expect(layer.update(lookAt('Tau'), true, 1, 20)).toEqual({ wanted: [], drawn: [] });
    expect(store.want).not.toHaveBeenCalled();
    expect(layer.group.visible).toBe(false);
  });

  test('on: wants exactly the chosen pictures; only loaded ones are visible; keep gets wanted ∪ pinned once per update', () => {
    const { store, ready, image } = fakeStore();
    const layer = createArtLayer({ store, radius: 1000 });
    layer.setData(SHIPPED);
    const view = lookAt('Tau');
    const ps = SHIPPED.items.map(placeArt).filter((p): p is ArtPlacement => p !== null);
    const chosen = chooseArt(ps, view.centre, view.fovDeg, view.aspect).map((p) => p.file);
    expect(chosen[0]).toBe('taurus.webp');
    const first = layer.update(view, true, 1, 0, ['leo.webp']);
    expect(first.wanted).toEqual(chosen);
    expect(first.drawn).toEqual([]);
    expect(store.want.mock.calls.map((c) => c[0])).toEqual(chosen);
    expect(store.keep).toHaveBeenCalledTimes(1);
    expect(new Set(store.keep.mock.calls[0][0])).toEqual(new Set([...chosen, 'leo.webp']));
    expect(layer.group.visible).toBe(false);
    for (const m of meshes(layer.group)) expect(m.visible).toBe(false);

    ready.set('taurus.webp', image());
    const second = layer.update(view, true, 1, 16);
    expect(second.drawn).toEqual(['taurus.webp']);
    expect(layer.group.visible).toBe(true);
    const visible = meshes(layer.group).filter((m) => m.visible).map((m) => m.name);
    expect(visible).toEqual(['art:taurus.webp']);
    expect(store.keep).toHaveBeenCalledTimes(2);
  });

  test('a picture that leaves the view drops out of keep and its mesh is hidden; its mesh is kept for later', () => {
    const { store, loadAll } = fakeStore();
    const layer = createArtLayer({ store, radius: 1000 });
    layer.setData(SHIPPED);
    loadAll(SHIPPED.items.map((i) => i.file));
    for (let i = 0; i < 20; i++) layer.update(lookAt('Tau', 20, 1), true, 1, i);
    expect(meshOf(layer.group, 'taurus.webp')!.visible).toBe(true);
    const mesh = meshOf(layer.group, 'taurus.webp')!;
    const far = layer.update(lookAt('Cru', 20, 1), true, 1, 100);
    expect(far.wanted).not.toContain('taurus.webp');
    expect(store.keep.mock.calls.at(-1)![0]).not.toContain('taurus.webp');
    expect(mesh.visible).toBe(false);
    for (let i = 0; i < 20; i++) layer.update(lookAt('Tau', 20, 1), true, 1, 200 + i);
    expect(meshOf(layer.group, 'taurus.webp')).toBe(mesh);
    expect(mesh.geometry).toBe(meshOf(layer.group, 'taurus.webp')!.geometry);
  });

  test('gain 0 hides the layer and loads nothing', () => {
    const { store, loadAll } = fakeStore();
    const layer = createArtLayer({ store, radius: 1000 });
    layer.setData(SHIPPED);
    loadAll(SHIPPED.items.map((i) => i.file));
    for (let i = 0; i < 20; i++) layer.update(lookAt('Tau'), true, 1, i);
    expect(layer.group.visible).toBe(true);
    store.want.mockClear();
    expect(layer.update(lookAt('Tau'), true, 0, 50)).toEqual({ wanted: [], drawn: [] });
    expect(layer.group.visible).toBe(false);
    expect(store.want).not.toHaveBeenCalled();
    expect(store.keep.mock.calls.at(-1)).toEqual([[], 50]);
  });

  test('the gain uniform is ART_OPACITY × gain', () => {
    const { store, loadAll } = fakeStore();
    const layer = createArtLayer({ store, radius: 1000 });
    layer.setData(SHIPPED);
    loadAll(['taurus.webp']);
    layer.update(lookAt('Tau'), true, 0.6, 0);
    const m = meshOf(layer.group, 'taurus.webp')!;
    expect(ART_OPACITY).toBe(0.35);
    expect(materialOf(m).uniforms.uGain.value).toBe(ART_OPACITY * 0.6);
  });

  test('at most two new textures per update; the rest stay hidden until a later update', () => {
    const { store, loadAll } = fakeStore();
    const layer = createArtLayer({ store, radius: 1000 });
    layer.setData(SHIPPED);
    loadAll(SHIPPED.items.map((i) => i.file));
    const view = lookAt('Tau', 90, 2);
    expect(ART_UPLOADS_PER_UPDATE).toBe(2);
    const counts: number[] = [];
    let wanted = 0;
    for (let i = 0; i < 15; i++) {
      const r = layer.update(view, true, 1, i);
      wanted = r.wanted.length;
      counts.push(r.drawn.length);
    }
    expect(wanted).toBeGreaterThan(4);
    expect(counts.slice(0, 3)).toEqual([2, 4, 6].map((n) => Math.min(n, wanted)));
    expect(counts.at(-1)).toBe(wanted);
    for (const m of meshes(layer.group)) if (m.visible) expect(textureOf(m)).not.toBeNull();
  });

  test('maxUploads caps new textures for that call (0 creates none, default 2)', () => {
    const { store, loadAll } = fakeStore();
    const layer = createArtLayer({ store, radius: 1000 });
    layer.setData(SHIPPED);
    loadAll(SHIPPED.items.map((i) => i.file));
    const view = lookAt('Tau', 90, 2);
    expect(layer.update(view, true, 1, 0, [], 0).drawn).toHaveLength(0);
    expect(layer.update(view, true, 1, 1, [], 0).drawn).toHaveLength(0);
    expect(layer.update(view, true, 1, 2).drawn).toHaveLength(2);
    expect(layer.update(view, true, 1, 3, [], 3).drawn).toHaveLength(5);
  });

  test('the layer passes the view\'s up vector to the choice', () => {
    const { store } = fakeStore();
    const layer = createArtLayer({ store, radius: 1000 });
    layer.setData(SHIPPED);
    const view = lookAt('Tau', 120, 2);
    const without = layer.update(view, true, 1, 0).wanted;
    // 위가 황소자리의 반대쪽이면 황소자리는 통째로 지평선 아래다
    const c = placed('Tau').centre;
    const withUp = layer.update({ ...view, up: [-c[0], -c[1], -c[2]] }, true, 1, 1).wanted;
    expect(without).toContain('taurus.webp');
    expect(withUp).not.toContain('taurus.webp');
  });

  test('never more than 24 meshes drawn', () => {
    const { store, loadAll } = fakeStore();
    const layer = createArtLayer({ store, radius: 1000 });
    layer.setData(SHIPPED);
    loadAll(SHIPPED.items.map((i) => i.file));
    let r = { wanted: [] as string[], drawn: [] as string[] };
    for (let i = 0; i < 30; i++) r = layer.update(lookAt('Tau', 120, 2.5), true, 1, i);
    expect(r.wanted).toHaveLength(24);
    expect(r.drawn).toHaveLength(24);
    expect(meshes(layer.group).filter((m) => m.visible)).toHaveLength(24);
  });

  test('an evicted picture has its texture disposed and its mesh hidden', () => {
    const { store, ready, loadAll } = fakeStore();
    const layer = createArtLayer({ store, radius: 1000 });
    layer.setData(SHIPPED);
    loadAll(['taurus.webp']);
    layer.update(lookAt('Tau'), true, 1, 0);
    const m = meshOf(layer.group, 'taurus.webp')!;
    const tex = textureOf(m)!;
    const disposed = vi.fn();
    tex.addEventListener('dispose', disposed);
    ready.delete('taurus.webp');
    layer.evicted('taurus.webp');
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(textureOf(m)).toBeNull();
    expect(m.visible).toBe(false);
    expect(layer.update(lookAt('Tau'), true, 1, 1).drawn).not.toContain('taurus.webp');
  });

  test('onLoaded forwards the store listener', () => {
    const { store, listeners } = fakeStore();
    const layer = createArtLayer({ store, radius: 1000 });
    const seen: string[] = [];
    const off = layer.onLoaded((f) => seen.push(f));
    for (const l of listeners) l('taurus.webp');
    off();
    expect(listeners.size).toBe(0);
    expect(seen).toEqual(['taurus.webp']);
  });
});

describe('ArtLayer: material, shader and texture', () => {
  const setup = () => {
    const { store, ready } = fakeStore();
    const layer = createArtLayer({ store, radius: 1000 });
    layer.setData(SHIPPED);
    ready.set('taurus.webp', { width: 2, height: 2, data: new Uint8Array([255, 0, 0, 0]) }); // 왼쪽 위만 밝다
    layer.update(lookAt('Tau'), true, 1, 0);
    const m = meshOf(layer.group, 'taurus.webp')!;
    return { layer, m, mat: materialOf(m), tex: textureOf(m)! };
  };

  test('additive, depth test on, depth write off, transparent, front side; same radius as stars and lines', () => {
    const { m, mat } = setup();
    expect(mat).toBeInstanceOf(THREE.ShaderMaterial);
    expect(mat.blending).toBe(THREE.AdditiveBlending);
    expect(mat.depthTest).toBe(true);
    expect(mat.depthWrite).toBe(false);
    expect(mat.transparent).toBe(true);
    expect(mat.side).toBe(THREE.FrontSide);
    expect(mat.uniforms.uRadius.value).toBe(1000);
    expect(m.frustumCulled).toBe(false);
  });

  test('renderOrder lies between the Milky Way and the constellation lines (and below the stars)', () => {
    const { m } = setup();
    const mw = createMilkyWay(1500);
    const lines = createConstellationLines({ byHip: new Map(), constellations: [] }, 1000);
    const stars = createStarField([], 1000);
    expect(m.renderOrder).toBe(ART_RENDER_ORDER);
    expect(m.renderOrder).toBeGreaterThan(mw.object.renderOrder);
    expect(m.renderOrder).toBeLessThan(lines.object.renderOrder);
    expect(m.renderOrder).toBeLessThan(stars.object.renderOrder);
    mw.dispose();
    lines.dispose();
    stars.dispose();
  });

  test('fragment shader reads only R of the texture and adds vec3(r) × uGain; below the horizon is discarded like the other sky layers', () => {
    const { mat } = setup();
    const frag = mat.fragmentShader.replace(/\s+/g, ' ');
    const vert = mat.vertexShader.replace(/\s+/g, ' ');
    expect(frag).toContain('float g = texture2D(uMap, vUv).r;');
    expect(frag).toContain('gl_FragColor = vec4(vec3(g) * uGain, 1.0);');
    expect(frag).toContain('if (vUp < 0.0) discard;');
    expect(frag).not.toMatch(/\.(g|b|a|rgb|rgba)\b/);
    // 별·선과 같은 꼴: 월드 좌표의 y 를 넘긴다.
    expect(vert).toContain('vec4 world = modelMatrix * vec4(position * uRadius, 1.0);');
    expect(vert).toContain('vUp = world.y;');
  });

  test('texture: R8 unsigned byte, no colour space, no flipY, mipmaps, linear filters, clamped, alignment 1', () => {
    const { tex } = setup();
    expect(tex).toBeInstanceOf(THREE.DataTexture);
    expect(tex.format).toBe(THREE.RedFormat);
    expect(tex.type).toBe(THREE.UnsignedByteType);
    expect(tex.colorSpace).toBe(THREE.NoColorSpace);
    expect(tex.flipY).toBe(false);
    expect(tex.generateMipmaps).toBe(true);
    expect(tex.minFilter).toBe(THREE.LinearMipmapLinearFilter);
    expect(tex.magFilter).toBe(THREE.LinearFilter);
    expect(tex.wrapS).toBe(THREE.ClampToEdgeWrapping);
    expect(tex.wrapT).toBe(THREE.ClampToEdgeWrapping);
    expect(tex.unpackAlignment).toBe(1);
    expect(tex.version).toBeGreaterThan(0); // needsUpdate
  });

  test('the top row of the picture lands on the v = 0 vertex (2×2 picture, top-left bright)', () => {
    const { m, tex } = setup();
    const uv = m.geometry.getAttribute('uv');
    // 첫 꼭짓점은 그림의 왼쪽 위(u = 0, v = 0)
    expect([uv.getX(0), uv.getY(0)]).toEqual([0, 0]);
    // flipY = false 인 DataTexture: data 의 첫 줄이 텍스처 좌표 t = 0 에 온다(three/WebGL 의 약속).
    const img = tex.image as { data: Uint8Array; width: number; height: number };
    const sample = (s: number, t: number) => img.data[Math.min(img.height - 1, Math.floor(t * img.height)) * img.width + Math.min(img.width - 1, Math.floor(s * img.width))];
    expect(tex.flipY).toBe(false);
    expect(sample(uv.getX(0), uv.getY(0))).toBe(255);
    // 마지막 꼭짓점은 오른쪽 아래: 어둡다
    const last = uv.count - 1;
    expect([uv.getX(last), uv.getY(last)]).toEqual([1, 1]);
    expect(sample(uv.getX(last) - 1e-6, uv.getY(last) - 1e-6)).toBe(0);
  });

  test('geometry is the real artMesh output', () => {
    const { m } = setup();
    const ref = artMesh(placed('Tau'));
    expect(Array.from(m.geometry.getAttribute('position').array)).toEqual(Array.from(ref.positions));
    expect(Array.from(m.geometry.getAttribute('uv').array)).toEqual(Array.from(ref.uvs));
    expect(Array.from(m.geometry.getIndex()!.array)).toEqual(Array.from(ref.indices));
  });

  test("front side is seen from the centre of the sky by three's own convention (raycast from the origin, rotated group)", () => {
    const { store, loadAll } = fakeStore();
    loadAll(SHIPPED.items.map((i) => i.file));
    for (const iau of ['Tau', 'Gem', 'CMa', 'UMa', 'Cru']) {
      const layer = createArtLayer({ store, radius: 1000 });
      layer.setData(SHIPPED);
      for (let i = 0; i < 3; i++) layer.update(lookAt(iau, 20, 1), true, 1, i);
      const group = new THREE.Group();
      group.rotation.set(0.3, 1.1, -0.4); // 하늘의 회전(행렬식 +1)
      group.add(layer.group);
      group.updateMatrixWorld(true);
      const m = meshOf(layer.group, item(iau).file)!;
      const dir = new THREE.Vector3(...placed(iau).centre).applyMatrix4(group.matrixWorld).normalize();
      const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 0), dir);
      expect(ray.intersectObject(m, false).length, iau).toBeGreaterThan(0);
      materialOf(m).side = THREE.BackSide;
      expect(ray.intersectObject(m, false).length, iau).toBe(0);
      materialOf(m).side = THREE.FrontSide;
      layer.dispose();
    }
  });
});

describe('ArtLayer: restore and dispose', () => {
  test('restore drops the old textures and rebuilds them from the store images (no new download)', () => {
    const { store, loadAll } = fakeStore();
    const layer = createArtLayer({ store, radius: 1000 });
    layer.setData(SHIPPED);
    loadAll(['taurus.webp', 'aries.webp', 'auriga.webp']);
    for (let i = 0; i < 5; i++) layer.update(lookAt('Tau'), true, 1, i);
    const m = meshOf(layer.group, 'taurus.webp')!;
    const old = textureOf(m)!;
    const disposed = vi.fn();
    old.addEventListener('dispose', disposed);
    const geometry = m.geometry;
    layer.restore();
    expect(textureOf(m)).toBeNull();
    expect(m.visible).toBe(false);
    expect(disposed).not.toHaveBeenCalled(); // 잃은 컨텍스트의 객체는 지우지 않는다
    for (let i = 0; i < 5; i++) layer.update(lookAt('Tau'), true, 1, 10 + i);
    const fresh = textureOf(m)!;
    expect(fresh).not.toBe(old);
    expect((fresh.image as { data: Uint8Array }).data).toBe((old.image as { data: Uint8Array }).data);
    expect(m.geometry).toBe(geometry);
    expect(m.visible).toBe(true);
  });

  test('dispose releases every geometry, material and texture', () => {
    const { store, loadAll } = fakeStore();
    const layer = createArtLayer({ store, radius: 1000 });
    layer.setData(SHIPPED);
    loadAll(SHIPPED.items.map((i) => i.file));
    for (let i = 0; i < 10; i++) layer.update(lookAt('Tau'), true, 1, i);
    const all = [...meshes(layer.group)];
    expect(all.length).toBeGreaterThan(2);
    const counts = { geometry: 0, material: 0, texture: 0 };
    let textures = 0;
    for (const m of all) {
      m.geometry.addEventListener('dispose', () => counts.geometry++);
      materialOf(m).addEventListener('dispose', () => counts.material++);
      const t = textureOf(m);
      if (t) {
        textures++;
        t.addEventListener('dispose', () => counts.texture++);
      }
    }
    layer.dispose();
    expect(counts).toEqual({ geometry: all.length, material: all.length, texture: textures });
    expect(layer.group.children).toHaveLength(0);
  });

  test('new data replaces the old meshes and disposes them', () => {
    const { store, loadAll } = fakeStore();
    const layer = createArtLayer({ store, radius: 1000 });
    layer.setData(SHIPPED);
    loadAll(['taurus.webp']);
    layer.update(lookAt('Tau'), true, 1, 0);
    const m = meshOf(layer.group, 'taurus.webp')!;
    const disposed = vi.fn();
    m.geometry.addEventListener('dispose', disposed);
    layer.setData({ items: [item('Gem')], excludedCount: 0 });
    expect(disposed).toHaveBeenCalled();
    expect(meshOf(layer.group, 'taurus.webp')).toBeUndefined();
    expect(layer.update(lookAt('Tau'), true, 1, 1).wanted).toEqual(['gemini.webp']);
  });
});
