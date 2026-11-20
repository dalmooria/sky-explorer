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

// --- 빛무리와 반짝임(꾸밈). 셰이더와 아래의 CPU 함수가 같은 상수를 쓴다. ---

/** 이 등급보다 밝은 별만 반짝인다. */
export const TWINKLE_MAX_MAG = 3.4;
/** 빛무리가 시작되는 등급. 이보다 어두운 별은 빛무리가 없다. */
const GLOW_START_MAG = 4.0;
/** 1등급 밝아질 때마다 늘어나는 빛무리 반지름(CSS 픽셀, 품질 high). */
const GLOW_PX_PER_MAG = 2.8;
/** 빛무리 가운데의 진하기(최대). 빛무리가 시작되는 등급에서 1등급에 걸쳐 0에서 이 값까지 오른다. */
const HALO_ALPHA = 0.5;
/** 반짝임 세기: 천정에서 TWINKLE_ZENITH, 지평선에서 TWINKLE_ZENITH + TWINKLE_HORIZON_EXTRA. */
const TWINKLE_ZENITH = 0.06;
const TWINKLE_HORIZON_EXTRA = 0.24;

const glsl = (x: number) => x.toFixed(4);

/** 등급 → 빛무리 반지름(CSS 픽셀). 밝을수록 크다. glowScale 은 품질(high 1, low 0.5). */
export function glowRadiusCss(mag: number, glowScale: number): number {
  const m = Math.min(6.5, Math.max(-1.5, mag));
  return glowScale * GLOW_PX_PER_MAG * Math.max(0, GLOW_START_MAG - m);
}

/** 등급 → 빛무리 가운데의 진하기. GLOW_START_MAG 에서 0 이라 밝기가 등급에 따라 끊김 없이 이어진다. */
export function haloAlpha(mag: number): number {
  const m = Math.min(6.5, Math.max(-1.5, mag));
  return HALO_ALPHA * Math.min(1, Math.max(0, GLOW_START_MAG - m));
}

/** 별 가운데의 진하기(몸 + 빛무리, 반짝임과 gain 은 빼고). 셰이더의 식과 같다. */
export function peakAlpha(mag: number): number {
  const m = Math.min(6.5, Math.max(-1.5, mag));
  return 0.3 + (0.7 * (6.5 - m)) / 8 + haloAlpha(m);
}

/** 반짝임의 세기(밝기 변화의 최대 비율). sinAlt 는 고도의 사인: 지평선에 가까울수록 크다. */
export function twinkleAmplitude(mag: number, sinAlt: number): number {
  if (!(mag < TWINKLE_MAX_MAG)) return 0;
  const low = 1 - Math.min(1, Math.max(0, sinAlt));
  return TWINKLE_ZENITH + TWINKLE_HORIZON_EXTRA * low * low;
}

const VERTEX = /* glsl */ `
${PROPER_MOTION_GLSL}
uniform float uRadius;
uniform float uPixelRatio;
uniform float uMaxPointSize;
uniform float uGlowScale;
uniform float uTime;
uniform float uTwinkle;
attribute float aMag;
attribute vec3 aColor;
varying vec3 vColor;
varying float vAlpha;
varying float vUp;
varying float vCoreFrac;
varying float vHalo;
varying float vTwinkle;

void main() {
  vec4 world = modelMatrix * vec4(skyDirection() * uRadius, 1.0);
  vUp = world.y;
  gl_Position = projectionMatrix * viewMatrix * world;
  // 밝을수록 크고 진하다(등급에 대해 단조). 가장 어두운 별도 1 기기 픽셀과 0 이 아닌 밝기를 갖는다.
  float m = clamp(aMag, -1.5, 6.5);
  float coreCss = 1.0 + (6.5 - m) * 0.9;
  // 빛무리: 반지름은 등급의 함수(glowRadiusCss 와 같은 식). 점 하나를 빛무리만큼 키워 그린다.
  float haloCss = uGlowScale * ${glsl(GLOW_PX_PER_MAG)} * max(0.0, ${glsl(GLOW_START_MAG)} - m);
  float size = clamp((coreCss + 2.0 * haloCss) * uPixelRatio, 1.0, uMaxPointSize);
  gl_PointSize = size;
  vCoreFrac = clamp(coreCss * uPixelRatio, 1.0, size) / size;
  vHalo = ${glsl(HALO_ALPHA)} * clamp(${glsl(GLOW_START_MAG)} - m, 0.0, 1.0); // haloAlpha 와 같은 식
  vAlpha = 0.3 + 0.7 * (6.5 - m) / 8.0;
  vColor = aColor;

  // 반짝임: 밝은 별만, 지평선에 가까울수록 세게(twinkleAmplitude 와 같은 식). 별마다 빠르기와 위상이 다르다.
  float low = 1.0 - clamp(world.y / uRadius, 0.0, 1.0);
  float amp = m < ${glsl(TWINKLE_MAX_MAG)} ? ${glsl(TWINKLE_ZENITH)} + ${glsl(TWINKLE_HORIZON_EXTRA)} * low * low : 0.0;
  float h = fract(sin(dot(position, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  float speed = 0.8 + 2.4 * fract(h * 91.3458);
  float t = uTime * speed + h * 6.2832;
  vTwinkle = 1.0 + uTwinkle * amp * (0.8 * sin(t) + 0.2 * sin(2.7 * t));
}
`;

const FRAGMENT = /* glsl */ `
uniform float uGain;
varying vec3 vColor;
varying float vAlpha;
varying float vUp;
varying float vCoreFrac;
varying float vHalo;
varying float vTwinkle;

void main() {
  if (vUp < 0.0) discard; // 지평선 아래
  float r = length(gl_PointCoord - 0.5) * 2.0;
  if (r > 1.0) discard;
  // 또렷한 원(별의 몸)과, 가장자리에서 0 이 되는 빛무리. 색은 별 목록의 색 그대로.
  float core = 1.0 - smoothstep(0.6, 1.0, r / vCoreFrac);
  float halo = vHalo * pow(1.0 - r, 2.2);
  gl_FragColor = vec4(vColor, (vAlpha * core + halo) * vTwinkle * uGain);
}
`;

export interface StarField {
  readonly object: THREE.Points;
  setYears(years: number): void;
  /** 0~1, 해의 고도·달빛·어둠 적응에 따른 별의 보임 정도. */
  setGain(gain: number): void;
  setPixelRatio(ratio: number): void;
  /** 기기의 ALIASED_POINT_SIZE_RANGE 상한(기기 픽셀). */
  setPointSizeLimit(px: number): void;
  /** 반짝임의 시계(초). */
  setTime(seconds: number): void;
  /** 반짝임을 켜고 끈다(움직임 줄이기 설정이면 끈다). */
  setTwinkle(on: boolean): void;
  dispose(): void;
}

export interface StarFieldOptions {
  /** 빛무리 반지름 배율. 품질 high 1, low 0.5. */
  glowScale?: number;
}

export function createStarField(stars: Star[], radius: number, options: StarFieldOptions = {}): StarField {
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
      uGlowScale: { value: options.glowScale ?? 1 },
      uTime: { value: 0 },
      uTwinkle: { value: 1 },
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
    setTime: (seconds) => (u.uTime.value = seconds),
    setTwinkle: (on) => (u.uTwinkle.value = on ? 1 : 0),
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}
