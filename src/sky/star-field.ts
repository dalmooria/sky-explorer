import * as THREE from 'three';
import type { Star } from '../data/load';
import { bvToRgb } from './star-color';

/**
 * 별 묶음: THREE.Points 하나, 그리기 호출 한 번.
 * 정점 속성은 J2000 적도 단위 벡터(position), 1년 동안의 고유운동 벡터(aPm, 라디안),
 * 등급(aMag), 색(aColor). 셰이더가 normalize(position + aPm × uYears)로 그 해의 방향을 구하고,
 * 묶음 전체의 회전(skyRotation)은 부모 객체의 행렬로 준다.
 */

const DEG = Math.PI / 180;
const MAS_TO_RAD = DEG / 3.6e6;

export interface StarAttributes {
  position: Float32Array;
  pm: Float32Array;
  mag: Float32Array;
  color: Float32Array;
}

/** 별 하나의 J2000 단위 벡터와 1년당 고유운동 벡터. HYG 의 pmRa 에는 cos(적위)가 이미 곱해져 있다. */
export function starVectors(star: Star): { dir: [number, number, number]; pm: [number, number, number] } {
  const ra = star.raHours * 15 * DEG;
  const dec = star.decDeg * DEG;
  const sa = Math.sin(ra);
  const ca = Math.cos(ra);
  const sd = Math.sin(dec);
  const cd = Math.cos(dec);
  const pa = star.pmRaMasYr * MAS_TO_RAD; // 적경 방향(동쪽) 각속도
  const pd = star.pmDecMasYr * MAS_TO_RAD; // 적위 방향(북쪽) 각속도
  return {
    dir: [cd * ca, cd * sa, sd],
    // 동쪽 단위 벡터 (−sinα, cosα, 0), 북쪽 단위 벡터 (−sinδ cosα, −sinδ sinα, cosδ)
    pm: [-sa * pa - sd * ca * pd, ca * pa - sd * sa * pd, cd * pd],
  };
}

export function buildStarAttributes(stars: Star[]): StarAttributes {
  const n = stars.length;
  const out: StarAttributes = {
    position: new Float32Array(n * 3),
    pm: new Float32Array(n * 3),
    mag: new Float32Array(n),
    color: new Float32Array(n * 3),
  };
  stars.forEach((star, i) => {
    const { dir, pm } = starVectors(star);
    out.position.set(dir, i * 3);
    out.pm.set(pm, i * 3);
    out.mag[i] = star.mag;
    out.color.set(bvToRgb(star.ci), i * 3);
  });
  return out;
}

/** 셰이더의 skyDirection() 과 같은 식을 CPU 에서 계산한다(테스트와 이름표 위치용). */
export function directionAt(
  attrs: Pick<StarAttributes, 'position' | 'pm'>,
  index: number,
  years: number,
): [number, number, number] {
  const o = index * 3;
  const x = attrs.position[o] + attrs.pm[o] * years;
  const y = attrs.position[o + 1] + attrs.pm[o + 1] * years;
  const z = attrs.position[o + 2] + attrs.pm[o + 2] * years;
  const len = Math.hypot(x, y, z);
  return [x / len, y / len, z / len];
}

/** 별과 별자리 선이 함께 쓰는 고유운동 코드. 둘이 같은 식을 써야 선이 별에 붙어 있다. */
export const PROPER_MOTION_GLSL = /* glsl */ `
uniform float uYears;
attribute vec3 aPm;
vec3 skyDirection() {
  return normalize(position + aPm * uYears);
}
`;

const VERTEX = /* glsl */ `
${PROPER_MOTION_GLSL}
uniform float uRadius;
uniform float uPixelRatio;
uniform float uMaxPointSize;
attribute float aMag;
attribute vec3 aColor;
varying vec3 vColor;
varying float vAlpha;
varying float vUp;

void main() {
  vec4 world = modelMatrix * vec4(skyDirection() * uRadius, 1.0);
  vUp = world.y;
  gl_Position = projectionMatrix * viewMatrix * world;
  // 밝을수록 크고 진하다(등급에 대해 단조). 가장 어두운 별도 1 기기 픽셀과 0 이 아닌 밝기를 갖는다.
  float m = clamp(aMag, -1.5, 6.5);
  float sizeCss = 1.0 + (6.5 - m) * 0.9;
  gl_PointSize = clamp(sizeCss * uPixelRatio, 1.0, uMaxPointSize);
  vAlpha = 0.3 + 0.7 * (6.5 - m) / 8.0;
  vColor = aColor;
}
`;

const FRAGMENT = /* glsl */ `
uniform float uGain;
varying vec3 vColor;
varying float vAlpha;
varying float vUp;

void main() {
  if (vUp < 0.0) discard; // 지평선 아래
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float edge = 1.0 - smoothstep(0.6, 1.0, d);
  gl_FragColor = vec4(vColor, vAlpha * edge * uGain);
}
`;

export interface StarField {
  readonly object: THREE.Points;
  setYears(years: number): void;
  /** 0~1, 해의 고도에 따른 별의 보임 정도. */
  setGain(gain: number): void;
  setPixelRatio(ratio: number): void;
  /** 기기의 ALIASED_POINT_SIZE_RANGE 상한(기기 픽셀). */
  setPointSizeLimit(px: number): void;
  dispose(): void;
}

export function createStarField(stars: Star[], radius: number): StarField {
  const attrs = buildStarAttributes(stars);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(attrs.position, 3));
  geometry.setAttribute('aPm', new THREE.BufferAttribute(attrs.pm, 3));
  geometry.setAttribute('aMag', new THREE.BufferAttribute(attrs.mag, 1));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(attrs.color, 3));

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uYears: { value: 0 },
      uRadius: { value: radius },
      uPixelRatio: { value: 1 },
      uMaxPointSize: { value: 64 },
      uGain: { value: 1 },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const object = new THREE.Points(geometry, material);
  object.frustumCulled = false; // 위치는 셰이더에서 반지름을 곱해 정한다
  object.renderOrder = 1;

  const u = material.uniforms;
  return {
    object,
    setYears: (years) => (u.uYears.value = years),
    setGain: (gain) => (u.uGain.value = gain),
    setPixelRatio: (ratio) => (u.uPixelRatio.value = ratio),
    setPointSizeLimit: (px) => (u.uMaxPointSize.value = Math.max(1, px)),
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}
