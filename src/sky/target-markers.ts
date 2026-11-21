import * as THREE from 'three';
import { targetHorizontal } from '../astro/target-position';
import type { Place } from '../astro/types';
import { needsMarker, TARGETS, type Target } from '../targets/targets';
import { horizontalToScene } from './orientation';

/**
 * 관측 대상의 작은 고리 표식(R10): THREE.Points 하나, 그리기 호출 한 번.
 * 해·달·행성 층처럼 장면 좌표(지평 좌표에서 계산한 방향)에 바로 놓는다: 별의 J2000 회전 묶음 밖이다.
 * 그래서 천왕성·해왕성(자리가 날마다 움직인다)과 별의 고유운동은 update 가 자리를 다시 계산해 한꺼번에 맡는다.
 * 속이 빈 고리이고 별이 아니다(별의 층의 점 개수에 들지 않는다).
 */

/** 고리의 바깥 지름과 굵기(CSS 픽셀). 기기 픽셀 비율을 곱해 그린다. */
export const MARKER_DIAMETER_CSS_PX = 14;
export const MARKER_RING_CSS_PX = 1.5;
/** 보이는 정도 1일 때의 불투명도. */
const BASE_OPACITY = 0.85;

const VERTEX = /* glsl */ `
uniform float uPixelRatio;
uniform float uMaxPointSize;
uniform float uDiameter;
uniform float uRing;
varying float vUp;
varying float vInner;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vUp = world.y;
  gl_Position = projectionMatrix * viewMatrix * world;
  float size = clamp(uDiameter * uPixelRatio, 1.0, max(1.0, uMaxPointSize));
  gl_PointSize = size;
  // 고리의 안쪽 반지름(점 반지름을 1로 본 값). 점이 한도에 눌려도 굵기의 비율이 같다.
  vInner = max(0.0, 1.0 - 2.0 * uRing * uPixelRatio / size);
}
`;

const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vUp;
varying float vInner;
void main() {
  if (vUp < 0.0) discard; // 지평선 아래
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0 || d < vInner - 0.06) discard; // 속이 빈 고리
  float a = smoothstep(vInner - 0.06, vInner + 0.04, d) * (1.0 - smoothstep(0.9, 1.0, d));
  gl_FragColor = vec4(uColor, a * uOpacity);
}
`;

export interface TargetMarkers {
  readonly object: THREE.Points;
  /** 표식이 있는 대상의 id. position 속성과 같은 순서. */
  readonly ids: readonly string[];
  update(place: Place, when: Date): void;
  /** 별의 보임 정도(0~1). 별자리 선과 같은 값을 받는다. */
  setGain(gain: number): void;
  setPixelRatio(ratio: number): void;
  setPointSizeLimit(px: number): void;
  dispose(): void;
}

export function createTargetMarkers(radius: number, targets: readonly Target[] = TARGETS): TargetMarkers {
  const marked = targets.filter(needsMarker);
  const positions = new Float32Array(marked.length * 3);
  const geometry = new THREE.BufferGeometry();
  const attribute = new THREE.BufferAttribute(positions, 3);
  geometry.setAttribute('position', attribute);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uPixelRatio: { value: 1 },
      uMaxPointSize: { value: 64 },
      uDiameter: { value: MARKER_DIAMETER_CSS_PX },
      uRing: { value: MARKER_RING_CSS_PX },
      uColor: { value: new THREE.Color(0.78, 0.88, 1.0) },
      uOpacity: { value: BASE_OPACITY },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthTest: true,
    depthWrite: false,
  });
  const object = new THREE.Points(geometry, material);
  object.frustumCulled = false; // 점의 경계 구가 없다
  object.renderOrder = 1; // 선과 별 다음
  const u = material.uniforms;
  return {
    object,
    ids: marked.map((t) => t.id),
    update(place, when) {
      marked.forEach((t, i) => {
        positions.set(horizontalToScene(targetHorizontal(t, place, when), radius), i * 3);
      });
      attribute.needsUpdate = true;
    },
    setGain: (gain) => (u.uOpacity.value = BASE_OPACITY * (Number.isFinite(gain) ? Math.min(1, Math.max(0, gain)) : 0)),
    setPixelRatio: (ratio) => (u.uPixelRatio.value = ratio),
    setPointSizeLimit: (px) => (u.uMaxPointSize.value = Math.max(1, px)),
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
