import { describe, expect, test } from 'vitest';
import { bodyState } from '../astro/bodies';
import { climateOf } from './climate';
import { PLACES, placeById } from './places';

const offsetHours = (timeZone: string, at = new Date('2026-01-15T12:00:00Z')): number => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(at);
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'));
  return (asUtc - at.getTime()) / 3_600_000;
};

describe('PLACES', () => {
  test('count: 30, unique ids, Seoul first', () => {
    expect(PLACES).toHaveLength(30);
    expect(new Set(PLACES.map((p) => p.id)).size).toBe(30);
    expect(PLACES[0].id).toBe('seoul');
    expect(placeById('tromso')?.nameKo).toBe('트롬쇠');
    expect(placeById('nowhere')).toBeUndefined();
  });

  test('the five phase-1 places keep their values', () => {
    const phase1 = [
      { id: 'seoul', latDeg: 37.57, lonDeg: 126.98, elevationM: 50, timeZone: 'Asia/Seoul' },
      { id: 'quito', latDeg: -0.18, lonDeg: -78.47, elevationM: 2850, timeZone: 'America/Guayaquil' },
      { id: 'sydney', latDeg: -33.87, lonDeg: 151.21, elevationM: 50, timeZone: 'Australia/Sydney' },
      { id: 'tromso', latDeg: 69.65, lonDeg: 18.96, elevationM: 50, timeZone: 'Europe/Oslo' },
      { id: 'newyork', latDeg: 40.71, lonDeg: -74.01, elevationM: 10, timeZone: 'America/New_York' },
    ];
    for (const want of phase1) expect(placeById(want.id)).toMatchObject(want);
  });

  test('time zone shape', () => {
    for (const p of PLACES) {
      expect(typeof p.timeZone).toBe('string');
      expect(p.timeZone.length, p.id).toBeGreaterThanOrEqual(3);
      expect(() => new Intl.DateTimeFormat('en', { timeZone: p.timeZone }), p.id).not.toThrow();
    }
  });

  test('time zone offset is within 2 h of longitude / 15', () => {
    for (const p of PLACES) {
      expect(Math.abs(offsetHours(p.timeZone) - p.lonDeg / 15), p.id).toBeLessThanOrEqual(2);
    }
  });

  test('known offsets at 2026-01-15T12:00Z', () => {
    const want: Record<string, number> = {
      seoul: 9, newdelhi: 5.5, london: 0, newyork: -5, losangeles: -8, anchorage: -9,
      honolulu: -10, sydney: 11, auckland: 13, lagos: 1, moscow: 3,
    };
    for (const [id, h] of Object.entries(want)) expect(offsetHours(placeById(id)!.timeZone), id).toBe(h);
  });

  test('latitude distribution', () => {
    const n = (f: (lat: number) => boolean) => PLACES.filter((p) => f(p.latDeg)).length;
    expect(n((l) => l >= 30 && l <= 55)).toBeGreaterThanOrEqual(8);
    expect(n((l) => Math.abs(l) < 15)).toBeGreaterThanOrEqual(4);
    expect(n((l) => l >= -55 && l <= -25)).toBeGreaterThanOrEqual(4);
    expect(n((l) => Math.abs(l) >= 60)).toBeGreaterThanOrEqual(3);
  });

  test('longitude spread: every 60 degree band from -180 has at least 2', () => {
    for (let lo = -180; lo < 180; lo += 60) {
      const c = PLACES.filter((p) => p.lonDeg >= lo && p.lonDeg < lo + 60).length;
      expect(c, `${lo}..${lo + 60}`).toBeGreaterThanOrEqual(2);
    }
  });

  test('day and night at 2026-11-20T12:00Z', () => {
    const when = new Date('2026-11-20T12:00:00Z');
    const alts = PLACES.map((p) => bodyState('sun', p, when).horizontal.altDeg);
    expect(alts.filter((a) => a > 0).length).toBeGreaterThanOrEqual(5);
    expect(alts.filter((a) => a < -6).length).toBeGreaterThanOrEqual(5);
  });

  test('climates', () => {
    const used = new Set(PLACES.map((p) => climateOf(p)));
    expect([...used].sort()).toEqual(['arid', 'polar', 'temperate', 'tropical']);
    expect(climateOf({ latDeg: 70 })).toBe('polar');
    expect(climateOf({ latDeg: 10 })).toBe('tropical');
    expect(climateOf({ latDeg: 45 })).toBe('temperate');
    expect(climateOf({ latDeg: 10, climate: 'arid' })).toBe('arid');
  });
});
