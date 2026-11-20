import { describe, expect, test } from 'vitest';
import horizons from '../../tests/fixtures/horizons.v1.json';
import { bodyState } from './bodies';
import { darkestInstant, moonWash, nextDarkInstant, STAR_FADE_START_SUN_ALT_DEG, STAR_FULL_SUN_ALT_DEG, starVisibility } from './sky-light';
import type { Place } from './types';

const tromso: Place = { id: 'tromso', nameKo: '트롬쇠', latDeg: 69.65, lonDeg: 18.96, elevationM: 50, timeZone: 'Europe/Oslo' };

describe('starVisibility', () => {
  test('0 when the Sun is at or above -2 deg', () => {
    expect(starVisibility(-2)).toBe(0);
    expect(starVisibility(30)).toBe(0);
  });
  test('1 when the Sun is at or below -14 deg', () => {
    expect(starVisibility(-14)).toBe(1);
    expect(starVisibility(-60)).toBe(1);
  });
  test('linear in between', () => {
    expect(starVisibility(-8)).toBeCloseTo(0.5, 10);
  });
});

describe('moonWash', () => {
  test('0 when the Moon is at or below the horizon, whatever the phase', () => {
    expect(moonWash(0, 1)).toBe(0);
    expect(moonWash(-20, 1)).toBe(0);
  });
  test('1 for a full Moon at 30 deg or higher', () => {
    expect(moonWash(30, 1)).toBe(1);
    expect(moonWash(80, 1)).toBe(1);
  });
  test('altitude ratio times illuminated fraction', () => {
    expect(moonWash(15, 0.5)).toBeCloseTo(0.25, 10);
  });
});

describe('Tromso polar day and night', () => {
  const row = (utc: string) => {
    const r = horizons.rows.find((x) => x.body === 'sun' && x.place === 'tromso' && x.utc === utc);
    if (!r) throw new Error('missing fixture row ' + utc);
    return r;
  };
  test('midnight sun on 2026-06-21T00:00Z', () => {
    const when = '2026-06-21T00:00:00Z';
    expect(row(when).altDeg).toBeGreaterThan(0);
    const alt = bodyState('sun', tromso, new Date(when)).horizontal.altDeg;
    expect(alt).toBeGreaterThan(0);
    expect(starVisibility(alt)).toBe(0);
  });
  test('polar night on 2026-12-21T12:00Z', () => {
    const when = '2026-12-21T12:00:00Z';
    expect(row(when).altDeg).toBeLessThan(0);
    expect(bodyState('sun', tromso, new Date(when)).horizontal.altDeg).toBeLessThan(0);
  });
});

describe('nextDarkInstant', () => {
  const seoul: Place = { id: 'seoul', nameKo: '서울', latDeg: 37.57, lonDeg: 126.98, elevationM: 50, timeZone: 'Asia/Seoul' };
  const sunAlt = (p: Place, d: Date) => bodyState('sun', p, d).horizontal.altDeg;

  test('Seoul at noon on 2026-11-20 finds the first instant the Sun is below -14 deg', () => {
    const from = new Date('2026-11-20T03:00:00Z');
    const t = nextDarkInstant(seoul, from);
    expect(t).not.toBeNull();
    expect(t!.getTime()).toBeGreaterThan(from.getTime());
    expect(t!.getTime() - from.getTime()).toBeLessThan(24 * 3_600_000);
    expect(sunAlt(seoul, t!)).toBeLessThanOrEqual(STAR_FULL_SUN_ALT_DEG + 0.01);
    expect(sunAlt(seoul, new Date(t!.getTime() - 60_000))).toBeGreaterThan(STAR_FULL_SUN_ALT_DEG);
  });
  test('returns from itself when it is already dark', () => {
    const from = new Date('2026-11-20T15:00:00Z');
    expect(nextDarkInstant(seoul, from)!.getTime()).toBe(from.getTime());
  });
  test('Tromso at midsummer has no dark within 24 hours', () => {
    expect(nextDarkInstant(tromso, new Date('2026-06-21T10:00:00Z'))).toBeNull();
  });
});

describe('partly dark nights (Tromso)', () => {
  const sunAlt = (d: Date) => bodyState('sun', tromso, d).horizontal.altDeg;

  test('a dark interval shorter than the coarse scan step is still found (1933-09-06)', () => {
    const from = new Date('1933-09-06T10:49:00Z');
    const t = nextDarkInstant(tromso, from);
    expect(t).not.toBeNull();
    expect(t!.getTime() - from.getTime()).toBeLessThan(24 * 3_600_000);
    expect(sunAlt(t!)).toBeLessThanOrEqual(STAR_FULL_SUN_ALT_DEG + 0.01);
  });

  test('darkestInstant finds the lowest Sun of the next 24 h (2026-04-20, about -8.6 deg)', () => {
    const from = new Date('2026-04-20T10:00:00Z'); // 현지 정오
    expect(nextDarkInstant(tromso, from)).toBeNull();
    const d = darkestInstant(tromso, from);
    expect(d.instant.getTime()).toBeGreaterThan(from.getTime());
    expect(d.instant.getTime() - from.getTime()).toBeLessThanOrEqual(24 * 3_600_000);
    expect(d.sunAltDeg).toBeCloseTo(sunAlt(d.instant), 6);
    expect(d.sunAltDeg).toBeLessThan(-8.4);
    expect(d.sunAltDeg).toBeGreaterThan(-8.8);
    // 1분 앞뒤보다 낮다(가장 낮은 곳을 좁혔다).
    expect(d.sunAltDeg).toBeLessThanOrEqual(sunAlt(new Date(d.instant.getTime() - 60_000)));
    expect(d.sunAltDeg).toBeLessThanOrEqual(sunAlt(new Date(d.instant.getTime() + 60_000)));
    expect(starVisibility(d.sunAltDeg)).toBeGreaterThan(0.5);
  });

  test('at midsummer the darkest Sun stays above the fade start', () => {
    const d = darkestInstant(tromso, new Date('2026-06-21T10:00:00Z'));
    expect(d.sunAltDeg).toBeGreaterThan(STAR_FADE_START_SUN_ALT_DEG);
  });
});
