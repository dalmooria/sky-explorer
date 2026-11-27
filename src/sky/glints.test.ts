import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import type { Star } from '../data/load';
import {
  brightGlintStars,
  createGlints,
  GLINT_DURATION_SEC,
  GLINT_MAX_MAG,
  GLINT_MEAN_INTERVAL_SEC,
  type GlintCandidate,
  type GlintFrame,
  visibleGlintCandidates,
} from './glints';
import { coreDiameterCss, glowRadiusCss } from './star-field';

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

const star = (id: number, raHours: number, decDeg: number, mag: number): Star => ({ id, hip: id, raHours, decDeg, mag, ci: 0.6, pmRaMasYr: 0, pmDecMasYr: 0 });

/** 하늘 묶음 좌표 = 장면 좌표(회전 없음)에서 위(+Y)를 향한 별 하나. */
const ONE: GlintCandidate = { dir: [0, 1, 0], color: [1, 1, 1], pointCss: 20 };
const frameOf = (candidates: readonly GlintCandidate[]): (() => GlintFrame) => () => ({ candidates, radPerCssPx: 0.001, up: [0, 0, -1] });

describe('brightGlintStars', () => {
  test('keeps only stars brighter than magnitude 2.5, with their point size on screen', () => {
    expect(GLINT_MAX_MAG).toBe(2.5);
    const list = brightGlintStars([star(1, 0, 0, 2.6), star(2, 1, 0, 2.49), star(3, 2, 0, -1.4), star(4, 3, 0, 2.5)], 1);
    expect(list.map((s) => s.mag)).toEqual([2.49, -1.4]);
    expect(list[1].pointCss).toBeCloseTo(coreDiameterCss(-1.4) + 2 * glowRadiusCss(-1.4, 1));
    // 품질 low(빛무리 배율 0.5)는 점이 작다
    expect(brightGlintStars([star(3, 2, 0, -1.4)], 0.5)[0].pointCss).toBeLessThan(list[1].pointCss);
  });
});

describe('visibleGlintCandidates', () => {
  /** 원점의 카메라가 장면의 남쪽(+Z) 30° 위를 본다. */
  function camera(azDeg: number, altDeg: number): THREE.PerspectiveCamera {
    const cam = new THREE.PerspectiveCamera(70, 1.5, 0.1, 10_000);
    cam.rotation.set((altDeg * Math.PI) / 180, (-azDeg * Math.PI) / 180, 0, 'YXZ');
    cam.updateMatrixWorld();
    return cam;
  }
  const dirAt = (azDeg: number, altDeg: number): [number, number, number] => {
    const az = (azDeg * Math.PI) / 180;
    const alt = (altDeg * Math.PI) / 180;
    return [Math.cos(alt) * Math.sin(az), Math.sin(alt), -Math.cos(alt) * Math.cos(az)];
  };
  const bright = (dir: [number, number, number]) => ({ dir, pm: [0, 0, 0] as [number, number, number], color: [1, 1, 1] as [number, number, number], mag: 1, pointCss: 18 });

  test('only stars above the horizon and inside the view', () => {
    const cam = camera(180, 20);
    const stars = [
      bright(dirAt(180, 20)), // 가운데
      bright(dirAt(200, 30)), // 화면 안
      bright(dirAt(0, 20)), // 뒤
      bright(dirAt(180, -5)), // 화면 안이지만 땅 아래
      bright(dirAt(260, 20)), // 옆으로 화면 밖
    ];
    const got = visibleGlintCandidates(stars, 0, new THREE.Matrix4(), cam);
    expect(got.map((c) => c.dir.map((x) => Math.round(x * 1e6) / 1e6))).toEqual([stars[0].dir, stars[1].dir].map((d) => d.map((x) => Math.round(x * 1e6) / 1e6)));
  });

  test('uses the sky rotation: the direction stays in the sky frame, the test is in the scene', () => {
    const cam = camera(180, 20);
    // 하늘 묶음을 Y 축으로 180° 돌린다: 하늘 좌표의 북쪽(0, 20) 별이 장면의 남쪽에 온다.
    const m = new THREE.Matrix4().makeRotationY(Math.PI);
    const s = bright(dirAt(0, 20));
    const got = visibleGlintCandidates([s], 0, m, cam);
    expect(got).toHaveLength(1);
    expect(got[0].dir).toEqual(s.dir);
  });
});

describe('glints', () => {
  test('a fixed random source makes the first glint appear at a known time and last 0.7 s', () => {
    expect(GLINT_MEAN_INTERVAL_SEC).toBe(5);
    expect(GLINT_DURATION_SEC).toBe(0.7);
    const glints = createGlints(900, () => 0.5);
    const frame = frameOf([ONE]);
    // 첫 간격 = −ln(1 − 0.5) × 5 ≈ 3.466초
    glints.update(0, true, 1, frame);
    expect(glints.object.visible).toBe(false);
    glints.update(3.4, true, 1, frame);
    expect(glints.object.visible).toBe(false);
    glints.update(3.5, true, 1, frame);
    expect(glints.object.visible).toBe(true);
    expect(glints.started).toBe(1);
    glints.update(3.466 + 0.69, true, 1, frame);
    expect(glints.object.visible).toBe(true);
    glints.update(3.466 + 0.71, true, 1, frame);
    expect(glints.object.visible).toBe(false);
    glints.dispose();
  });

  test('on average one every 5 seconds', () => {
    const glints = createGlints(900, seeded(20261127));
    const frame = frameOf([ONE]);
    for (let t = 0; t <= 5_000; t += 0.1) glints.update(t, true, 1, frame);
    // 기댓값 1000번(0.7초 동안 다음 시작은 건너뛰므로 조금 적다: 약 1000 × e^(−0.7/5) ≈ 870)
    expect(glints.started).toBeGreaterThan(780);
    expect(glints.started).toBeLessThan(1000);
    glints.dispose();
  });

  test('grows and shrinks over half a sine: largest in the middle, centred on the star, a single quad', () => {
    const glints = createGlints(900, () => 0.5);
    const frame = frameOf([ONE]);
    glints.update(0, true, 1, frame);
    const start = -Math.log(0.5) * GLINT_MEAN_INTERVAL_SEC;
    const halfWidth = (t: number) => {
      glints.update(t, true, 1, frame);
      const pos = glints.object.geometry.getAttribute('position');
      let max = 0;
      for (let i = 0; i < pos.count; i++) {
        expect(pos.getY(i)).toBeCloseTo(900, 3); // 별의 자리(위)에, 반지름 900
        max = Math.max(max, Math.abs(pos.getX(i)), Math.abs(pos.getZ(i)));
      }
      return max;
    };
    const early = halfWidth(start + 0.1 * GLINT_DURATION_SEC);
    const mid = halfWidth(start + 0.5 * GLINT_DURATION_SEC);
    const late = halfWidth(start + 0.9 * GLINT_DURATION_SEC);
    expect(mid).toBeGreaterThan(early);
    expect(mid).toBeGreaterThan(late);
    // 가장 클 때 폭은 별의 점(빛무리 포함)의 3배: 반폭 = 1.5 × 20 px × 0.001 rad/px × 900
    expect(mid).toBeCloseTo(900 * Math.tan(1.5 * 20 * 0.001), 3);
    const mesh = glints.object as THREE.Mesh;
    expect(mesh.geometry.getIndex()!.count).toBe(6); // 삼각형 2개
    expect((mesh.material as THREE.ShaderMaterial).blending).toBe(THREE.AdditiveBlending);
    glints.dispose();
  });

  test('picks one of the candidates with the injected random source', () => {
    const a: GlintCandidate = { dir: [1, 0, 0], color: [1, 1, 1], pointCss: 10 };
    const b: GlintCandidate = { dir: [0, 0, -1], color: [1, 0.9, 0.8], pointCss: 10 };
    const glints = createGlints(900, () => 0.75); // 간격과 고르기 모두 0.75: floor(0.75 × 2) = 1 → b
    glints.update(0, true, 1, frameOf([a, b]));
    glints.update(-Math.log(0.25) * 5 + 0.3, true, 1, frameOf([a, b]));
    expect(glints.object.visible).toBe(true);
    const pos = glints.object.geometry.getAttribute('position');
    let z = 0;
    for (let i = 0; i < pos.count; i++) z += pos.getZ(i) / pos.count;
    expect(z).toBeCloseTo(-900, 3);
    const color = ((glints.object as THREE.Mesh).material as THREE.ShaderMaterial).uniforms.uColor.value as THREE.Color;
    expect(color.toArray()).toEqual([1, 0.9, 0.8]);
    glints.dispose();
  });

  test('no candidates: this one is skipped, the next can still come', () => {
    const glints = createGlints(900, () => 0.5);
    let list: GlintCandidate[] = [];
    const frame = () => ({ candidates: list, radPerCssPx: 0.001, up: [0, 0, -1] as [number, number, number] });
    glints.update(0, true, 1, frame);
    glints.update(3.6, true, 1, frame);
    expect(glints.object.visible).toBe(false);
    expect(glints.started).toBe(0);
    list = [ONE];
    glints.update(7.0, true, 1, frame); // 다음 시작 ≈ 6.93초
    expect(glints.object.visible).toBe(true);
    expect(glints.started).toBe(1);
    glints.dispose();
  });

  test('candidates are only asked for when a glint starts', () => {
    const glints = createGlints(900, () => 0.5);
    let asked = 0;
    const frame = () => {
      asked++;
      return { candidates: [ONE], radPerCssPx: 0.001, up: [0, 0, -1] as [number, number, number] };
    };
    for (let t = 0; t < 3.4; t += 0.016) glints.update(t, true, 1, frame);
    expect(asked).toBe(0);
    glints.update(3.5, true, 1, frame);
    expect(asked).toBe(1);
    for (let t = 3.5; t < 4; t += 0.016) glints.update(t, true, 1, frame);
    expect(asked).toBe(1);
    glints.dispose();
  });

  test('switched off: none start, and one showing disappears at once', () => {
    const glints = createGlints(900, () => 0.5);
    const frame = frameOf([ONE]);
    glints.update(0, true, 1, frame);
    glints.update(3.5, true, 1, frame);
    expect(glints.object.visible).toBe(true);
    glints.update(3.6, false, 1, frame);
    expect(glints.object.visible).toBe(false);
    for (let t = 3.6; t < 100; t += 0.1) glints.update(t, false, 1, frame);
    expect(glints.object.visible).toBe(false);
    expect(glints.started).toBe(1);
    glints.dispose();
  });

  test('a bright sky (star gain 0) starts none', () => {
    const glints = createGlints(900, () => 0.5);
    const frame = frameOf([ONE]);
    for (let t = 0; t < 100; t += 0.1) glints.update(t, true, 0, frame);
    expect(glints.started).toBe(0);
    expect(glints.object.visible).toBe(false);
    glints.dispose();
  });

  test('after a hidden-tab catch-up a glint that would already be over is neither shown nor counted', () => {
    const glints = createGlints(900, () => 0.5);
    const frame = frameOf([ONE]);
    glints.update(0, true, 1, frame);
    glints.update(10.6, true, 1, frame); // 시작 3.47, 6.93, 10.40(+0.7 = 11.1 > 10.6: 이것은 보인다)
    expect(glints.started).toBe(1);
    const g2 = createGlints(900, () => 0.5);
    g2.update(0, true, 1, frame);
    g2.update(12, true, 1, frame); // 3.47, 6.93, 10.40 모두 끝났다
    expect(g2.started).toBe(0);
    expect(g2.object.visible).toBe(false);
    glints.dispose();
    g2.dispose();
  });
});
