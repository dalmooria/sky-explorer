import { describe, expect, test } from 'vitest';
import horizons from '../../tests/fixtures/horizons.v1.json';
import { bodyState } from '../astro/bodies';
import { moonWash } from '../astro/sky-light';
import { PLACES } from '../data/places';
import { skyLook, type SkyLook } from './atmosphere';

const luminance = (c: [number, number, number]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

describe('skyLook (brief Step 2)', () => {
  test('dark night, no moon, adapted eyes: stars and Milky Way at full strength', () => {
    const look = skyLook(-20, 0, 1);
    expect(look.starGain).toBe(1);
    expect(look.milkyWayGain).toBe(1);
  });

  test('Sun at +10°: no stars, and the zenith is brighter than at night', () => {
    const day = skyLook(10, 0, 1);
    expect(day.starGain).toBe(0);
    expect(luminance(day.zenith)).toBeGreaterThan(luminance(skyLook(-20, 0, 1).zenith));
  });

  test('bright moonlight dims the Milky Way to 0.3 or less', () => {
    const dark = skyLook(-20, 0, 1);
    const moonlit = skyLook(-20, 1, 1);
    expect(moonlit.milkyWayGain).toBeLessThan(dark.milkyWayGain);
    expect(moonlit.milkyWayGain).toBeLessThanOrEqual(0.3);
  });

  test('eyes not yet adapted: no Milky Way, stars at half strength or less', () => {
    const look = skyLook(-20, 0, 0);
    expect(look.milkyWayGain).toBe(0);
    expect(look.starGain).toBeLessThanOrEqual(0.5);
  });

  test('twilight (Sun at −6°): the horizon is redder than the zenith', () => {
    const look = skyLook(-6, 0, 1);
    expect(look.horizon[0]).toBeGreaterThan(look.zenith[0]);
  });
});

describe('skyLook stays finite over the reference instants', () => {
  const valid = (look: SkyLook) => {
    for (const v of [...look.zenith, ...look.horizon, look.starGain, look.milkyWayGain]) {
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  };

  // 기준 시각 전부: 트롬쇠의 백야(6월)와 극야(12월)가 들어 있다.
  const instants = [...new Set(horizons.rows.map((r) => `${r.place}|${r.utc}`))].map((k) => k.split('|'));

  test('includes Tromsø in June and December', () => {
    expect(instants.some(([p, t]) => p === 'tromso' && t.startsWith('2026-06'))).toBe(true);
    expect(instants.some(([p, t]) => p === 'tromso' && t.startsWith('2026-12'))).toBe(true);
  });

  test('Tromsø polar-night twilight (2026-12-21T12:00Z): stars partly visible, zenith between night and day (Review Focus 3)', () => {
    const tromso = PLACES.find((p) => p.id === 'tromso')!;
    const when = new Date('2026-12-21T12:00:00Z');
    const sunAlt = bodyState('sun', tromso, when).horizontal.altDeg;
    expect(sunAlt).toBeLessThan(-2);
    expect(sunAlt).toBeGreaterThan(-14);
    const moon = bodyState('moon', tromso, when);
    const look = skyLook(sunAlt, moonWash(moon.horizontal.altDeg, moon.illuminatedFraction), 1);
    expect(look.starGain).toBeGreaterThan(0);
    expect(look.starGain).toBeLessThan(1);
    const night = luminance(skyLook(-90, 0, 1).zenith);
    const day = luminance(skyLook(90, 0, 1).zenith);
    expect(luminance(look.zenith)).toBeGreaterThan(night);
    expect(luminance(look.zenith)).toBeLessThan(day);
  });

  test('Tromsø midnight sun (2026-06-21T00:00Z): no stars', () => {
    const tromso = PLACES.find((p) => p.id === 'tromso')!;
    const when = new Date('2026-06-21T00:00:00Z');
    const moon = bodyState('moon', tromso, when);
    const look = skyLook(bodyState('sun', tromso, when).horizontal.altDeg, moonWash(moon.horizontal.altDeg, moon.illuminatedFraction), 1);
    expect(look.starGain).toBe(0);
  });

  test.each(instants)('%s %s', (placeId, utc) => {
    const place = PLACES.find((p) => p.id === placeId)!;
    const when = new Date(utc);
    const sun = bodyState('sun', place, when);
    const moon = bodyState('moon', place, when);
    const wash = moonWash(moon.horizontal.altDeg, moon.illuminatedFraction);
    for (const adaptation of [0, 0.5, 1]) valid(skyLook(sun.horizontal.altDeg, wash, adaptation));
  });

  test('out-of-range and non-finite inputs are clamped, not propagated', () => {
    valid(skyLook(90, 2, 5));
    valid(skyLook(-90, -1, -1));
    valid(skyLook(Number.NaN, Number.NaN, Number.NaN));
  });
});
