import * as THREE from 'three';
import { bodyState } from '../astro/bodies';
import type { BodyId, BodyState, Place } from '../astro/types';
import { horizontalToScene } from './orientation';

/**
 * 해·달·행성. bodyState 의 방위·고도(장면 좌표)에 직접 놓으므로 별의 회전 묶음 밖에 있다.
 * 그리기 호출 3번: 행성 점 묶음 1, 달 1, 해 1. 천왕성과 해왕성은 그리지 않는다(3단계).
 */

const PLANETS: { id: BodyId; color: [number, number, number] }[] = [
  { id: 'mercury', color: [0.86, 0.82, 0.76] },
  { id: 'venus', color: [1.0, 0.97, 0.88] },
  { id: 'mars', color: [1.0, 0.62, 0.42] },
  { id: 'jupiter', color: [1.0, 0.94, 0.84] },
  { id: 'saturn', color: [0.98, 0.89, 0.68] },
];

/**
 * 해와 달 원판을 실제 겉보기 지름의 몇 배로 그릴지(작성자 판단).
 * 실제 크기(약 0.5°)로는 시야각 70°에서 몇 픽셀이라 달의 모양을 알아볼 수 없다. 위치는 바꾸지 않는다.
 */
export const DISC_SCALE = 3;

const DEG = Math.PI / 180;
const ARCSEC = DEG / 3600;

const PLANET_VERTEX = /* glsl */ `
uniform float uPixelRatio;
uniform float uMaxPointSize;
attribute float aMag;
attribute vec3 aColor;
varying vec3 vColor;
varying float vUp;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vUp = world.y;
  gl_Position = projectionMatrix * viewMatrix * world;
  // 밝을수록 크다. 가장 밝은 별(시리우스 −1.4등급)과 같은 식을 이어 쓴다.
  float m = clamp(aMag, -5.0, 6.5);
  gl_PointSize = clamp((1.0 + (6.5 - m) * 0.9) * uPixelRatio, 1.0, uMaxPointSize);
  vColor = aColor;
}
`;

const PLANET_FRAGMENT = /* glsl */ `
uniform float uGain;
varying vec3 vColor;
varying float vUp;
void main() {
  if (vUp < 0.0) discard;
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  gl_FragColor = vec4(vColor, (1.0 - smoothstep(0.7, 1.0, d)) * uGain);
}
`;

const DISC_VERTEX = /* glsl */ `
varying vec2 vUv;
varying float vUp;
void main() {
  vUv = uv;
  vec4 world = modelMatrix * vec4(position, 1.0);
  vUp = world.y;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

/** 달: 원판의 각 점을 공의 표면으로 보고, 해 쪽을 향한 반구만 밝게 칠한다. */
const MOON_FRAGMENT = /* glsl */ `
uniform vec3 uSunLocal;
uniform float uNight; // 0 = 낮(어두운 쪽이 하늘색에 묻힌다), 1 = 밤(어두운 쪽이 뒤의 별을 가린다)
varying vec2 vUv;
varying float vUp;
void main() {
  if (vUp < 0.0) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;
  vec3 n = vec3(p, sqrt(1.0 - r2));
  float lit = smoothstep(-0.04, 0.04, dot(n, uSunLocal));
  vec3 colour = mix(vec3(0.05, 0.05, 0.07), vec3(0.96, 0.94, 0.88), lit);
  float edge = 1.0 - smoothstep(0.92, 1.0, sqrt(r2));
  gl_FragColor = vec4(colour, edge * max(lit, uNight));
}
`;

const SUN_FRAGMENT = /* glsl */ `
varying vec2 vUv;
varying float vUp;
void main() {
  if (vUp < 0.0) discard;
  float r = length(vUv * 2.0 - 1.0);
  if (r > 1.0) discard;
  vec3 colour = vec3(1.0, 0.96, 0.84) * (0.85 + 0.15 * sqrt(max(0.0, 1.0 - r * r)));
  gl_FragColor = vec4(colour, 1.0 - smoothstep(0.92, 1.0, r));
}
`;

export interface BodiesLayer {
  readonly object: THREE.Group;
  /** 위치를 다시 계산하고 해의 상태를 돌려준다(별의 보임 정도 계산용). */
  update(place: Place, when: Date): { sun: BodyState; moon: BodyState };
  setGain(gain: number): void;
  setPixelRatio(ratio: number): void;
  setPointSizeLimit(px: number): void;
  dispose(): void;
}

/** 해 방향을 달 원판의 자기 좌표(+Z = 보는 사람 쪽)로 옮기고 조명 비율에 맞춘다. */
export function moonSunLocal(moonQuaternion: THREE.Quaternion, sunScene: THREE.Vector3, illuminatedFraction: number): THREE.Vector3 {
  const s = sunScene.clone().normalize().applyQuaternion(moonQuaternion.clone().invert());
  let dx = s.x;
  let dy = s.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) {
    dx = 1;
    dy = 0;
  } else {
    dx /= len;
    dy /= len;
  }
  // 위상각 i: 조명 비율 f = (1 + cos i) / 2
  const cosI = Math.min(1, Math.max(-1, 2 * illuminatedFraction - 1));
  const sinI = Math.sqrt(1 - cosI * cosI);
  return new THREE.Vector3(dx * sinI, dy * sinI, cosI);
}

export function createBodiesLayer(radius: number): BodiesLayer {
  const object = new THREE.Group();

  // 행성
  const planetGeometry = new THREE.BufferGeometry();
  const planetPos = new THREE.BufferAttribute(new Float32Array(PLANETS.length * 3), 3);
  const planetMag = new THREE.BufferAttribute(new Float32Array(PLANETS.length), 1);
  planetGeometry.setAttribute('position', planetPos);
  planetGeometry.setAttribute('aMag', planetMag);
  planetGeometry.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(PLANETS.flatMap((p) => p.color)), 3));
  const planetMaterial = new THREE.ShaderMaterial({
    uniforms: { uPixelRatio: { value: 1 }, uMaxPointSize: { value: 64 }, uGain: { value: 1 } },
    vertexShader: PLANET_VERTEX,
    fragmentShader: PLANET_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const planets = new THREE.Points(planetGeometry, planetMaterial);
  planets.frustumCulled = false;
  planets.renderOrder = 2;
  object.add(planets);

  // 달과 해: 보는 사람을 향한 사각형 하나씩
  const quad = new THREE.PlaneGeometry(1, 1);
  const moonMaterial = new THREE.ShaderMaterial({
    uniforms: { uSunLocal: { value: new THREE.Vector3(0, 0, 1) }, uNight: { value: 1 } },
    vertexShader: DISC_VERTEX,
    fragmentShader: MOON_FRAGMENT,
    transparent: true,
    depthWrite: false,
  });
  const sunMaterial = new THREE.ShaderMaterial({
    vertexShader: DISC_VERTEX,
    fragmentShader: SUN_FRAGMENT,
    transparent: true,
    depthWrite: false,
  });
  const moon = new THREE.Mesh(quad, moonMaterial);
  const sun = new THREE.Mesh(quad, sunMaterial);
  for (const m of [moon, sun]) {
    m.frustumCulled = false;
    m.renderOrder = 3;
    object.add(m);
  }

  const discRadius = radius * 0.98; // 별(radius)보다 앞
  const placeDisc = (mesh: THREE.Mesh, state: BodyState) => {
    mesh.position.set(...horizontalToScene(state.horizontal, discRadius));
    mesh.lookAt(0, 0, 0);
    const size = 2 * discRadius * Math.tan((state.angularDiameterArcsec * ARCSEC * DISC_SCALE) / 2);
    mesh.scale.set(size, size, 1);
    mesh.updateMatrixWorld();
  };

  return {
    object,
    update(place, when) {
      PLANETS.forEach((p, i) => {
        const s = bodyState(p.id, place, when);
        planetPos.setXYZ(i, ...horizontalToScene(s.horizontal, discRadius));
        planetMag.setX(i, s.magnitude);
      });
      planetPos.needsUpdate = true;
      planetMag.needsUpdate = true;

      const sunState = bodyState('sun', place, when);
      const moonState = bodyState('moon', place, when);
      placeDisc(sun, sunState);
      placeDisc(moon, moonState);
      const sunDir = new THREE.Vector3(...horizontalToScene(sunState.horizontal));
      moonMaterial.uniforms.uSunLocal.value.copy(moonSunLocal(moon.quaternion, sunDir, moonState.illuminatedFraction));
      return { sun: sunState, moon: moonState };
    },
    setGain: (gain) => {
      planetMaterial.uniforms.uGain.value = gain;
      // 바탕 하늘이 밝을 때 달의 어두운 쪽이 검은 원으로 보이지 않게 한다.
      moonMaterial.uniforms.uNight.value = gain;
    },
    setPixelRatio: (ratio) => (planetMaterial.uniforms.uPixelRatio.value = ratio),
    setPointSizeLimit: (px) => (planetMaterial.uniforms.uMaxPointSize.value = Math.max(1, px)),
    dispose: () => {
      planetGeometry.dispose();
      planetMaterial.dispose();
      quad.dispose();
      moonMaterial.dispose();
      sunMaterial.dispose();
    },
  };
}
