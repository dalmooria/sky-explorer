import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import { targetHorizontal } from '../astro/target-position';
import { PLACES } from '../data/places';
import { needsMarker, TARGETS } from '../targets/targets';
import { horizontalToScene } from './orientation';
import { createTargetMarkers, MARKER_DIAMETER_CSS_PX, MARKER_RING_CSS_PX } from './target-markers';

const RADIUS = 1000;
const place = PLACES[0];
const when = new Date('2026-11-20T12:00:00Z');

function positions(m: ReturnType<typeof createTargetMarkers>): Float32Array {
  return (m.object.geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
}

describe('target markers (R10)', () => {
  test('one marker per target that needs one, in the direction targetHorizontal gives', () => {
    const m = createTargetMarkers(RADIUS);
    m.update(place, when);
    const want = TARGETS.filter(needsMarker);
    expect(m.ids).toEqual(want.map((t) => t.id));
    const p = positions(m);
    expect(p.length).toBe(want.length * 3);
    want.forEach((t, i) => {
      const e = horizontalToScene(targetHorizontal(t, place, when), RADIUS);
      expect(p[i * 3]).toBeCloseTo(e[0], 2);
      expect(p[i * 3 + 1]).toBeCloseTo(e[1], 2);
      expect(p[i * 3 + 2]).toBeCloseTo(e[2], 2);
    });
    expect(m.ids).toContain('uranus');
    expect(m.ids).toContain('neptune');
    for (const id of ['moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn']) expect(m.ids).not.toContain(id);
  });

  test('Uranus and Neptune are placed again on every update', () => {
    const m = createTargetMarkers(RADIUS);
    m.update(place, when);
    const i = m.ids.indexOf('uranus');
    const before = Array.from(positions(m).slice(i * 3, i * 3 + 3));
    m.update(place, new Date(when.getTime() + 6 * 3_600_000));
    const after = Array.from(positions(m).slice(i * 3, i * 3 + 3));
    expect(after).not.toEqual(before);
    const t = TARGETS.find((x) => x.id === 'uranus')!;
    const e = horizontalToScene(targetHorizontal(t, place, new Date(when.getTime() + 6 * 3_600_000)), RADIUS);
    expect(after[1]).toBeCloseTo(e[1], 2);
  });

  test('one draw call: a single Points object, tested against depth but not writing it, transparent', () => {
    const m = createTargetMarkers(RADIUS);
    expect(m.object).toBeInstanceOf(THREE.Points);
    const mat = m.object.material as THREE.ShaderMaterial;
    expect(mat.depthTest).toBe(true);
    expect(mat.depthWrite).toBe(false);
    expect(mat.transparent).toBe(true);
    expect(m.object.frustumCulled).toBe(false);
  });

  test('a marker is a hollow ring that is dropped below the horizon', () => {
    const m = createTargetMarkers(RADIUS);
    const mat = m.object.material as THREE.ShaderMaterial;
    expect(mat.fragmentShader).toMatch(/if \(vUp < 0\.0\) discard/);
    // 속이 빈 고리: 안쪽 반지름 아래는 버린다.
    expect(mat.fragmentShader).toMatch(/d < vInner/);
    expect(MARKER_DIAMETER_CSS_PX).toBe(14);
    expect(MARKER_RING_CSS_PX).toBe(1.5);
    // 지평선 아래 대상은 장면의 y 가 음수다.
    m.update(place, when);
    const p = positions(m);
    const below = TARGETS.filter(needsMarker).map((t) => targetHorizontal(t, place, when).altDeg < 0);
    expect(below.some(Boolean)).toBe(true);
    below.forEach((b, i) => expect(p[i * 3 + 1] < 0).toBe(b));
  });

  test('daylight fades it with the same gain as the constellation lines', () => {
    const m = createTargetMarkers(RADIUS);
    const u = (m.object.material as THREE.ShaderMaterial).uniforms;
    m.setGain(1);
    const full = u.uOpacity.value as number;
    expect(full).toBeGreaterThan(0);
    m.setGain(0.4);
    expect(u.uOpacity.value).toBeCloseTo(full * 0.4, 6);
    m.setGain(0);
    expect(u.uOpacity.value).toBe(0);
    m.setGain(Number.NaN);
    expect(u.uOpacity.value).toBe(0);
  });

  test('point size follows the pixel ratio and respects the device limit', () => {
    const m = createTargetMarkers(RADIUS);
    const u = (m.object.material as THREE.ShaderMaterial).uniforms;
    m.setPixelRatio(2);
    m.setPointSizeLimit(63);
    expect(u.uPixelRatio.value).toBe(2);
    expect(u.uMaxPointSize.value).toBe(63);
    expect((m.object.material as THREE.ShaderMaterial).vertexShader).toMatch(/clamp\(/);
  });
});
