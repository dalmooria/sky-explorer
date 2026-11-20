import { Body, DefineStar, Equator, Horizon, Observer } from 'astronomy-engine';
import { describe, expect, test } from 'vitest';
import { skyRotation, starAtEpoch, starHorizontal, yearsSinceJ2000, type StarPosition } from './stars';
import type { Place } from './types';

const seoul: Place = { id: 'seoul', nameKo: '서울', latDeg: 37.57, lonDeg: 126.98, elevationM: 50, timeZone: 'Asia/Seoul' };
const tromso: Place = { id: 'tromso', nameKo: '트롬쇠', latDeg: 69.65, lonDeg: 18.96, elevationM: 50, timeZone: 'Europe/Oslo' };

const rad = Math.PI / 180;
function sepDeg(az1: number, alt1: number, az2: number, alt2: number): number {
  let d = Math.abs(az1 - az2) % 360;
  if (d > 180) d = 360 - d;
  return Math.hypot(d * Math.cos(((alt1 + alt2) / 2) * rad), alt1 - alt2);
}
function skySepDeg(ra1h: number, dec1: number, ra2h: number, dec2: number): number {
  const a = ra1h * 15 * rad, b = ra2h * 15 * rad, d1 = dec1 * rad, d2 = dec2 * rad;
  const c = Math.sin(d1) * Math.sin(d2) + Math.cos(d1) * Math.cos(d2) * Math.cos(a - b);
  return Math.acos(Math.min(1, c)) / rad;
}

const sirius: StarPosition = { raHours: 6.7525, decDeg: -16.7161, pmRaMasYr: 0, pmDecMasYr: 0 };
const polaris: StarPosition = { raHours: 2.5303, decDeg: 89.2641, pmRaMasYr: 0, pmDecMasYr: 0 };
// HYG 원본 값. pmra 에는 cos(적위)가 이미 곱해져 있다.
const groombridge: StarPosition = { raHours: 11.88282, decDeg: 37.718679, pmRaMasYr: 4003.69, pmDecMasYr: -5813.0 };

describe('starHorizontal', () => {
  test('matches the library DefineStar path (precession not applied twice)', () => {
    DefineStar(Body.Star1, sirius.raHours, sirius.decDeg, 8.6);
    const obs = new Observer(seoul.latDeg, seoul.lonDeg, seoul.elevationM);
    for (const iso of ['1900-06-15T12:00:00Z', '2026-11-20T12:00:00Z', '2100-06-15T12:00:00Z']) {
      const when = new Date(iso);
      const eq = Equator(Body.Star1, when, obs, true, false);
      const ref = Horizon(when, obs, eq.ra, eq.dec);
      const mine = starHorizontal(sirius, seoul, when);
      expect(sepDeg(mine.azDeg, mine.altDeg, ref.azimuth, ref.altitude)).toBeLessThan(0.02);
    }
  });

  test('Polaris altitude is near the latitude in 2026', () => {
    const h = starHorizontal(polaris, seoul, new Date('2026-11-20T12:00:00Z'));
    expect(Math.abs(h.altDeg - seoul.latDeg)).toBeLessThan(1);
  });

  test('no NaN at Tromso on the solstices', () => {
    for (const iso of ['2026-06-21T00:00:00Z', '2026-12-21T00:00:00Z']) {
      for (const s of [sirius, polaris, groombridge]) {
        const h = starHorizontal(s, tromso, new Date(iso));
        expect(Number.isFinite(h.azDeg)).toBe(true);
        expect(Number.isFinite(h.altDeg)).toBe(true);
      }
    }
  });
});

describe('skyRotation', () => {
  test('rotated vector matches starHorizontal', () => {
    for (const place of [seoul, tromso]) {
      for (const iso of ['1900-06-15T12:00:00Z', '2026-11-20T12:00:00Z', '2100-06-15T12:00:00Z']) {
        const when = new Date(iso);
        const m = skyRotation(place, when);
        expect(m).toHaveLength(9);
        const star = sirius;
        const ra = star.raHours * 15 * rad, dec = star.decDeg * rad;
        const v = [Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)];
        const X = m[0] * v[0] + m[1] * v[1] + m[2] * v[2];
        const Y = m[3] * v[0] + m[4] * v[1] + m[5] * v[2];
        const Z = m[6] * v[0] + m[7] * v[1] + m[8] * v[2];
        // 장면 좌표: 북 −Z, 동 +X, 위 +Y
        const alt = Math.asin(Y) / rad;
        const az = ((Math.atan2(X, -Z) / rad) + 360) % 360;
        const h = starHorizontal(star, place, when);
        expect(sepDeg(az, alt, h.azDeg, h.altDeg)).toBeLessThan(0.001);
      }
    }
  });
});

describe('proper motion', () => {
  test('Groombridge 1830 moves 0.196 deg per century', () => {
    for (const iso of ['1900-01-01T00:00:00Z', '2100-01-01T00:00:00Z']) {
      const p = starAtEpoch(groombridge, new Date(iso));
      const d = skySepDeg(groombridge.raHours, groombridge.decDeg, p.raHours, p.decDeg);
      expect(Math.abs(d - 0.196)).toBeLessThanOrEqual(0.005);
    }
  });

  test('zero proper motion returns the input coordinates', () => {
    const p = starAtEpoch(sirius, new Date('1900-01-01T00:00:00Z'));
    expect(p).toEqual({ raHours: sirius.raHours, decDeg: sirius.decDeg });
  });

  test('yearsSinceJ2000', () => {
    expect(yearsSinceJ2000(new Date('2000-01-01T12:00:00Z'))).toBeCloseTo(0, 6);
    expect(yearsSinceJ2000(new Date('2100-01-01T12:00:00Z'))).toBeCloseTo(100, 1);
  });
});
