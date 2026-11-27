import { describe, expect, test } from 'vitest';
import * as THREE from 'three';
import { createMeteors, METEOR_MEAN_INTERVAL_SEC, meteorOrigin, type MeteorView } from './meteors';

/** 시험의 기본 시선: 남쪽 30° 위, 세로 시야 70°, 가로가 긴 화면. */
const VIEW: MeteorView = { azDeg: 180, altDeg: 30, fovDeg: 70, aspect: 1.6 };
const DEG = Math.PI / 180;
const altOf = (v: THREE.Vector3) => Math.asin(v.y / v.length()) / DEG;
/** 시선의 카메라 축(장면 좌표: 북 −Z, 동 +X, 위 +Y)에서 잰 가로·세로 각(도). 원근 투영과 같은 식(gnomonic). */
function offsetFromView(d: THREE.Vector3, view: MeteorView): { x: number; y: number } {
  const az = view.azDeg * DEG;
  const alt = view.altDeg * DEG;
  const f = new THREE.Vector3(Math.cos(alt) * Math.sin(az), Math.sin(alt), -Math.cos(alt) * Math.cos(az));
  const r = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
  const u = new THREE.Vector3().crossVectors(r, f);
  const n = d.clone().normalize();
  return { x: Math.atan2(n.dot(r), n.dot(f)) / DEG, y: Math.atan2(n.dot(u), n.dot(f)) / DEG };
}
const hFov = (v: MeteorView) => (2 * Math.atan(Math.tan((v.fovDeg * DEG) / 2) * v.aspect)) / DEG;

/** 결정적 난수(mulberry32). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('meteors', () => {
  test('a fixed random source makes the first meteor appear at a known time', () => {
    const meteors = createMeteors(900, () => 0.5);
    // 첫 간격 = −ln(1 − 0.5) × 20 ≈ 13.86초
    meteors.update(0, true, 1, VIEW);
    expect(meteors.object.visible).toBe(false);
    meteors.update(13.7, true, 1, VIEW);
    expect(meteors.object.visible).toBe(false);
    meteors.update(13.9, true, 1, VIEW);
    expect(meteors.object.visible).toBe(true);
    expect(meteors.started).toBe(1);
    // 한 번은 1초 안에 끝난다.
    meteors.update(15, true, 1, VIEW);
    expect(meteors.object.visible).toBe(false);
    meteors.dispose();
  });

  test('the streak starts at least 10° above the horizon and has finite vertices', () => {
    // 시작 고도를 10° 로 자르고 길이(최대 18°)는 그대로 두었으므로 머리는 지평선 아래로 내려갈 수 있다: 그 부분은 셰이더가 버린다(vUp < 0).
    // 그래서 모든 꼭짓점이 아니라 처음 보이는 프레임의 꼬리(= 시작점)가 10° 위인지 본다.
    const meteors = createMeteors(900, seeded(7));
    const low: MeteorView = { azDeg: 90, altDeg: 0, fovDeg: 70, aspect: 1.6 }; // 지평선을 보면 시작점이 아래로 많이 나온다
    let seen = 0;
    let wasVisible = false;
    for (let t = 0; t < 2000; t += 0.05) {
      meteors.update(t, true, 1, low);
      const visible = meteors.object.visible;
      if (!visible) {
        wasVisible = false;
        continue;
      }
      const pos = meteors.object.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true);
      if (!wasVisible) {
        seen++;
        const tail = new THREE.Vector3(pos.getX(0) + pos.getX(1), pos.getY(0) + pos.getY(1), pos.getZ(0) + pos.getZ(1)).multiplyScalar(0.5);
        expect(altOf(tail)).toBeGreaterThan(10 - 1e-6);
      }
      wasVisible = true;
    }
    expect(seen).toBeGreaterThan(50);
    meteors.dispose();
  });

  test('on average one every 20 seconds', () => {
    expect(METEOR_MEAN_INTERVAL_SEC).toBe(20);
    const meteors = createMeteors(900, seeded(20261121));
    const duration = 20_000;
    for (let t = 0; t <= duration; t += 0.25) meteors.update(t, true, 1, VIEW);
    // 기댓값 1000번, 표준편차 약 32번.
    expect(meteors.started).toBeGreaterThan(900);
    expect(meteors.started).toBeLessThan(1100);
    meteors.dispose();
  });

  test('switched off: none start, and one in flight disappears at once', () => {
    const meteors = createMeteors(900, () => 0.5);
    meteors.update(0, true, 1, VIEW);
    meteors.update(13.9, true, 1, VIEW);
    expect(meteors.object.visible).toBe(true);
    meteors.update(14.0, false, 1, VIEW);
    expect(meteors.object.visible).toBe(false);
    for (let t = 14; t < 500; t += 0.25) meteors.update(t, false, 1, VIEW);
    expect(meteors.object.visible).toBe(false);
    expect(meteors.started).toBe(1);
    meteors.dispose();
  });

  test('nothing is drawn when the sky is too bright for meteors', () => {
    const meteors = createMeteors(900, () => 0.5);
    meteors.update(0, true, 0, VIEW);
    meteors.update(13.9, true, 0, VIEW);
    expect(meteors.object.visible).toBe(false);
    meteors.dispose();
  });

  test('a meteor that would already be over after a hidden-tab catch-up is neither shown nor counted', () => {
    const meteors = createMeteors(900, () => 0.5);
    meteors.update(0, true, 1, VIEW);
    // 첫 별똥별(13.86초 시작, 0.7초)은 100초에는 이미 끝났다. 다음 시작(약 27.7초, 41.6초, … 97.0초)도 마찬가지다.
    meteors.update(100, true, 1, VIEW);
    expect(meteors.object.visible).toBe(false);
    expect(meteors.started).toBe(0);
    meteors.dispose();
  });

  test('the start point lies in the view: within ±40% of the horizontal and vertical field of view from its centre', () => {
    for (const view of [VIEW, { azDeg: 10, altDeg: 55, fovDeg: 70, aspect: 0.5625 }, { azDeg: 300, altDeg: 25, fovDeg: 40, aspect: 1.78 }]) {
      for (const [u, v] of [[0, 0], [0, 0.999999], [0.999999, 0], [0.999999, 0.999999], [0.5, 0.5], [0.25, 0.8]]) {
        const d = meteorOrigin(view, u, v);
        expect(d.length()).toBeCloseTo(1, 9);
        const o = offsetFromView(d, view);
        expect(Math.abs(o.x)).toBeLessThanOrEqual(0.4 * hFov(view) + 1e-6);
        expect(Math.abs(o.y)).toBeLessThanOrEqual(0.4 * view.fovDeg + 1e-6);
      }
      // 가운데(0.5, 0.5)는 시선 그대로
      const c = offsetFromView(meteorOrigin(view, 0.5, 0.5), view);
      expect(c.x).toBeCloseTo(0, 9);
      expect(c.y).toBeCloseTo(0, 9);
    }
    // 끝(0 과 1 가까이)은 ±40% 에 닿는다: 화면 가장자리까지 쓰지 않고 그 안쪽을 고루 쓴다.
    const edge = offsetFromView(meteorOrigin(VIEW, 0, 0.5), VIEW);
    expect(edge.x).toBeCloseTo(-0.4 * hFov(VIEW), 6);
  });

  test('the start point is cut to 10° above the horizon when the view looks low', () => {
    const low: MeteorView = { azDeg: 200, altDeg: 0, fovDeg: 70, aspect: 1.6 };
    for (const v of [0, 0.2, 0.5]) {
      const d = meteorOrigin(low, 0.3, v);
      expect(altOf(d)).toBeCloseTo(10, 9);
    }
    // 위쪽 끝은 자르지 않는다
    expect(altOf(meteorOrigin(low, 0.3, 0.999999))).toBeGreaterThan(20);
  });

  test('a meteor starts where the view looks: its tail at the first visible frame is in view', () => {
    const view: MeteorView = { azDeg: 45, altDeg: 40, fovDeg: 70, aspect: 1.6 };
    const meteors = createMeteors(900, seeded(11));
    let checked = 0;
    let wasVisible = false;
    for (let t = 0; t < 2000; t += 0.05) {
      meteors.update(t, true, 1, view);
      if (!meteors.object.visible) {
        wasVisible = false;
        continue;
      }
      if (!wasVisible) {
        const pos = meteors.object.geometry.getAttribute('position');
        const tail = new THREE.Vector3(pos.getX(0) + pos.getX(1), pos.getY(0) + pos.getY(1), pos.getZ(0) + pos.getZ(1));
        const o = offsetFromView(tail, view);
        expect(Math.abs(o.x)).toBeLessThanOrEqual(0.4 * hFov(view) + 0.01);
        expect(Math.abs(o.y)).toBeLessThanOrEqual(0.4 * view.fovDeg + 0.01);
        checked++;
      }
      wasVisible = true;
    }
    expect(checked).toBeGreaterThan(50);
    meteors.dispose();
  });

  test('looking straight up, a meteor that starts at the zenith still has finite vertices', () => {
    const meteors = createMeteors(900, () => 0.5);
    const zenith: MeteorView = { azDeg: 0, altDeg: 90, fovDeg: 70, aspect: 1 };
    meteors.update(0, true, 1, zenith);
    meteors.update(14.0, true, 1, zenith);
    expect(meteors.object.visible).toBe(true);
    const pos = meteors.object.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true);
    meteors.dispose();
  });
});
