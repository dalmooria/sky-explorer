import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import { bodyState } from '../astro/bodies';
import { PLACES } from '../data/places';
import { createBodiesLayer, GLOW_SIZE_CSS_PX, moonSunLocal } from './bodies-layer';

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

describe('sun and moon discs', () => {
  const place = PLACES[0];
  // 서울 정오(해가 높다)와 밤 21:00(달이 떠 있을 수 있다) 둘 다 본다.
  const times = [new Date('2026-11-20T03:00:00Z'), new Date('2026-11-20T12:00:00Z')];

  test.each(times)('are drawn at their true angular radius (scale 1) at %s', (when) => {
    const layer = createBodiesLayer(1000);
    layer.update(place, when);
    for (const id of ['sun', 'moon'] as const) {
      const mesh = layer.object.getObjectByName(`${id}-disc`) as THREE.Mesh;
      const trueRadiusRad = (bodyState(id, place, when).angularDiameterArcsec / 3600 / 2) * (Math.PI / 180);
      const drawnRadiusRad = Math.atan(mesh.scale.x / 2 / mesh.position.length());
      expect(mesh.scale.y).toBe(mesh.scale.x);
      expect(drawnRadiusRad / trueRadiusRad).toBeCloseTo(1, 9);
    }
    layer.dispose();
  });

  test('the glow is additive, writes no depth and is drawn before the discs', () => {
    const layer = createBodiesLayer(1000);
    const glow = layer.object.getObjectByName('sun-moon-glow') as THREE.Points;
    const material = glow.material as THREE.ShaderMaterial;
    expect(material.blending).toBe(THREE.AdditiveBlending);
    expect(material.depthWrite).toBe(false);
    expect(material.transparent).toBe(true);
    for (const id of ['sun', 'moon']) {
      expect(glow.renderOrder).toBeLessThan(layer.object.getObjectByName(`${id}-disc`)!.renderOrder);
    }
    layer.dispose();
  });

  test('the glow sits on the sun and the moon and keeps at least one device pixel', () => {
    const layer = createBodiesLayer(1000);
    const when = times[1];
    layer.update(place, when);
    const glow = layer.object.getObjectByName('sun-moon-glow') as THREE.Points;
    const pos = glow.geometry.getAttribute('position');
    ['sun-disc', 'moon-disc'].forEach((name, i) => {
      const disc = layer.object.getObjectByName(name)!;
      expect(new THREE.Vector3().fromBufferAttribute(pos, i).distanceTo(disc.position)).toBeLessThan(1e-3);
    });
    const u = (glow.material as THREE.ShaderMaterial).uniforms;
    layer.setPixelRatio(2);
    layer.setPointSizeLimit(0);
    expect(u.uPixelRatio.value).toBe(2);
    expect(u.uSize.value).toBe(GLOW_SIZE_CSS_PX);
    expect(u.uMaxPointSize.value).toBeGreaterThanOrEqual(1);
    expect((glow.material as THREE.ShaderMaterial).vertexShader).toMatch(/clamp\([^;]*1\.0/);
    layer.dispose();
  });
});
