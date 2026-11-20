import { decode } from 'jpeg-js';
import { describe, expect, test } from 'vitest';
import jpegDataUrl from '../../public/data/milky-way.jpg?inline';
import type * as THREE from 'three';
import { buildMilkyWayGeometry, createMilkyWay, equatorialToUv, luminance255, uvToPixel } from './milky-way';

const DEG = Math.PI / 180;

function readJpeg() {
  const bin = atob(jpegDataUrl.slice(jpegDataUrl.indexOf(',') + 1));
  return decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)), { useTArray: true });
}
const image = readJpeg();

/** equatorialToUv 가 가리키는 자리 둘레 13 × 13 픽셀의 평균 밝기(0~255). 가로는 둘러 감는다. */
function brightnessAt(raHours: number, decDeg: number): number {
  const [u, v] = equatorialToUv(raHours, decDeg);
  const [cx, cy] = uvToPixel(u, v, image.width, image.height);
  let sum = 0;
  let n = 0;
  for (let dy = -6; dy <= 6; dy++) {
    const y = Math.min(image.height - 1, Math.max(0, cy + dy));
    for (let dx = -6; dx <= 6; dx++) {
      const x = (((cx + dx) % image.width) + image.width) % image.width;
      const o = (y * image.width + x) * 4;
      sum += luminance255(image.data[o], image.data[o + 1], image.data[o + 2]);
      n++;
    }
  }
  return sum / n;
}

const GALACTIC_CENTRE = brightnessAt(17.761, -29.0);
const NORTH_GALACTIC_POLE = brightnessAt(12.857, 27.1);
const MIRRORED_CENTRE = brightnessAt(6.239, -29.0);

describe('milky-way.jpg', () => {
  test('is the 1024 × 512 equatorial picture', () => {
    expect(image.width).toBe(1024);
    expect(image.height).toBe(512);
  });

  test('the galactic centre is brighter than the north galactic pole', () => {
    expect(GALACTIC_CENTRE).toBeGreaterThan(NORTH_GALACTIC_POLE);
    // 사전 검증 값 107.9 와 11.1 근처인지(밝기 식이나 좌표가 크게 어긋나면 여기서 걸린다).
    expect(GALACTIC_CENTRE).toBeGreaterThan(80);
    expect(NORTH_GALACTIC_POLE).toBeLessThan(30);
  });

  test('not mirrored: the centre is at least twice as bright as its RA mirror image', () => {
    expect(GALACTIC_CENTRE).toBeGreaterThanOrEqual(2 * MIRRORED_CENTRE);
  });
});

describe('equatorialToUv', () => {
  test('the centre of the picture is RA 0h, and RA grows to the left', () => {
    expect(equatorialToUv(0, 0)).toEqual([0.5, 0.5]);
    expect(equatorialToUv(6, 0)[0]).toBeCloseTo(0.25, 12);
    expect(equatorialToUv(18, 0)[0]).toBeCloseTo(0.75, 12);
    expect(equatorialToUv(24, 0)[0]).toBeCloseTo(0.5, 12);
  });

  test('v = 1 is the north celestial pole, the top row of the picture', () => {
    expect(equatorialToUv(0, 90)[1]).toBe(1);
    expect(equatorialToUv(0, -90)[1]).toBe(0);
    expect(uvToPixel(0.5, 1, 1024, 512)).toEqual([512, 0]);
    expect(uvToPixel(0, 0, 1024, 512)).toEqual([0, 511]);
  });
});

describe('Milky Way sphere uses equatorialToUv', () => {
  const geometry = buildMilkyWayGeometry();
  const pos = geometry.getAttribute('position');
  const uv = geometry.getAttribute('uv');

  test('is low-poly', () => {
    expect(geometry.index!.count / 3).toBeLessThanOrEqual(3000);
  });

  test('every triangle faces the inside of the sphere (drawn with FrontSide, one pass)', () => {
    const idx = geometry.index!;
    const p = (k: number) => [pos.getX(k), pos.getY(k), pos.getZ(k)];
    for (let t = 0; t < idx.count; t += 3) {
      const [a, b, c] = [p(idx.getX(t)), p(idx.getX(t + 1)), p(idx.getX(t + 2))];
      const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const centroid = [a[0] + b[0] + c[0], a[1] + b[1] + c[1], a[2] + b[2] + c[2]];
      expect(n[0] * centroid[0] + n[1] * centroid[1] + n[2] * centroid[2]).toBeLessThan(0);
    }
  });

  test('every vertex UV equals equatorialToUv of its own direction', () => {
    let worst = 0;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      expect(Math.hypot(x, y, z)).toBeCloseTo(1, 5);
      const decDeg = Math.asin(Math.max(-1, Math.min(1, z))) / DEG;
      const raHours = ((Math.atan2(y, x) / DEG / 15) % 24 + 24) % 24;
      const [u, v] = equatorialToUv(raHours, decDeg);
      expect(uv.getY(i)).toBeCloseTo(v, 5);
      if (Math.abs(z) > 0.99999) continue; // 극에서는 적경이 정해지지 않는다
      const du = Math.abs(uv.getX(i) - u);
      worst = Math.max(worst, Math.min(du, 1 - du)); // 이음매에서 u = 0 과 1 은 같은 자리
    }
    expect(worst).toBeLessThan(1e-5);
  });
});

describe('Milky Way texture', () => {
  test('is uploaded with flipY = true, so the top row of the picture (north pole) is v = 1 as equatorialToUv says', () => {
    const milkyWay = createMilkyWay(1000);
    milkyWay.setImage({ width: 2, height: 1 } as unknown as TexImageSource);
    const texture = (milkyWay.object.material as THREE.ShaderMaterial).uniforms.uMap.value as THREE.Texture;
    expect(texture).not.toBeNull();
    expect(texture.flipY).toBe(true);
    // equatorialToUv 의 약속: 북극은 v = 1, uvToPixel 은 v = 1 을 그림의 맨 윗줄(y = 0)로 읽는다.
    expect(equatorialToUv(0, 90)[1]).toBe(1);
    expect(uvToPixel(0.5, 1, 1024, 512)[1]).toBe(0);
    milkyWay.dispose();
  });
});
