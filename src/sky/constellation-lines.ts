import * as THREE from 'three';
import type { SkyData } from '../data/load';
import { PROPER_MOTION_GLSL, starVectors } from './star-field';

/**
 * 별자리 선: THREE.LineSegments 하나. 각 끝점은 그 별과 똑같은 정점 속성(J2000 방향, 고유운동)을 갖고
 * 별과 같은 고유운동 셰이더 코드와 같은 회전(부모 객체)을 쓰므로, 어느 해에도 선이 별에 붙어 있다.
 */

export interface LineAttributes {
  position: Float32Array;
  pm: Float32Array;
}

export function buildLineAttributes(data: Pick<SkyData, 'byHip' | 'constellations'>): LineAttributes {
  const position: number[] = [];
  const pm: number[] = [];
  const push = (hip: number) => {
    const star = data.byHip.get(hip);
    if (!star) throw new Error(`HIP ${hip} missing`); // loadSkyData 가 이미 검사한다
    const v = starVectors(star);
    position.push(...v.dir);
    pm.push(...v.pm);
  };
  for (const c of data.constellations) {
    for (const line of c.lines) {
      for (let i = 0; i + 1 < line.length; i++) {
        push(line[i]);
        push(line[i + 1]);
      }
    }
  }
  return { position: new Float32Array(position), pm: new Float32Array(pm) };
}

const VERTEX = /* glsl */ `
${PROPER_MOTION_GLSL}
uniform float uRadius;
varying float vUp;
void main() {
  vec4 world = modelMatrix * vec4(skyDirection() * uRadius, 1.0);
  vUp = world.y;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vUp;
void main() {
  if (vUp < 0.0) discard; // 지평선 아래
  gl_FragColor = vec4(uColor, uOpacity);
}
`;

export interface ConstellationLines {
  readonly object: THREE.LineSegments;
  setYears(years: number): void;
  setGain(gain: number): void;
  dispose(): void;
}

const BASE_OPACITY = 0.45;

export function createConstellationLines(data: Pick<SkyData, 'byHip' | 'constellations'>, radius: number): ConstellationLines {
  const attrs = buildLineAttributes(data);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(attrs.position, 3));
  geometry.setAttribute('aPm', new THREE.BufferAttribute(attrs.pm, 3));
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uYears: { value: 0 },
      uRadius: { value: radius },
      uColor: { value: new THREE.Color(0.45, 0.62, 0.95) },
      uOpacity: { value: BASE_OPACITY },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
  });
  const object = new THREE.LineSegments(geometry, material);
  object.frustumCulled = false;
  object.renderOrder = 0; // 별보다 먼저 그려 별이 선 위에 보이게 한다
  const u = material.uniforms;
  return {
    object,
    setYears: (years) => (u.uYears.value = years),
    // 낮에는 별처럼 선도 흐려진다. 완전히 사라지지 않게 아래를 0.25 로 둔다.
    setGain: (gain) => (u.uOpacity.value = BASE_OPACITY * (0.25 + 0.75 * gain)),
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}
