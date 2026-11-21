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

// --- 별의 밝기, 빛무리와 반짝임. 셰이더와 아래의 CPU 함수가 같은 상수와 같은 식 문자열을 쓴다. ---
// 별의 몸(core)의 크기와 진하기는 등급만으로 정한다(밝기 순서는 별 목록을 따른다).
// 꾸밈(빛무리, 반짝임)은 빛무리 쪽에만 걸린다. 반짝임은 빛무리를 밝히기만 해서 같은 고도·같은 위상이면
// 밝은 별이 언제나 더 밝다.
// 보장하는 것: 별의 몸의 밝기는 등급에 대해 단조다. 시간에 대해 평균한 밝기는 같은 고도에서 등급에 대해 단조다
// (반짝임은 지평선에 가까울수록 세서 고도가 다르면 평균도 달라진다). 가장 밝은 별이 가장 세게
// 반짝여도 가운데 진하기(몸 + 빛무리)는 1 이하라서 그리기 버퍼에서 잘리지 않는다(밝은 별들이 한 밝기로
// 뭉치지 않는다). 보장하지 않는 것: 반짝임 위상이 다른 두 별의 그 순간 빛무리 밝기는 순서가 바뀔 수 있다
// (반짝임은 허용된 꾸밈이다).

/** 셰이더가 쓰는 등급 범위. 이 밖의 등급은 끝값으로 본다. */
const MAG_BRIGHTEST = -1.5;
const MAG_FAINTEST = 6.5;
/** 별의 몸의 진하기: 가장 어두운 별 CORE_ALPHA_MIN, 가장 밝은 별 CORE_ALPHA_MIN + CORE_ALPHA_SPAN. */
const CORE_ALPHA_MIN = 0.3;
const CORE_ALPHA_SPAN = 0.35;
/** 별의 몸의 지름(CSS 픽셀): 가장 어두운 별 CORE_CSS_MIN, 1등급 밝아질 때마다 CORE_CSS_PER_MAG 씩. */
const CORE_CSS_MIN = 1.0;
const CORE_CSS_PER_MAG = 0.9;
/** 이 등급보다 밝은 별만 반짝인다. */
export const TWINKLE_MAX_MAG = 3.4;
/** 빛무리가 시작되는 등급. 이보다 어두운 별은 빛무리가 없다. */
const GLOW_START_MAG = 4.0;
/** 1등급 밝아질 때마다 늘어나는 빛무리 반지름(CSS 픽셀, 품질 high). */
const GLOW_PX_PER_MAG = 2.8;
/** 반짝임 세기: 천정에서 TWINKLE_ZENITH, 지평선에서 TWINKLE_ZENITH + TWINKLE_HORIZON_EXTRA. */
const TWINKLE_ZENITH = 0.06;
const TWINKLE_HORIZON_EXTRA = 0.24;
/**
 * 빛무리 가운데의 진하기(최대). 빛무리가 시작되는 등급에서 1등급에 걸쳐 0에서 이 값까지 오른다.
 * 가장 밝은 별의 몸(CORE_ALPHA_MIN + CORE_ALPHA_SPAN)에 가장 센 반짝임(1 + 최대 세기)을 곱한 빛무리를 더해도
 * 1 을 넘지 않는 가장 큰 값(셰이더에 쓰는 소수 넷째 자리에서 내림).
 */
const HALO_ALPHA =
  Math.floor(((1 - CORE_ALPHA_MIN - CORE_ALPHA_SPAN) / (1 + TWINKLE_ZENITH + TWINKLE_HORIZON_EXTRA)) * 1e4) / 1e4;

const glsl = (x: number) => x.toFixed(4);
const clampedMag = `clamp(m, ${glsl(MAG_BRIGHTEST)}, ${glsl(MAG_FAINTEST)})`;

/**
 * 셰이더 식 문자열. GLSL 과 JS 에서 같은 뜻으로 읽히는 꼴(소수 상수, clamp/max/min/pow, 삼항 연산자)만 쓴다.
 * 테스트가 이 문자열을 JS 로 계산해 아래 CPU 함수와 맞는지 확인한다. 변수 m 은 이미 clamp 된 등급이다.
 */
export const STAR_GLSL_EXPR = {
  /** 등급 → 셰이더가 쓰는 등급(범위 밖은 끝값). 변수: m(등급 그대로). */
  clampMag: clampedMag,
  /** 별의 몸의 진하기. 반짝임과 무관하다. */
  coreAlpha: `${glsl(CORE_ALPHA_MIN)} + ${glsl(CORE_ALPHA_SPAN)} * (${glsl(MAG_FAINTEST)} - m) / ${glsl(MAG_FAINTEST - MAG_BRIGHTEST)}`,
  /** 별의 몸의 지름(CSS 픽셀). */
  coreCss: `${glsl(CORE_CSS_MIN)} + (${glsl(MAG_FAINTEST)} - m) * ${glsl(CORE_CSS_PER_MAG)}`,
  /** 빛무리 반지름(CSS 픽셀). 변수 glowScale. */
  glowRadiusCss: `glowScale * ${glsl(GLOW_PX_PER_MAG)} * max(0.0, ${glsl(GLOW_START_MAG)} - m)`,
  /** 빛무리 가운데의 진하기. 빛무리가 시작되는 등급에서 0 이다(끊김 없음). */
  haloAlpha: `${glsl(HALO_ALPHA)} * clamp(${glsl(GLOW_START_MAG)} - m, 0.0, 1.0)`,
  /** 반짝임 세기. 변수 sinAlt(고도의 사인). */
  twinkleAmplitude: `m < ${glsl(TWINKLE_MAX_MAG)} ? ${glsl(TWINKLE_ZENITH)} + ${glsl(TWINKLE_HORIZON_EXTRA)} * (1.0 - clamp(sinAlt, 0.0, 1.0)) * (1.0 - clamp(sinAlt, 0.0, 1.0)) : 0.0`,
  /** 빛무리에 곱하는 반짝임 배율. 변수 amp(세기), wave(−1~1 의 물결). 1 이상이라 빛무리를 밝히기만 한다. */
  twinkleGain: `1.0 + amp * 0.5 * (1.0 + wave)`,
  /** 조각 셰이더의 최종 진하기. 반짝임(vTwinkle)은 빛무리에만 곱한다. */
  fragmentAlpha: `(vAlpha * core + halo * vTwinkle) * uGain`,
} as const;

const clampMagCpu = (mag: number) => Math.min(MAG_FAINTEST, Math.max(MAG_BRIGHTEST, mag));

/** 등급 → 별의 몸의 진하기(반짝임과 gain 은 빼고). 반짝임과 무관하다. */
export function coreAlpha(mag: number): number {
  const m = clampMagCpu(mag);
  return CORE_ALPHA_MIN + (CORE_ALPHA_SPAN * (MAG_FAINTEST - m)) / (MAG_FAINTEST - MAG_BRIGHTEST);
}

/** 등급 → 별의 몸의 지름(CSS 픽셀). */
export function coreDiameterCss(mag: number): number {
  return CORE_CSS_MIN + (MAG_FAINTEST - clampMagCpu(mag)) * CORE_CSS_PER_MAG;
}

/** 등급 → 빛무리 반지름(CSS 픽셀). 밝을수록 크다. glowScale 은 품질(high 1, low 0.5). */
export function glowRadiusCss(mag: number, glowScale: number): number {
  return glowScale * GLOW_PX_PER_MAG * Math.max(0, GLOW_START_MAG - clampMagCpu(mag));
}

/** 등급 → 빛무리 가운데의 진하기. GLOW_START_MAG 에서 0 이라 밝기가 등급에 따라 끊김 없이 이어진다. */
export function haloAlpha(mag: number): number {
  return HALO_ALPHA * Math.min(1, Math.max(0, GLOW_START_MAG - clampMagCpu(mag)));
}

/** 별 가운데의 진하기(몸 + 빛무리, 반짝임과 gain 은 빼고). 셰이더의 식과 같다. */
export function peakAlpha(mag: number): number {
  return coreAlpha(mag) + haloAlpha(mag);
}

/**
 * 반짝임의 세기: 빛무리 밝기가 늘어나는 최대 비율. sinAlt 는 고도의 사인: 지평선에 가까울수록 크다.
 * 별의 몸에는 걸리지 않는다.
 */
export function twinkleAmplitude(mag: number, sinAlt: number): number {
  if (!(clampMagCpu(mag) < TWINKLE_MAX_MAG)) return 0;
  const low = 1 - Math.min(1, Math.max(0, sinAlt));
  return TWINKLE_ZENITH + TWINKLE_HORIZON_EXTRA * low * low;
}

/** 빛무리에 곱하는 반짝임 배율. wave 는 −1~1 의 물결(셰이더의 0.8 sin t + 0.2 sin 2.7t). 1 ~ 1 + amp. */
export function twinkleGain(amp: number, wave: number): number {
  return 1 + amp * 0.5 * (1 + wave);
}

/**
 * 셰이더의 밝기 식을 CPU 에서 계산한다(점의 가운데, gain 1). core 는 별의 몸, peak 는 몸 + 반짝이는 빛무리.
 * twinkleOn 은 uTwinkle(움직임 줄이기면 꺼짐).
 */
export function starBrightness(mag: number, sinAlt: number, wave: number, twinkleOn = true): { core: number; peak: number } {
  const core = coreAlpha(mag);
  const twinkle = twinkleGain((twinkleOn ? 1 : 0) * twinkleAmplitude(mag, sinAlt), wave);
  return { core, peak: core + haloAlpha(mag) * twinkle };
}

/** 셰이더의 식들을 GLSL 함수로 만든다. 이름은 CPU 함수와 같다. */
const STAR_GLSL_FUNCTIONS = /* glsl */ `
float clampMag(float m) { return ${STAR_GLSL_EXPR.clampMag}; }
float coreAlpha(float m) { return ${STAR_GLSL_EXPR.coreAlpha}; }
float coreCss(float m) { return ${STAR_GLSL_EXPR.coreCss}; }
float glowRadiusCss(float m, float glowScale) { return ${STAR_GLSL_EXPR.glowRadiusCss}; }
float haloAlpha(float m) { return ${STAR_GLSL_EXPR.haloAlpha}; }
float twinkleAmplitude(float m, float sinAlt) { return ${STAR_GLSL_EXPR.twinkleAmplitude}; }
float twinkleGain(float amp, float wave) { return ${STAR_GLSL_EXPR.twinkleGain}; }
`;

const VERTEX = /* glsl */ `
${PROPER_MOTION_GLSL}
${STAR_GLSL_FUNCTIONS}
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
  float m = clampMag(aMag);
  float coreCssPx = coreCss(m);
  // 빛무리: 점 하나를 빛무리만큼 키워 그린다.
  float haloCss = glowRadiusCss(m, uGlowScale);
  float size = clamp((coreCssPx + 2.0 * haloCss) * uPixelRatio, 1.0, uMaxPointSize);
  gl_PointSize = size;
  vCoreFrac = clamp(coreCssPx * uPixelRatio, 1.0, size) / size;
  vHalo = haloAlpha(m);
  vAlpha = coreAlpha(m);
  vColor = aColor;

  // 반짝임: 밝은 별의 빛무리만, 지평선에 가까울수록 세게. 별마다 빠르기와 위상이 다르다.
  float amp = uTwinkle * twinkleAmplitude(m, world.y / uRadius);
  float h = fract(sin(dot(position, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  float speed = 0.8 + 2.4 * fract(h * 91.3458);
  float t = uTime * speed + h * 6.2832;
  vTwinkle = twinkleGain(amp, 0.8 * sin(t) + 0.2 * sin(2.7 * t));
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
  gl_FragColor = vec4(vColor, ${STAR_GLSL_EXPR.fragmentAlpha});
}
`;

export interface StarField {
  readonly object: THREE.Points;
  setYears(years: number): void;
  /** 0~1, 해의 고도·달빛·어둠 적응에 따른 별의 보임 정도. */
  setGain(gain: number): void;
  /** 지금 넣어 둔 밝기 계수(setGain 의 값 그대로). 별자리 그림 층이 같은 값을 쓴다. */
  gain(): number;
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
    gain: () => u.uGain.value as number,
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
