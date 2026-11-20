import * as THREE from 'three';
import { describe, expect, test } from 'vitest';
import { skyRotation, starAtEpoch, starHorizontal, yearsSinceJ2000 } from '../astro/stars';
import type { Place } from '../astro/types';
import type { Star } from '../data/load';
import { horizontalToScene, rotationMatrix } from './orientation';
import { QUALITY_SETTINGS } from './quality';
import {
  buildStarAttributes,
  coreAlpha,
  coreDiameterCss,
  createStarField,
  directionAt,
  glowRadiusCss,
  haloAlpha,
  peakAlpha,
  STAR_GLSL_EXPR,
  starBrightness,
  TWINKLE_MAX_MAG,
  twinkleAmplitude,
  twinkleGain,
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

/**
 * 셰이더 식 문자열을 JS 로 계산한다(테스트 전용). 식은 GLSL 과 JS 에서 같은 뜻인 꼴만 쓴다.
 * GLSL 의 clamp/max/min/pow 를 넘겨 준다.
 */
function glslFn(expr: string, ...params: string[]): (...args: number[]) => number {
  const helpers = {
    clamp: (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x)),
    max: Math.max,
    min: Math.min,
    pow: Math.pow,
  };
  const f = new Function(...Object.keys(helpers), ...params, `return (${expr});`) as (...a: unknown[]) => number;
  return (...args: number[]) => f(...Object.values(helpers), ...args);
}

const shaderClampMag = glslFn(STAR_GLSL_EXPR.clampMag, 'm');
const shaderCoreAlpha = glslFn(STAR_GLSL_EXPR.coreAlpha, 'm');
const shaderHaloAlpha = glslFn(STAR_GLSL_EXPR.haloAlpha, 'm');
const shaderTwinkleAmplitude = glslFn(STAR_GLSL_EXPR.twinkleAmplitude, 'm', 'sinAlt');
const shaderTwinkleGain = glslFn(STAR_GLSL_EXPR.twinkleGain, 'amp', 'wave');
const shaderFragmentAlpha = glslFn(STAR_GLSL_EXPR.fragmentAlpha, 'vAlpha', 'core', 'halo', 'vTwinkle', 'uGain');

/** 셰이더 그대로의 밝기(점의 가운데: core 모양 1, 빛무리 모양 1). wave 는 −1~1 의 반짝임 물결. */
function shaderCenter(mag: number, sinAlt: number, wave: number): { core: number; peak: number } {
  const m = shaderClampMag(mag);
  const twinkle = shaderTwinkleGain(shaderTwinkleAmplitude(m, sinAlt), wave);
  return {
    core: shaderFragmentAlpha(shaderCoreAlpha(m), 1, 0, twinkle, 1),
    peak: shaderFragmentAlpha(shaderCoreAlpha(m), 1, shaderHaloAlpha(m), twinkle, 1),
  };
}

const WAVES = Array.from({ length: 41 }, (_, i) => -1 + i / 20); // −1 … 1
const SIN_ALTS = [0, 0.02, 0.05, 0.3, 0.7, 1];

describe('twinkle keeps the brightness order (Task 8 review)', () => {
  test('the shader uses the shared expressions', () => {
    const field = createStarField(stars.slice(0, 3), 1000);
    const material = field.object.material as THREE.ShaderMaterial;
    expect(material.fragmentShader).toContain(`gl_FragColor = vec4(vColor, ${STAR_GLSL_EXPR.fragmentAlpha});`);
    for (const key of ['clampMag', 'coreAlpha', 'coreCss', 'glowRadiusCss', 'haloAlpha', 'twinkleAmplitude', 'twinkleGain'] as const) {
      expect(material.vertexShader).toContain(`return ${STAR_GLSL_EXPR[key]};`);
    }
    field.dispose();
  });

  test('shader expressions equal the CPU functions over the whole magnitude range', () => {
    const shaderCoreCss = glslFn(STAR_GLSL_EXPR.coreCss, 'm');
    const shaderGlow = glslFn(STAR_GLSL_EXPR.glowRadiusCss, 'm', 'glowScale');
    for (let mag = -3; mag <= 8; mag += 0.01) {
      const m = shaderClampMag(mag);
      expect(shaderCoreAlpha(m)).toBeCloseTo(coreAlpha(mag), 10);
      expect(shaderCoreCss(m)).toBeCloseTo(coreDiameterCss(mag), 10);
      expect(shaderHaloAlpha(m)).toBeCloseTo(haloAlpha(mag), 10);
      for (const scale of [QUALITY_SETTINGS.high.glowScale, QUALITY_SETTINGS.low.glowScale]) {
        expect(shaderGlow(m, scale)).toBeCloseTo(glowRadiusCss(mag, scale), 10);
      }
      for (const sinAlt of SIN_ALTS) {
        expect(shaderTwinkleAmplitude(m, sinAlt)).toBeCloseTo(twinkleAmplitude(mag, sinAlt), 10);
        for (const wave of [-1, 0, 1]) {
          const cpu = starBrightness(mag, sinAlt, wave);
          const gpu = shaderCenter(mag, sinAlt, wave);
          expect(gpu.core).toBeCloseTo(cpu.core, 10);
          expect(gpu.peak).toBeCloseTo(cpu.peak, 10);
        }
      }
    }
    for (const amp of [0, 0.06, 0.3]) for (const wave of WAVES) expect(shaderTwinkleGain(amp, wave)).toBeCloseTo(twinkleGain(amp, wave), 10);
  });

  test('core brightness does not depend on the twinkle phase', () => {
    for (const mag of [-1.5, 0, 1, 2.5, 3.39, 3.41, 5, 6.5]) {
      for (const sinAlt of SIN_ALTS) {
        const still = shaderCenter(mag, sinAlt, 0).core;
        expect(still).toBeCloseTo(coreAlpha(mag), 10);
        for (const wave of WAVES) expect(shaderCenter(mag, sinAlt, wave).core).toBe(still);
      }
    }
  });

  test('at the same altitude the brighter catalogue star never has a dimmer core, whatever either phase', () => {
    const pairs: [number, number][] = [
      [3.39, 3.41], // 반짝이는 별과 반짝이지 않는 별의 경계
      [0.45, 0.5],
      [1.98, 2.0],
      [-1.46, -0.72],
    ];
    for (const [bright, faint] of pairs) {
      for (const sinAlt of [0, 0.02, 0.05, 0.5, 1]) {
        // 0 과 0.02 는 지평선 바로 위: 반짝임이 가장 세다.
        for (const waveBright of WAVES) {
          for (const waveFaint of WAVES) {
            const a = shaderCenter(bright, sinAlt, waveBright).core;
            const b = shaderCenter(faint, sinAlt, waveFaint).core;
            expect(a).toBeGreaterThan(b);
          }
        }
      }
    }
  });

  test('core + halo peak is monotonic in magnitude at a fixed altitude and twinkle phase (−1.5 … 6.5)', () => {
    const step = 0.01;
    for (const sinAlt of SIN_ALTS) {
      for (const wave of [-1, -0.5, 0, 0.5, 1]) {
        let prev = shaderCenter(-1.5, sinAlt, wave).peak;
        for (let i = 1; -1.5 + i * step <= 6.5 + 1e-9; i++) {
          const next = shaderCenter(-1.5 + i * step, sinAlt, wave).peak;
          expect(next).toBeLessThan(prev);
          prev = next;
        }
      }
    }
  });

  test('the displayable (clamped to 1) centre stays strictly monotonic and never saturates (−1.5 … 6.5, full gain, any twinkle)', () => {
    // 8비트 그리기 버퍼는 알파를 [0, 1] 로 자른다. 잘린 값이 같으면 밝은 별들이 한 밝기로 뭉친다.
    const shown = (mag: number, sinAlt: number, wave: number) => Math.min(1, shaderCenter(mag, sinAlt, wave).peak);
    const step = 0.01;
    for (const sinAlt of SIN_ALTS) {
      for (const wave of [-1, 0, 1]) {
        let prev = shown(-1.5, sinAlt, wave);
        expect(shaderCenter(-1.5, sinAlt, wave).peak).toBeLessThanOrEqual(1);
        for (let i = 1; -1.5 + i * step <= 6.5 + 1e-9; i++) {
          const mag = -1.5 + i * step;
          expect(shaderCenter(mag, sinAlt, wave).peak).toBeLessThanOrEqual(1);
          const next = shown(mag, sinAlt, wave);
          expect(next).toBeLessThan(prev);
          prev = next;
        }
      }
    }
    // 목록에서 가장 밝은 별(시리우스, −1.44)이 지평선에서 가장 세게 반짝일 때
    expect(shaderCenter(-1.44, 0, 1).peak).toBeLessThanOrEqual(1);
  });

  test('halo strength rises smoothly from zero where the glow begins (no step at magnitude 4)', () => {
    expect(haloAlpha(4)).toBe(0);
    for (let m = 3; m <= 4; m += 0.01) expect(Math.abs(haloAlpha(m) - haloAlpha(m + 0.01))).toBeLessThan(0.0051);
    // 빛무리 반지름이 0 이면 진하기도 0, 반지름이 0 보다 크면 진하기도 0 보다 크다.
    for (let m = -1.5; m <= 6.5; m += 0.05) expect(haloAlpha(m) > 0).toBe(glowRadiusCss(m, 1) > 0);
  });

  test('twinkle only brightens the halo, by at most the twinkle amplitude', () => {
    for (const amp of [0, 0.06, 0.3]) {
      for (const wave of WAVES) {
        expect(twinkleGain(amp, wave)).toBeGreaterThanOrEqual(1);
        expect(twinkleGain(amp, wave)).toBeLessThanOrEqual(1 + amp + 1e-12);
      }
    }
    // 움직임 줄이기(uTwinkle 0): 반짝임 없음.
    expect(starBrightness(1, 0, 1, false).peak).toBeCloseTo(peakAlpha(1), 12);
  });
});

describe('quality reaches the star material', () => {
  test('uGlowScale follows the glowScale option', () => {
    for (const [q, want] of [
      ['high', 1],
      ['low', 0.5],
    ] as const) {
      const field = createStarField(stars.slice(0, 3), 1000, { glowScale: QUALITY_SETTINGS[q].glowScale });
      expect((field.object.material as THREE.ShaderMaterial).uniforms.uGlowScale.value).toBe(want);
      field.dispose();
    }
    const plain = createStarField(stars.slice(0, 3), 1000);
    expect((plain.object.material as THREE.ShaderMaterial).uniforms.uGlowScale.value).toBe(1);
    plain.dispose();
  });
});
