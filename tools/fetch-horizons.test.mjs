import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BODIES, PLACES, TIMES, parseAll, parseDate, parseResponse, validateRows } from './fetch-horizons.mjs';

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

describe('strict parsing of Horizons responses', () => {
  const raw = fs.readFileSync(new URL('../tests/fixtures/raw/seoul-jupiter.txt', import.meta.url), 'utf8');

  it('rejects a non-numeric cell such as n.a., naming place, body and line', () => {
    const bad = raw.replace('  42.349070,', '  n.a.,');
    expect(bad).not.toBe(raw);
    expect(() => parseResponse(bad, 'seoul', 'jupiter')).toThrow(/seoul-jupiter.*line \d+.*n\.a\./);
  });

  it('rejects a number followed by junk', () => {
    const bad = raw.replace('  42.349070,', '  42.349junk,');
    expect(() => parseResponse(bad, 'seoul', 'jupiter')).toThrow(/seoul-jupiter.*42\.349junk/);
  });

  it('accepts the real response unchanged', () => {
    expect(parseResponse(raw, 'seoul', 'jupiter')).toHaveLength(TIMES.length);
  });

  it('validateRows wants 168 rows covering every place, body and time once', () => {
    const rows = parseAll();
    expect(() => validateRows(rows)).not.toThrow();
    expect(() => validateRows(rows.slice(1))).toThrow(/168/);
    const dup = [...rows.slice(1), rows[1]];
    expect(() => validateRows(dup)).toThrow();
    const wrongTime = rows.map((r, i) => (i === 0 ? { ...r, utc: '2026-11-20T12:01:00Z' } : r));
    expect(() => validateRows(wrongTime)).toThrow();
  });
});
