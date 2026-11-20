import * as THREE from 'three';
import { expect, test } from 'vitest';
import { createBodiesLayer, moonSunLocal } from './bodies-layer';

const close = (v: THREE.Vector3) => [v.x, v.y, v.z].map((x) => Number(x.toFixed(9)) + 0);

function moonFacingViewerFrom(position: THREE.Vector3): THREE.Quaternion {
  const o = new THREE.Object3D();
  o.position.copy(position);
  o.lookAt(0, 0, 0);
  return o.quaternion;
}

test('full moon is lit facing the viewer, new moon facing away', () => {
  const q = moonFacingViewerFrom(new THREE.Vector3(0, 0, -100));
  const sun = new THREE.Vector3(1, 0, 0);
  expect(close(moonSunLocal(q, sun, 1))).toEqual([0, 0, 1]);
  expect(close(moonSunLocal(q, sun, 0))).toEqual([0, 0, -1]);
});

test('half moon is lit on the side towards the sun', () => {
  // 달은 북쪽 지평선, 해는 동쪽. 달을 보면 동쪽(+X)이 오른쪽이다.
  const q = moonFacingViewerFrom(new THREE.Vector3(0, 0, -100));
  const local = moonSunLocal(q, new THREE.Vector3(1, 0, 0), 0.5);
  // 원판의 자기 좌표에서 해 쪽 방향을 장면으로 되돌리면 동쪽이어야 한다.
  const scene = new THREE.Vector3(local.x, local.y, 0).applyQuaternion(q);
  expect(scene.x).toBeCloseTo(1, 9);
  expect(local.z).toBeCloseTo(0, 9);
});

test('the dark side of the moon follows the sky: opaque at night, see-through in daylight', () => {
  const layer = createBodiesLayer(1000);
  const moonMaterial = layer.object.children
    .map((c) => (c as THREE.Mesh).material as THREE.ShaderMaterial)
    .find((m) => m.uniforms?.uNight !== undefined)!;
  expect(moonMaterial.uniforms.uNight.value).toBe(1);
  layer.setGain(0);
  expect(moonMaterial.uniforms.uNight.value).toBe(0);
  layer.setGain(1);
  expect(moonMaterial.uniforms.uNight.value).toBe(1);
  layer.dispose();
});
