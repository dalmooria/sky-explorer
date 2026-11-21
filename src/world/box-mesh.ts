import * as THREE from 'three';

/** 축에 나란한 상자 하나. color 는 sRGB 16진수. */
export interface Box {
  min: [number, number, number];
  max: [number, number, number];
  color: number;
}

// 면마다 조금 다른 밝기(윗면이 가장 밝고 아랫면이 가장 어둡다). 빛은 따로 없고 꼭짓점 색만 쓴다.
const SHADE = { top: 1, bottom: 0.55, px: 0.85, nx: 0.7, pz: 0.8, nz: 0.92 } as const;

/** 상자들을 꼭짓점 색이 든 지오메트리 하나로 합친다. 반시계 방향이 바깥(terrain.ts 와 같다). */
export function boxesGeometry(boxes: readonly Box[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  for (const box of boxes) {
    const base = new THREE.Color(box.color) // three 0.187 의 생성자가 이미 sRGB 16진수를 선형으로 바꾼다;
    const [x0, y0, z0] = box.min;
    const [x1, y1, z1] = box.max;
    const quad = (a: number[], b: number[], c: number[], d: number[], shade: number) => {
      for (const p of [a, b, c, a, c, d]) {
        positions.push(p[0], p[1], p[2]);
        colors.push(base.r * shade, base.g * shade, base.b * shade);
      }
    };
    quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], SHADE.top);
    quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], SHADE.bottom);
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], SHADE.pz);
    quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], SHADE.nz);
    quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], SHADE.px);
    quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], SHADE.nx);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}
