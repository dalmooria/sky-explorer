import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import { skyRotation, starAtEpoch, starHorizontal, yearsSinceJ2000 } from '../astro/stars';
import type { Place } from '../astro/types';
import type { Star } from '../data/load';
import { horizontalToScene, rotationMatrix } from './orientation';
import { QUALITY_SETTINGS } from './quality';
import {
  buildStarAttributes,
  createStarField,
  directionAt,
  glowRadiusCss,
  haloAlpha,
  peakAlpha,
  TWINKLE_MAX_MAG,
  twinkleAmplitude,
} from './star-field';
import raw from '../../public/data/stars.v1.json';

const DEG = Math.PI / 180;
const stars: Star[] = (raw.stars as (number | null)[][]).map((r) => ({
  id: r[0]!,
  hip: r[1],
  raHours: r[2]!,
  decDeg: r[3]!,
  mag: r[4]!,
  ci: r[5],
  pmRaMasYr: r[6]!,
  pmDecMasYr: r[7]!,
}));
const attrs = buildStarAttributes(stars);

const seoul: Place = { id: 'seoul', nameKo: '서울', latDeg: 37.57, lonDeg: 126.98, elevationM: 50, timeZone: 'Asia/Seoul' };
const sydney: Place = { id: 'sydney', nameKo: '시드니', latDeg: -33.87, lonDeg: 151.21, elevationM: 50, timeZone: 'Australia/Sydney' };

function unit(raHours: number, decDeg: number): [number, number, number] {
  const ra = raHours * 15 * DEG;
  const dec = decDeg * DEG;
  return [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
}
function angleDeg(a: number[], b: number[]): number {
  const cross = Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return Math.atan2(cross, dot) / DEG;
}

const EPOCHS = [new Date('1900-01-01T00:00:00Z'), new Date('2100-12-31T23:59:00Z')];

describe('star attributes', () => {
  test('one vertex per star, nothing dropped', () => {
    expect(stars.length).toBe(8920);
    expect(attrs.position.length).toBe(stars.length * 3);
    expect(attrs.pm.length).toBe(stars.length * 3);
    expect(attrs.mag.length).toBe(stars.length);
    expect(attrs.color.length).toBe(stars.length * 3);
  });

  test('null colour index is drawn white', () => {
    const i = stars.findIndex((s) => s.ci === null);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(Array.from(attrs.color.slice(i * 3, i * 3 + 3))).toEqual([1, 1, 1]);
  });
});

describe('shader proper motion agrees with starAtEpoch', () => {
  test.each([
    ['Groombridge 1830', 57939],
    ['Alpha Centauri A', 71683],
    ['61 Cygni A', 104214],
  ])('%s at 1900 and 2100', (_name, hip) => {
    const i = stars.findIndex((s) => s.hip === hip);
    expect(i).toBeGreaterThanOrEqual(0);
    for (const when of EPOCHS) {
      const ref = starAtEpoch(stars[i], when);
      const mine = directionAt(attrs, i, yearsSinceJ2000(when));
      expect(angleDeg(mine, unit(ref.raHours, ref.decDeg))).toBeLessThan(0.001);
    }
  });

  test('every star in the catalogue within 0.01° over 1900–2100', () => {
    let worst = 0;
    for (const when of EPOCHS) {
      const years = yearsSinceJ2000(when);
      for (let i = 0; i < stars.length; i++) {
        const ref = starAtEpoch(stars[i], when);
        worst = Math.max(worst, angleDeg(directionAt(attrs, i, years), unit(ref.raHours, ref.decDeg)));
      }
    }
    expect(worst).toBeLessThan(0.01);
  });

  test('Groombridge 1830 actually moves (proper motion is applied)', () => {
    const i = stars.findIndex((s) => s.hip === 57939);
    expect(i).toBeGreaterThanOrEqual(0);
    const a = directionAt(attrs, i, yearsSinceJ2000(EPOCHS[0]));
    const b = directionAt(attrs, i, yearsSinceJ2000(EPOCHS[1]));
    expect(angleDeg(a, b)).toBeGreaterThan(0.3);
  });
});

describe('rotated star direction matches starHorizontal (no mirrored or transposed sky)', () => {
  const samples = [32349 /* Sirius */, 11767 /* Polaris */, 91262 /* Vega */, 30438 /* Canopus */, 57939];
  for (const place of [seoul, sydney]) {
    for (const iso of ['1900-03-01T12:00:00Z', '2026-11-20T12:00:00Z', '2100-09-01T12:00:00Z']) {
      test(`${place.id} ${iso}`, () => {
        const when = new Date(iso);
        const m = rotationMatrix(skyRotation(place, when));
        for (const hip of samples) {
          const i = stars.findIndex((s) => s.hip === hip);
          const [x, y, z] = directionAt(attrs, i, yearsSinceJ2000(when));
          const v = new THREE.Vector3(x, y, z).applyMatrix4(m);
          const ref = horizontalToScene(starHorizontal(stars[i], place, when));
          expect(angleDeg([v.x, v.y, v.z], ref)).toBeLessThan(0.01);
        }
      });
    }
  }
});

describe('docs/verification/stars-vs-stellarium.md table (Seoul 2026-11-20 21:00 local = 12:00Z)', () => {
  // 위 문서의 표는 이 값들이다. 값이 바뀌면 문서도 고친다.
  test.each([
    ['Vega', 91262, 301.25, 24.46],
    ['Capella', 24608, 56.03, 36.73],
    ['Rigel', 24436, 107.33, 8.61],
    ['Betelgeuse', 27989, 88.54, 10.32],
    ['Altair', 97649, 263.92, 22.46],
  ])('%s', (_name, hip, az, alt) => {
    const s = stars.find((x) => x.hip === hip)!;
    const h = starHorizontal(s, seoul, new Date('2026-11-20T12:00:00Z'));
    expect(h.azDeg).toBeCloseTo(az, 2);
    expect(h.altDeg).toBeCloseTo(alt, 2);
  });
});

describe('glow and twinkle (Task 8)', () => {
  test('glow radius grows with brightness and is zero for faint stars', () => {
    const mags = [-1.5, -0.5, 0, 1, 2, 3, 3.4, 4, 5, 6.5];
    const radii = mags.map((m) => glowRadiusCss(m, 1));
    for (let i = 1; i < radii.length; i++) expect(radii[i]).toBeLessThanOrEqual(radii[i - 1]);
    expect(radii[0]).toBeGreaterThan(radii[3]);
    expect(glowRadiusCss(5, 1)).toBe(0);
  });

  test('star brightness stays monotonic and continuous where the glow begins', () => {
    expect(haloAlpha(4)).toBe(0);
    expect(Math.abs(peakAlpha(3.99) - peakAlpha(4.01))).toBeLessThan(0.02);
    for (let m = -1.5; m < 6.5; m += 0.05) expect(peakAlpha(m)).toBeGreaterThan(peakAlpha(m + 0.05));
  });

  test('low quality halves the glow radius', () => {
    for (const m of [-1.5, 0, 2, 3.3]) {
      expect(glowRadiusCss(m, QUALITY_SETTINGS.low.glowScale)).toBeCloseTo(glowRadiusCss(m, QUALITY_SETTINGS.high.glowScale) / 2, 10);
    }
  });

  test('only stars brighter than magnitude 3.4 twinkle', () => {
    expect(TWINKLE_MAX_MAG).toBe(3.4);
    expect(twinkleAmplitude(3.39, 0.5)).toBeGreaterThan(0);
    expect(twinkleAmplitude(3.4, 0.5)).toBe(0);
    expect(twinkleAmplitude(6, 0)).toBe(0);
  });

  test('twinkle grows toward the horizon', () => {
    const sinAlts = [1, 0.8, 0.5, 0.2, 0];
    const amps = sinAlts.map((s) => twinkleAmplitude(1, s));
    for (let i = 1; i < amps.length; i++) expect(amps[i]).toBeGreaterThan(amps[i - 1]);
  });

  test('both qualities draw the same number of star vertices', () => {
    const high = createStarField(stars, 1000, { glowScale: QUALITY_SETTINGS.high.glowScale });
    const low = createStarField(stars, 1000, { glowScale: QUALITY_SETTINGS.low.glowScale });
    expect(low.object.geometry.getAttribute('position').count).toBe(high.object.geometry.getAttribute('position').count);
    expect(high.object.geometry.getAttribute('position').count).toBe(8920);
    high.dispose();
    low.dispose();
  });
});
