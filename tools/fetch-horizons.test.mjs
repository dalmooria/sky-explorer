import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BODIES, PLACES, TIMES, parseAll, parseDate } from './fetch-horizons.mjs';

const fixture = JSON.parse(
  fs.readFileSync(new URL('../tests/fixtures/horizons.v1.json', import.meta.url), 'utf8'),
);

describe('Horizons fixture', () => {
  it('has 4 places x 7 bodies x 6 times', () => {
    expect(fixture.rows).toHaveLength(4 * 7 * 6);
    const keys = new Set(fixture.rows.map((r) => `${r.place}|${r.body}|${r.utc}`));
    expect(keys.size).toBe(168);
    for (const place of Object.keys(PLACES)) {
      for (const body of Object.keys(BODIES)) {
        for (const utc of TIMES) expect(keys.has(`${place}|${body}|${utc}`)).toBe(true);
      }
    }
  });

  it('has finite numeric fields on every row', () => {
    for (const r of fixture.rows) {
      for (const f of ['azDeg', 'altDeg', 'mag', 'illumPct', 'diamArcsec']) {
        expect(Number.isFinite(r[f])).toBe(true);
      }
    }
  });

  it('matches the Jupiter reference row', () => {
    const r = fixture.rows.find(
      (x) => x.body === 'jupiter' && x.place === 'seoul' && x.utc === '2026-11-20T12:00:00Z',
    );
    expect(r.azDeg).toBeCloseTo(42.349, 3);
    expect(r.altDeg).toBeCloseTo(-27.831, 3);
    expect(r.mag).toBeCloseTo(-2.119, 3);
    expect(r.illumPct).toBeCloseTo(99.13, 2);
    expect(r.diamArcsec).toBeCloseTo(37.94, 2);
  });

  it('takes utc from the returned date column', () => {
    expect(parseDate(' 1900-Jun-15 12:00:00.000')).toBe('1900-06-15T12:00:00Z');
    expect(fixture.rows.some((r) => r.utc.startsWith('1900-'))).toBe(true);
    expect(fixture.rows.some((r) => r.utc.startsWith('2100-'))).toBe(true);
  });

  it('is reproducible from the raw responses', () => {
    expect(parseAll()).toEqual(fixture.rows);
  });
});
