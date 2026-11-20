import * as THREE from 'three';
import { starVisibility } from '../astro/sky-light';

/**
 * 하늘의 분위기: 해의 고도, 달빛, 눈의 어둠 적응으로 하늘 바탕색과 별·은하수의 세기를 정한다.
 * 색은 0~1 의 화면 값(셰이더가 그대로 쓴다). 수치는 작성자 판단이며 지점 D 에서 화면을 보고 조정한다.
 */

type Rgb = [number, number, number];

export interface SkyLook {
  zenith: Rgb;
  horizon: Rgb;
  /** 별 밝기에 곱하는 값 0~1. */
  starGain: number;
  /** 은하수 밝기에 곱하는 값 0~1. */
  milkyWayGain: number;
}

// 밤: 천정은 깊은 남색, 지평선은 조금 옅다(시안의 #03040f → #141a44 쪽).
const NIGHT_ZENITH: Rgb = [0.012, 0.016, 0.059];
const NIGHT_HORIZON: Rgb = [0.05, 0.066, 0.17];
// 박명: 하늘이 푸르게 밝아지고, 지평선은 해 쪽이 따뜻해진다.
const TWILIGHT_ZENITH: Rgb = [0.06, 0.1, 0.25];
const TWILIGHT_HORIZON: Rgb = [0.18, 0.22, 0.4];
const DUSK_GLOW: Rgb = [0.85, 0.42, 0.2];
// 낮.
const DAY_ZENITH: Rgb = [0.22, 0.45, 0.85];
const DAY_HORIZON: Rgb = [0.65, 0.8, 0.95];
// 달빛이 하늘에 더하는 빛(달빛 1일 때).
const MOON_SKY: Rgb = [0.03, 0.045, 0.09];

/** 적응 0(방금 올려다봄)일 때 별의 세기. */
const UNADAPTED_STAR_GAIN = 0.4;
/** 달빛 1일 때 별이 덜 보이는 정도. */
const MOON_STAR_DIM = 0.3;
/** 달빛 1일 때 은하수가 덜 보이는 정도. */
const MOON_MILKY_WAY_DIM = 0.8;
/** 해 고도가 이 값보다 높으면 은하수가 보이지 않는다. */
const MILKY_WAY_START_SUN_ALT_DEG = -10;
/** 해 고도가 이 값 이하이면 은하수가 다 보인다(천문 박명의 끝). */
const MILKY_WAY_FULL_SUN_ALT_DEG = -18;

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const addScaled = (a: Rgb, b: Rgb, k: number): Rgb => [
  clamp01(a[0] + b[0] * k),
  clamp01(a[1] + b[1] * k),
  clamp01(a[2] + b[2] * k),
];

export function skyLook(sunAltDeg: number, moonWash: number, adaptation: number): SkyLook {
  // 값이 이상하면 밤·달 없음·적응 전으로 본다(NaN 색이 화면에 나가지 않게).
  const sun = Number.isFinite(sunAltDeg) ? Math.min(90, Math.max(-90, sunAltDeg)) : -90;
  const moon = clamp01(moonWash);
  const adapt = clamp01(adaptation);

  const day = smoothstep(-2, 8, sun);
  const dusk = smoothstep(-18, -4, sun);
  // 지평선의 노을: 해 고도 −3° 둘레에서 가장 짙다.
  const glow = clamp01(1 - Math.abs(sun + 3) / 9) * (1 - day);
  const night = 1 - day;

  const zenith = addScaled(mix(mix(NIGHT_ZENITH, TWILIGHT_ZENITH, dusk), DAY_ZENITH, day), MOON_SKY, moon * night);
  const horizonBase = mix(mix(NIGHT_HORIZON, TWILIGHT_HORIZON, dusk), DUSK_GLOW, glow);
  const horizon = addScaled(mix(horizonBase, DAY_HORIZON, day), MOON_SKY, moon * night);

  const starGain =
    starVisibility(sun) * (UNADAPTED_STAR_GAIN + (1 - UNADAPTED_STAR_GAIN) * adapt) * (1 - MOON_STAR_DIM * moon);
  const darkness = clamp01(
    (MILKY_WAY_START_SUN_ALT_DEG - sun) / (MILKY_WAY_START_SUN_ALT_DEG - MILKY_WAY_FULL_SUN_ALT_DEG),
  );
  const milkyWayGain = darkness * adapt * (1 - MOON_MILKY_WAY_DIM * moon);

  return { zenith, horizon, starGain: clamp01(starGain), milkyWayGain: clamp01(milkyWayGain) };
}

// --- 하늘 바탕 구 ---

const DOME_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const DOME_FRAGMENT = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
varying vec3 vDir;

void main() {
  float up = normalize(vDir).y;
  // 지평선 둘레에서 빠르게 옅어지고 위로 갈수록 천정색.
  float f = pow(1.0 - clamp(up, 0.0, 1.0), 4.0);
  vec3 col = mix(uZenith, uHorizon, f);
  // 어두운 그러데이션의 줄무늬를 줄이는 아주 작은 떨림.
  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  col += (n - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}
`;

export interface SkyDome {
  readonly object: THREE.Mesh;
  setLook(look: SkyLook): void;
  dispose(): void;
}

/** 천정색에서 지평선색으로 이어지는 바탕 구. 장면 좌표(지평 좌표)에 놓고 가장 먼저 그린다. */
export function createSkyDome(radius: number): SkyDome {
  const geometry = new THREE.SphereGeometry(radius, 24, 12);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uZenith: { value: new THREE.Color(...NIGHT_ZENITH) },
      uHorizon: { value: new THREE.Color(...NIGHT_HORIZON) },
    },
    vertexShader: DOME_VERTEX,
    fragmentShader: DOME_FRAGMENT,
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
  });
  const object = new THREE.Mesh(geometry, material);
  object.frustumCulled = false;
  object.renderOrder = -2;

  const u = material.uniforms;
  return {
    object,
    setLook(look) {
      (u.uZenith.value as THREE.Color).setRGB(...look.zenith);
      (u.uHorizon.value as THREE.Color).setRGB(...look.horizon);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
