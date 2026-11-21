import * as THREE from 'three';
import type { ArtData } from './art-data';
import { artMesh, placeArt, type ArtPlacement, type Vec3 } from './art-geometry';
import type { ArtImage, ArtTextureStore } from './art-textures';

/**
 * 하늘의 별자리 그림 층: 그림 한 장이 메시 하나(그리기 호출 한 번). 꼭짓점은 J2000 단위 벡터라서
 * 별·선과 같은 무리(skyGroup)에 넣으면 하늘과 함께 돈다. 그림은 J2000 에 고정한다(고유운동 없음).
 * 가산 혼합으로 더하기만 해서 별을 가리지 않는다. 받기·보관은 보관소(art-textures)가, GPU 텍스처는 여기서 맡는다.
 */

/** 이 앱이 정한 값. 출처 없음, 사용자 확인 필요. */
export const ART_OPACITY = 0.35;
export const ART_MAX_DRAWN = 24;
/** 한 번의 update 에서 새로 만드는 텍스처의 수. 나머지는 다음 프레임에. */
export const ART_UPLOADS_PER_UPDATE = 2;
/** 은하수(−1)와 별자리 선(0) 사이. 별은 1. */
export const ART_RENDER_ORDER = -0.5;

const DEG = Math.PI / 180;

const angleDeg = (a: Vec3, b: Vec3): number => {
  const cx = a[1] * b[2] - a[2] * b[1];
  const cy = a[2] * b[0] - a[0] * b[2];
  const cz = a[0] * b[1] - a[1] * b[0];
  return Math.atan2(Math.hypot(cx, cy, cz), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / DEG;
};

/**
 * 그림의 어느 꼭짓점이라도 지평선 위(up · dir ≥ 0)에 있는가. 그려지는 메시는 꼭짓점 사이의 평면 삼각형이라
 * 가장 높은 점은 언제나 꼭짓점이다(artMesh 와 같은 격자 (grid + 1)², 같은 식 m · (u, v, 1); 정규화는 부호를 바꾸지 않는다).
 * 가운데가 천정에서 90° − radiusDeg 안이면 통째로 위, 90° + radiusDeg 밖이면 통째로 아래라 격자를 보지 않는다.
 */
function reachesAboveHorizon(p: ArtPlacement, up: Vec3): boolean {
  const a = angleDeg(p.centre, up);
  if (a <= 90 - p.radiusDeg) return true;
  if (a > 90 + p.radiusDeg) return false;
  const m = p.m;
  const n = p.grid;
  for (let j = 0; j <= n; j++) {
    const v = j / n;
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const x = m[0] * u + m[1] * v + m[2];
      const y = m[3] * u + m[4] * v + m[5];
      const z = m[6] * u + m[7] * v + m[8];
      if (x * up[0] + y * up[1] + z * up[2] >= 0) return true;
    }
  }
  return false;
}

/**
 * 화면에 걸칠 수 있는 그림을 가까운 순으로 고른다. centre 는 J2000 단위 벡터(장면의 시선 방향에 하늘 회전의 역을 곱한 것).
 * 범위: 각거리 ≤ radiusDeg + atan(tan(세로 시야각 ÷ 2) × √(1 + aspect²)). 같은 거리면 약어의 순서. ART_MAX_DRAWN 장까지.
 * up(천정의 J2000 단위 벡터, 하늘 회전의 전치 · (0, 1, 0))을 주면 통째로 지평선 아래인 그림은 고르지 않는다:
 * 천정과의 각 > 90° + radiusDeg 이면 빼고, 그 띠 안이면 메시의 꼭짓점이 하나도 지평선 위에 없을 때 뺀다.
 */
export function chooseArt(placements: readonly ArtPlacement[], centre: Vec3, fovDeg: number, aspect: number, up?: Vec3): ArtPlacement[] {
  const reach = Math.atan(Math.tan((fovDeg / 2) * DEG) * Math.sqrt(1 + aspect * aspect)) / DEG;
  const near: { p: ArtPlacement; d: number }[] = [];
  for (const p of placements) {
    if (up && !reachesAboveHorizon(p, up)) continue; // 통째로 지평선 아래
    const d = angleDeg(p.centre, centre);
    if (d <= p.radiusDeg + reach) near.push({ p, d });
  }
  near.sort((a, b) => a.d - b.d || (a.p.iau < b.p.iau ? -1 : a.p.iau > b.p.iau ? 1 : 0));
  return near.slice(0, ART_MAX_DRAWN).map((n) => n.p);
}

const VERTEX = /* glsl */ `
uniform float uRadius;
varying vec2 vUv;
varying float vUp;
void main() {
  vUv = uv;
  vec4 world = modelMatrix * vec4(position * uRadius, 1.0);
  vUp = world.y;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uMap;
uniform float uGain;
varying vec2 vUv;
varying float vUp;
void main() {
  if (vUp < 0.0) discard; // 지평선 아래
  float g = texture2D(uMap, vUv).r;
  gl_FragColor = vec4(vec3(g) * uGain, 1.0);
}
`;

export interface ArtView {
  centre: Vec3;
  fovDeg: number;
  aspect: number;
  /** 천정의 J2000 단위 벡터. 있으면 통째로 지평선 아래인 그림을 고르지 않는다. */
  up?: Vec3;
}

export interface ArtFrame {
  /** 고른 그림(가까운 순). */
  wanted: string[];
  /** 이번에 실제로 그린 그림(텍스처가 있는 것). */
  drawn: string[];
}

export interface ArtLayer {
  readonly group: THREE.Group;
  setData(data: ArtData | null): void;
  /** 한 프레임. pinned 는 붙들어 둔 파일(정지 화면이 쓴 것): 보관소가 놓지 않게 keep 에 함께 넣는다. */
  /** maxUploads: 이 호출에서 새로 만드는 텍스처의 상한(기본 ART_UPLOADS_PER_UPDATE). */
  update(view: ArtView, on: boolean, gain: number, nowMs: number, pinned?: readonly string[], maxUploads?: number): ArtFrame;
  onLoaded(listener: (file: string) => void): () => void;
  /** 보관소가 그 그림을 놓았다: 텍스처를 해제하고 메시를 숨긴다. */
  evicted(file: string): void;
  /** WebGL 컨텍스트를 되찾은 뒤: 옛 텍스처를 버리고(옛 컨텍스트의 것이라 dispose 하지 않는다) 다음 update 들에서 보관소의 그림으로 다시 만든다. */
  restore(): void;
  /** 지금 자료에서 그 약어의 자리(디버그용). */
  placement(iau: string): ArtPlacement | null;
  dispose(): void;
}

interface Entry {
  placement: ArtPlacement;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null;
  texture: THREE.DataTexture | null;
}

function makeTexture(img: ArtImage): THREE.DataTexture {
  const t = new THREE.DataTexture(img.data, img.width, img.height, THREE.RedFormat, THREE.UnsignedByteType);
  // 그림의 첫 줄(맨 위)이 data 의 첫 줄이고, 메시의 uv 는 v = 0 이 맨 위다. flipY = false 면 data 의 첫 줄이 v = 0 에 와서 뒤집을 일이 없다.
  t.flipY = false;
  t.colorSpace = THREE.NoColorSpace; // 셰이더가 값을 그대로 쓴다
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

function makeMesh(p: ArtPlacement, radius: number): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const { positions, uvs, indices } = artMesh(p);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: null },
      uGain: { value: 0 },
      uRadius: { value: radius },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    blending: THREE.AdditiveBlending,
    depthTest: true,
    depthWrite: false,
    transparent: true,
    side: THREE.FrontSide, // artMesh 가 안쪽에서 앞면이 되게 감았다
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `art:${p.file}`;
  mesh.frustumCulled = false; // 위치는 셰이더에서 반지름을 곱해 정한다
  mesh.renderOrder = ART_RENDER_ORDER;
  mesh.visible = false;
  return mesh;
}

export function createArtLayer(deps: { store: ArtTextureStore; radius: number }): ArtLayer {
  const { store, radius } = deps;
  const group = new THREE.Group();
  group.name = 'constellation-art';
  group.visible = false;
  let placements: ArtPlacement[] = [];
  const entries = new Map<string, Entry>();

  const dropTexture = (e: Entry, dispose: boolean): void => {
    if (e.texture && dispose) e.texture.dispose();
    e.texture = null;
    if (e.mesh) {
      e.mesh.material.uniforms.uMap.value = null;
      e.mesh.visible = false;
    }
  };

  const clearEntries = (): void => {
    for (const e of entries.values()) {
      dropTexture(e, true);
      if (e.mesh) {
        group.remove(e.mesh);
        e.mesh.geometry.dispose();
        e.mesh.material.dispose();
      }
    }
    entries.clear();
  };

  const hideAll = (): void => {
    for (const e of entries.values()) if (e.mesh) e.mesh.visible = false;
    group.visible = false;
  };

  return {
    group,
    setData(data) {
      clearEntries();
      placements = [];
      if (!data) return;
      for (const item of data.items) {
        const p = placeArt(item);
        if (!p) continue;
        placements.push(p);
        entries.set(p.file, { placement: p, mesh: null, texture: null });
      }
    },
    update(view, on, gain, nowMs, pinned = [], maxUploads = ART_UPLOADS_PER_UPDATE) {
      if (!on || placements.length === 0 || !(gain > 0)) {
        hideAll();
        store.keep([...pinned], nowMs);
        return { wanted: [], drawn: [] };
      }
      const chosen = chooseArt(placements, view.centre, view.fovDeg, view.aspect, view.up);
      const wanted = chosen.map((p) => p.file);
      const chosenSet = new Set(wanted);
      for (const e of entries.values()) if (e.mesh && !chosenSet.has(e.placement.file)) e.mesh.visible = false;
      let made = 0;
      const drawn: string[] = [];
      for (const p of chosen) {
        const e = entries.get(p.file)!;
        if (!e.mesh) {
          e.mesh = makeMesh(p, radius); // 기하는 처음 고를 때 한 번 만들고 둔다
          group.add(e.mesh);
        }
        const img = store.want(p.file);
        if (!e.texture && img && made < maxUploads) {
          e.texture = makeTexture(img);
          e.mesh.material.uniforms.uMap.value = e.texture;
          made++;
        }
        e.mesh.material.uniforms.uGain.value = ART_OPACITY * gain;
        e.mesh.visible = e.texture !== null;
        if (e.texture) drawn.push(p.file);
      }
      store.keep([...new Set([...wanted, ...pinned])], nowMs);
      group.visible = drawn.length > 0;
      return { wanted, drawn };
    },
    onLoaded: (listener) => store.onLoaded(listener),
    evicted(file) {
      const e = entries.get(file);
      if (e) dropTexture(e, true);
    },
    restore() {
      for (const e of entries.values()) dropTexture(e, false);
      group.visible = false;
    },
    placement: (iau) => placements.find((p) => p.iau === iau) ?? null,
    dispose() {
      clearEntries();
      placements = [];
      group.visible = false;
    },
  };
}
