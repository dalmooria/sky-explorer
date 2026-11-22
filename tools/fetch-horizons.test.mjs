import crypto from 'node:crypto';
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BODIES, PLACES, SOURCE, TIMES, buildUrl, fixtureText, parseAll, parseDate, parseResponse, validateRows } from './fetch-horizons.mjs';

const fixtureFile = fs.readFileSync(new URL('../tests/fixtures/horizons.v1.json', import.meta.url), 'utf8');
const fixture = JSON.parse(fixtureFile);

describe('Horizons fixture: source and date (8-53 / 12-14)', () => {
  it('records the fetch date and the source: the service and the request parameters the tool sends', () => {
    expect(fixture.fetched).toBe('2026-11-20');
    expect(fixture.source).toEqual(SOURCE);
    expect(SOURCE.service).toMatch(/JPL Horizons/);
    expect(SOURCE.api).toBe('https://ssd.jpl.nasa.gov/api/horizons.api');
    expect(SOURCE.places).toEqual(PLACES);
    expect(SOURCE.bodies).toEqual(BODIES);
    expect(SOURCE.times).toEqual(TIMES);
  });

  it('the recorded request parameters are the ones in every request URL', () => {
    for (const place of Object.keys(PLACES)) {
      for (const body of Object.keys(BODIES)) {
        const url = new URL(buildUrl(place, body));
        expect(`${url.origin}${url.pathname}`).toBe(SOURCE.api);
        for (const [k, v] of Object.entries(SOURCE.request)) expect(url.searchParams.get(k), k).toBe(v === 'text' ? v : `'${v}'`);
      }
    }
  });

  it('the tool writes exactly the committed file (same shape and field order)', () => {
    expect(fixtureText(fixture.fetched, fixture.rows)).toBe(fixtureFile);
  });

  it('apart from the added source field, the file is byte-identical to the one before it was added', () => {
    const { source: _source, ...rest } = fixture;
    const before = JSON.stringify(rest, null, 1) + '\n';
    // SHA-256 of tests/fixtures/horizons.v1.json at commit 15d22a8 (before the source field)
    expect(crypto.createHash('sha256').update(before).digest('hex')).toBe('0d972d3a784e38e5ca0d54219953b4505d9d7f6b8a7c1b9252e65cbfb38a1e07');
    expect(Object.keys(fixture)).toEqual(['fetched', 'source', 'refraction', 'rows']);
  });
});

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
