import * as THREE from 'three';
import type { Star } from '../data/load';
import { bvToRgb } from './star-color';
import { coreDiameterCss, glowRadiusCss, starVectors } from './star-field';

/**
 * 반짝이는 별(글린트): 계산이 아닌 연출이다. 평균 5초에 한 번(시작과 시작 사이가 지수 분포) 지금 화면 안에 보이는
 * 밝은 별 하나에 네 갈래 빛(가로·세로 가는 줄기)이 0.7초 동안 커졌다 작아진다. 별의 실제 밝기나 자리는 바꾸지 않는다.
 * 사각형 하나(삼각형 2개)를 하늘 묶음(skyGroup, J2000 좌표) 안에 두어 흘려보내기 중에도 별에 붙어 있고,
 * 반짝이는 동안만 보인다(그리기 호출 0 또는 1번).
 */

export const GLINT_MEAN_INTERVAL_SEC = 5;
export const GLINT_DURATION_SEC = 0.7;
/** 이 등급보다 밝은 별만 반짝인다. */
export const GLINT_MAX_MAG = 2.5;
/** 가장 클 때의 폭: 화면에서 별의 점(몸 + 빛무리)의 이 배수. */
const SIZE_TIMES_POINT = 3;

type Vec3 = [number, number, number];

/** 반짝일 수 있는 밝은 별(J2000 방향과 고유운동, 색, 화면에서의 점 지름). */
export interface GlintStar {
  dir: Vec3;
  pm: Vec3;
  color: Vec3;
  mag: number;
  /** 별의 점(몸 + 양쪽 빛무리)의 지름(CSS 픽셀). 별 층의 셰이더와 같은 식. */
  pointCss: number;
}

/** 지금 반짝일 수 있는 별 하나: 하늘 묶음 좌표의 단위 방향, 색, 점의 지름(CSS 픽셀). */
export interface GlintCandidate {
  dir: Vec3;
  color: Vec3;
  pointCss: number;
}

/** 반짝임을 시작할 때 한 번 묻는 것. */
export interface GlintFrame {
  candidates: readonly GlintCandidate[];
  /** 화면 가운데에서 CSS 픽셀 하나가 덮는 각(라디안). */
  radPerCssPx: number;
  /** 장면의 위(+Y)를 하늘 묶음 좌표로 옮긴 단위 벡터: 세로 줄기가 화면의 세로를 따른다. */
  up: Vec3;
}

/** 별 목록에서 2.5등급보다 밝은 별만 골라 둔다(처음 한 번). glowScale 은 품질의 빛무리 배율(별 층과 같은 값). */
export function brightGlintStars(stars: readonly Star[], glowScale: number): GlintStar[] {
  const out: GlintStar[] = [];
  for (const s of stars) {
    if (!(s.mag < GLINT_MAX_MAG)) continue;
    const { dir, pm } = starVectors(s);
    out.push({ dir, pm, color: bvToRgb(s.ci), mag: s.mag, pointCss: coreDiameterCss(s.mag) + 2 * glowRadiusCss(s.mag, glowScale) });
  }
  return out;
}

const scratch = new THREE.Vector3();

/**
 * 지금 화면 안에 보이고 지평선 위에 있는 밝은 별. years 는 J2000 부터의 해(고유운동), matrix 는 하늘 묶음의 회전,
 * camera 는 원점의 카메라(행렬이 맞춰져 있어야 한다). 돌려주는 방향은 하늘 묶음 좌표(별 층과 같은 식).
 */
export function visibleGlintCandidates(stars: readonly GlintStar[], years: number, matrix: THREE.Matrix4, camera: THREE.Camera): GlintCandidate[] {
  const out: GlintCandidate[] = [];
  for (const s of stars) {
    const x = s.dir[0] + s.pm[0] * years;
    const y = s.dir[1] + s.pm[1] * years;
    const z = s.dir[2] + s.pm[2] * years;
    const len = Math.hypot(x, y, z);
    const dir: Vec3 = [x / len, y / len, z / len];
    scratch.set(dir[0], dir[1], dir[2]).applyMatrix4(matrix);
    if (scratch.y <= 0) continue; // 지평선 아래
    if (scratch.clone().applyMatrix4(camera.matrixWorldInverse).z >= 0) continue; // 카메라 뒤
    scratch.project(camera);
    if (Math.abs(scratch.x) > 1 || Math.abs(scratch.y) > 1) continue; // 화면 밖
    out.push({ dir, color: s.color, pointCss: s.pointCss });
  }
  return out;
}

const VERTEX = /* glsl */ `
attribute vec2 aUv;
varying vec2 vUv;
varying float vUp;
void main() {
  vUv = aUv;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vUp = world.y;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const FRAGMENT = /* glsl */ `
uniform float uAlpha;
uniform vec3 uColor;
varying vec2 vUv; // −1 ~ 1, 가운데가 별
varying float vUp;
void main() {
  if (vUp < 0.0) discard; // 지평선 아래
  float ax = abs(vUv.x);
  float ay = abs(vUv.y);
  // 가로·세로 가는 줄기(끝으로 갈수록 흐려진다)와 가운데의 작은 빛
  float rays = (1.0 - ax) * exp(-ay * 22.0) + (1.0 - ay) * exp(-ax * 22.0);
  float core = exp(-(ax * ax + ay * ay) * 40.0);
  float a = clamp(rays + core, 0.0, 1.0) * uAlpha;
  gl_FragColor = vec4(uColor, a);
}
`;

interface Flash {
  start: number;
  centre: THREE.Vector3;
  across: THREE.Vector3;
  upward: THREE.Vector3;
  /** 가장 클 때의 반폭(장면 단위). */
  half: number;
}

export interface Glints {
  /** 하늘 묶음(skyGroup)에 넣는다. */
  readonly object: THREE.Mesh;
  /** 지금까지 보여 준 반짝임의 수. */
  readonly started: number;
  /**
   * 매 프레임 부른다. nowSec 는 그리기 시계(초), enabled 는 켜짐 여부(별똥별과 같은 조건), gain 은 별이 보이는 정도
   * (0 이면 새로 시작하지 않는다). frame 은 반짝임을 시작할 때만 부른다(그때 화면 안의 밝은 별을 고른다).
   */
  update(nowSec: number, enabled: boolean, gain: number, frame: () => GlintFrame): void;
  dispose(): void;
}

export function createGlints(radius: number, random: () => number = Math.random): Glints {
  const positions = new Float32Array(4 * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aUv', new THREE.BufferAttribute(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), 2));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  const material = new THREE.ShaderMaterial({
    uniforms: { uAlpha: { value: 0 }, uColor: { value: new THREE.Color(1, 1, 1) } },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const object = new THREE.Mesh(geometry, material);
  object.frustumCulled = false;
  object.renderOrder = 1; // 별 층과 같은 차례(땅에 가리는 방식도 같다)
  object.visible = false;

  const interval = () => -Math.log(1 - random()) * GLINT_MEAN_INTERVAL_SEC;
  let nextStart: number | null = null;
  let flash: Flash | null = null;
  let started = 0;

  const launch = (now: number, frame: GlintFrame): Flash | null => {
    const list = frame.candidates;
    if (list.length === 0) return null;
    const c = list[Math.min(list.length - 1, Math.floor(random() * list.length))];
    const centre = new THREE.Vector3(c.dir[0], c.dir[1], c.dir[2]).normalize();
    // 세로 줄기는 장면의 위를 별의 자리에서 접평면에 내린 쪽. 별이 바로 위(또는 아래)면 아무 수직 방향이나.
    const upward = new THREE.Vector3(frame.up[0], frame.up[1], frame.up[2]).addScaledVector(centre, -centre.dot(new THREE.Vector3(...frame.up)));
    if (upward.lengthSq() < 1e-12) upward.set(1, 0, 0).addScaledVector(centre, -centre.x);
    if (upward.lengthSq() < 1e-12) upward.set(0, 1, 0).addScaledVector(centre, -centre.y);
    upward.normalize();
    const across = new THREE.Vector3().crossVectors(upward, centre).normalize();
    material.uniforms.uColor.value.setRGB(c.color[0], c.color[1], c.color[2]);
    const half = radius * Math.tan((SIZE_TIMES_POINT / 2) * c.pointCss * frame.radPerCssPx);
    return { start: now, centre: centre.multiplyScalar(radius), across, upward, half };
  };

  const place = (f: Flash, size: number) => {
    let o = 0;
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      positions[o++] = f.centre.x + (f.across.x * sx + f.upward.x * sy) * size;
      positions[o++] = f.centre.y + (f.across.y * sx + f.upward.y * sy) * size;
      positions[o++] = f.centre.z + (f.across.z * sx + f.upward.z * sy) * size;
    }
    geometry.getAttribute('position').needsUpdate = true;
  };

  return {
    object,
    get started() {
      return started;
    },
    update(now, enabled, gain, frame) {
      if (nextStart === null || now - nextStart > 10 * GLINT_MEAN_INTERVAL_SEC) nextStart = now + interval();
      if (!enabled) flash = null;
      while (now >= nextStart) {
        // 가려진 탭에서 돌아와 따라잡을 때, 이미 끝났을 반짝임은 고르지도 세지도 않는다.
        if (enabled && gain > 0 && flash === null && now - nextStart < GLINT_DURATION_SEC) {
          const f = launch(nextStart, frame());
          if (f) {
            flash = f;
            started++;
          }
        }
        nextStart += interval();
      }
      if (flash && now - flash.start >= GLINT_DURATION_SEC) flash = null;
      if (!flash) {
        object.visible = false;
        return;
      }
      const k = Math.max(0, (now - flash.start) / GLINT_DURATION_SEC);
      const wave = Math.sin(Math.PI * k); // 사인 반주기: 커졌다 작아진다
      place(flash, flash.half * wave);
      material.uniforms.uAlpha.value = wave * Math.min(1, gain);
      object.visible = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
