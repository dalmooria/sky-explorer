import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import { horizontalToScene, orientCamera, rotationMatrix } from './orientation';

const close = (v: number[]) => v.map((x) => expect.closeTo(x, 9));

function screenX(camera: THREE.PerspectiveCamera, azDeg: number, altDeg: number): number {
  const [x, y, z] = horizontalToScene({ azDeg, altDeg }, 100);
  return new THREE.Vector3(x, y, z).project(camera).x;
}

describe('horizontalToScene', () => {
  test('axes', () => {
    expect(horizontalToScene({ azDeg: 0, altDeg: 0 })).toEqual(close([0, 0, -1])); // 북
    expect(horizontalToScene({ azDeg: 90, altDeg: 0 })).toEqual(close([1, 0, 0])); // 동
    expect(horizontalToScene({ azDeg: 0, altDeg: 90 })).toEqual(close([0, 1, 0])); // 천정
  });

  test('radius scales the vector', () => {
    expect(horizontalToScene({ azDeg: 180, altDeg: 0 }, 10)).toEqual(close([0, 0, 10])); // 남
  });
});

describe('orientCamera', () => {
  test('facing south, east is on the left', () => {
    const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 2000);
    orientCamera(camera, { azDeg: 180, altDeg: 20, fovDeg: 70 });
    expect(screenX(camera, 135, 20)).toBeLessThan(0);
    expect(screenX(camera, 225, 20)).toBeGreaterThan(0);
  });

  test('looks exactly at the requested azimuth and altitude', () => {
    const camera = new THREE.PerspectiveCamera(70, 1.5, 0.1, 2000);
    orientCamera(camera, { azDeg: 250, altDeg: 35, fovDeg: 60 });
    const [x, y, z] = horizontalToScene({ azDeg: 250, altDeg: 35 }, 100);
    const p = new THREE.Vector3(x, y, z).project(camera);
    expect(p.x).toBeCloseTo(0, 9);
    expect(p.y).toBeCloseTo(0, 9);
    expect(camera.fov).toBe(60);
  });

  test('higher altitude appears higher on screen', () => {
    const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 2000);
    orientCamera(camera, { azDeg: 0, altDeg: 30, fovDeg: 70 });
    const [x, y, z] = horizontalToScene({ azDeg: 0, altDeg: 45 }, 100);
    expect(new THREE.Vector3(x, y, z).project(camera).y).toBeGreaterThan(0);
  });
});

describe('rotationMatrix', () => {
  test('applies the row-major 3x3 as v_scene = M · v', () => {
    const m = rotationMatrix([0, -1, 0, 1, 0, 0, 0, 0, 1]);
    const v = new THREE.Vector3(1, 0, 0).applyMatrix4(m);
    expect([v.x, v.y, v.z]).toEqual(close([0, 1, 0]));
  });
});
