import * as THREE from 'three';

/**
 * 지면: 성능 측정을 위한 대역. 48 × 48칸 블록 높이맵을 메시 하나로 합친다(그리기 호출 1번,
 * 삼각형 23,040개). 높이는 고정된 난수 씨앗으로 만든다. 2단계에서 실제 지형으로 바뀐다.
 * 눈은 원점에 있고, 모든 블록의 윗면은 눈보다 낮다. 그래서 지면이 지평선 위의 별을 가리지 않는다.
 */

export const GROUND_CELLS = 48;
const CELL_M = 1;
const EYE_HEIGHT_M = 1.6;
const STEP_M = 0.5;
const BOTTOM_Y = -8;
const SEED = 20261120;

/** mulberry32: 작은 결정적 난수 생성기. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 밤의 흙과 풀 색(sRGB). 옆면은 조금 더 어둡게.
const TOP = new THREE.Color(0.11, 0.14, 0.1).convertSRGBToLinear();
const SIDE = new THREE.Color(0.07, 0.08, 0.06).convertSRGBToLinear();

export function buildGroundGeometry(): THREE.BufferGeometry {
  const rand = mulberry32(SEED);
  const n = GROUND_CELLS;
  const half = (n * CELL_M) / 2;
  const centre = n / 2;
  const top: number[] = [];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      // 발밑 둘레는 평평하게 두고, 멀어질수록 계단이 조금씩 낮아질 수 있다.
      const near = Math.abs(i + 0.5 - centre) < 2 && Math.abs(j + 0.5 - centre) < 2;
      const level = near ? 0 : Math.floor(rand() * 4);
      top.push(-EYE_HEIGHT_M - level * STEP_M);
    }
  }

  const positions: number[] = [];
  const colors: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[], color: THREE.Color) => {
    for (const p of [a, b, c, a, c, d]) {
      positions.push(p[0], p[1], p[2]);
      colors.push(color.r, color.g, color.b);
    }
  };

  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const y = top[j * n + i];
      const x0 = -half + i * CELL_M;
      const x1 = x0 + CELL_M;
      const z0 = -half + j * CELL_M;
      const z1 = z0 + CELL_M;
      const b = BOTTOM_Y;
      // 반시계 방향이 바깥을 본다.
      quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], TOP); // 위
      quad([x0, b, z1], [x1, b, z1], [x1, y, z1], [x0, y, z1], SIDE); // +Z
      quad([x1, b, z0], [x0, b, z0], [x0, y, z0], [x1, y, z0], SIDE); // −Z
      quad([x1, b, z1], [x1, b, z0], [x1, y, z0], [x1, y, z1], SIDE); // +X
      quad([x0, b, z0], [x0, b, z1], [x0, y, z1], [x0, y, z0], SIDE); // −X
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

export interface Ground {
  readonly object: THREE.Mesh;
  dispose(): void;
}

export function createGround(): Ground {
  const geometry = buildGroundGeometry();
  const material = new THREE.MeshBasicMaterial({ vertexColors: true });
  const object = new THREE.Mesh(geometry, material);
  return {
    object,
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}
