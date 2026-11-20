import * as THREE from 'three';

/**
 * 별똥별: 계산이 아닌 연출이다. 평균 40초에 한 번(시작과 시작 사이가 지수 분포) 하늘 어딘가를 짧게 긋는다.
 * 사각형 하나(삼각형 2개)를 장면 좌표(지평 좌표)에 두고 날아가는 동안만 보인다(그리기 호출 0 또는 1번).
 */

export const METEOR_MEAN_INTERVAL_SEC = 40;

const DEG = Math.PI / 180;
/** 시작 고도 범위(도). */
const START_ALT_MIN = 25;
const START_ALT_SPAN = 45;
/** 날아가는 호의 길이(도). */
const ARC_MIN = 10;
const ARC_SPAN = 8;
/** 꼬리의 최대 길이(도). */
const TRAIL_DEG = 7;
/** 한 번의 길이(초). */
const DURATION_MIN = 0.5;
const DURATION_SPAN = 0.4;
/** 줄기의 굵기(장면 단위, 반지름 900 에서 약 1~2 CSS 픽셀). */
const WIDTH = 2.2;

const VERTEX = /* glsl */ `
attribute vec2 aStreak;
varying vec2 vStreak;
varying float vUp;
void main() {
  vStreak = aStreak;
  vUp = position.y;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
uniform float uAlpha;
varying vec2 vStreak; // x: 꼬리 0 → 머리 1, y: 가로 −1 → 1
varying float vUp;
void main() {
  if (vUp < 0.0) discard;
  float a = vStreak.x * vStreak.x * (1.0 - abs(vStreak.y)) * uAlpha;
  gl_FragColor = vec4(vec3(1.0, 0.97, 0.92), a);
}
`;

interface Flight {
  start: number;
  duration: number;
  origin: THREE.Vector3;
  heading: THREE.Vector3;
  normal: THREE.Vector3;
  arc: number;
}

export interface Meteors {
  readonly object: THREE.Mesh;
  /** 지금까지 보여 준 별똥별의 수. */
  readonly started: number;
  /**
   * 매 프레임 부른다. nowSec 는 그리기 시계(초), enabled 는 켜짐 여부(사용자 설정과 움직임 줄이기),
   * gain 은 하늘이 어두운 정도(0 이면 새로 시작하지 않는다).
   */
  update(nowSec: number, enabled: boolean, gain: number): void;
  dispose(): void;
}

export function createMeteors(radius: number, random: () => number = Math.random): Meteors {
  const positions = new Float32Array(4 * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  // 꼬리 왼쪽, 꼬리 오른쪽, 머리 왼쪽, 머리 오른쪽
  geometry.setAttribute('aStreak', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, 1, -1, 1, 1]), 2));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  const material = new THREE.ShaderMaterial({
    uniforms: { uAlpha: { value: 0 } },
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
  object.renderOrder = 2;
  object.visible = false;

  const interval = () => -Math.log(1 - random()) * METEOR_MEAN_INTERVAL_SEC;
  let nextStart: number | null = null;
  let flight: Flight | null = null;
  let started = 0;

  const launch = (now: number): Flight => {
    const alt = (START_ALT_MIN + START_ALT_SPAN * random()) * DEG;
    const az = 360 * random() * DEG;
    // 장면 좌표: 북 −Z, 동 +X, 위 +Y
    const origin = new THREE.Vector3(Math.cos(alt) * Math.sin(az), Math.sin(alt), -Math.cos(alt) * Math.cos(az));
    const up = new THREE.Vector3(0, 1, 0).addScaledVector(origin, -origin.y).normalize();
    const side = new THREE.Vector3().crossVectors(origin, up).normalize();
    // 내려가는 쪽으로: 아래에서 좌우 70° 안.
    const phi = (-160 + 140 * random()) * DEG;
    const heading = side.multiplyScalar(Math.cos(phi)).addScaledVector(up, Math.sin(phi)).normalize();
    return {
      start: now,
      duration: DURATION_MIN + DURATION_SPAN * random(),
      origin,
      heading,
      normal: new THREE.Vector3().crossVectors(origin, heading).normalize(),
      arc: (ARC_MIN + ARC_SPAN * random()) * DEG,
    };
  };

  const point = new THREE.Vector3();
  const place = (f: Flight, k: number) => {
    const head = k * f.arc;
    const tail = Math.max(0, head - TRAIL_DEG * DEG);
    let o = 0;
    for (const angle of [tail, head]) {
      point.copy(f.origin).multiplyScalar(Math.cos(angle)).addScaledVector(f.heading, Math.sin(angle));
      point.multiplyScalar(radius);
      for (const s of [-1, 1]) {
        positions[o++] = point.x + f.normal.x * s * WIDTH * 0.5;
        positions[o++] = point.y + f.normal.y * s * WIDTH * 0.5;
        positions[o++] = point.z + f.normal.z * s * WIDTH * 0.5;
      }
    }
    geometry.getAttribute('position').needsUpdate = true;
  };

  return {
    object,
    get started() {
      return started;
    },
    update(now, enabled, gain) {
      if (nextStart === null || now - nextStart > 10 * METEOR_MEAN_INTERVAL_SEC) nextStart = now + interval();
      if (!enabled) flight = null;
      // 시작과 시작 사이를 지수 분포로 잡아 평균 간격이 정확히 40초가 되게 한다.
      while (now >= nextStart) {
        if (enabled && gain > 0.05 && flight === null) {
          const f = launch(nextStart);
          // 가려진 탭에서 돌아와 따라잡을 때, 이미 끝났을 별똥별은 보여 주지 않았으니 세지 않는다.
          if (now - f.start < f.duration) {
            flight = f;
            started++;
          }
        }
        nextStart += interval();
      }
      if (flight && now - flight.start >= flight.duration) flight = null;
      if (!flight) {
        object.visible = false;
        return;
      }
      const k = Math.max(0, (now - flight.start) / flight.duration);
      place(flight, k);
      material.uniforms.uAlpha.value = 0.9 * Math.sin(Math.PI * k) * Math.min(1, gain);
      object.visible = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
