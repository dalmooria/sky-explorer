import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PLACES, TIMES } from './fetch-horizons.mjs';
import { buildFixture, buildUrl, parseResponse, validateFixture } from './fetch-horizons-phase3.mjs';

const fixture = JSON.parse(
  fs.readFileSync(new URL('../tests/fixtures/horizons-phase3.v1.json', import.meta.url), 'utf8'),
);

const SNIPPET = `
 Date__(UT)__HR:MN:SC.fff, , , R.A._(ICRF), DEC_(ICRF),    APmag,  S-brt,  Ang-diam,  N.Pole-RA, N.Pole-DC,
***********************************************************************************************************
$$SOE
 2026-Jun-09 00:00:00.000,*,m,    12.40292,    2.83284,    0.853,  6.722,  16.87599,   40.57948,  83.53594,
$$EOE
`;

describe('parsing a Horizons response piece', () => {
  it('reads the ICRF position, the pole, magnitude and diameter by column name', () => {
    const rows = parseResponse(SNIPPET, 'seoul', 'saturn');
    expect(rows).toEqual([
      {
        utc: '2026-06-09T00:00:00Z',
        raDeg: 12.40292, decDeg: 2.83284, mag: 0.853, angDiamArcsec: 16.87599,
        poleRaDeg: 40.57948, poleDecDeg: 83.53594,
      },
    ]);
  });

  it('throws on a cell that is not wholly a number, naming place, target and line', () => {
    const bad = SNIPPET.replace('    12.40292,', '    n.a.,');
    expect(() => parseResponse(bad, 'seoul', 'saturn')).toThrow(/seoul-saturn line \d+.*n\.a\./);
    const junk = SNIPPET.replace('    12.40292,', '    12.4junk,');
    expect(() => parseResponse(junk, 'seoul', 'saturn')).toThrow(/12\.4junk/);
  });

  it('asks Horizons for ICRF astrometric quantities only (1, 32, 9, 13), never 2 or 17', () => {
    const q = (place, target) => decodeURIComponent(new URL(buildUrl(place, target)).searchParams.get('QUANTITIES'));
    expect(q('seoul', 'saturn')).toBe("'1,32'");
    expect(q('seoul', 'io')).toBe("'1'");
    expect(q('seoul', 'uranus')).toBe("'9,13'");
    expect(decodeURIComponent(buildUrl('seoul', 'io'))).toContain("COMMAND='501'");
  });
});

describe('Phase 3 Horizons fixture', () => {
  it('records the frame and source', () => {
    expect(fixture.frame).toBe('ICRF');
    expect(fixture.source).toMatch(/Horizons/);
    expect(fixture.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('has 24 Saturn rows, 24 Jupiter-system rows and 48 ice-giant rows, no duplicates', () => {
    expect(fixture.saturn).toHaveLength(24);
    expect(fixture.jupiterMoons).toHaveLength(24);
    expect(fixture.iceGiants).toHaveLength(48);
    expect(new Set(fixture.saturn.map((r) => `${r.place}|${r.utc}`)).size).toBe(24);
    expect(new Set(fixture.jupiterMoons.map((r) => `${r.place}|${r.utc}`)).size).toBe(24);
    expect(new Set(fixture.iceGiants.map((r) => `${r.body}|${r.place}|${r.utc}`)).size).toBe(48);
    for (const r of [...fixture.saturn, ...fixture.jupiterMoons, ...fixture.iceGiants]) {
      expect(r.place in PLACES).toBe(true);
      expect(TIMES).toContain(r.utc);
    }
  });

  it('has finite numbers everywhere and plausible Saturn pole values', () => {
    for (const r of fixture.saturn) {
      for (const f of ['raDeg', 'decDeg', 'poleRaDeg', 'poleDecDeg']) expect(Number.isFinite(r[f])).toBe(true);
      expect(r.poleDecDeg).toBeGreaterThan(80);
    }
    for (const r of fixture.jupiterMoons) {
      for (const b of [r.jupiter, r.moons.io, r.moons.europa, r.moons.ganymede, r.moons.callisto]) {
        expect(Number.isFinite(b.raDeg)).toBe(true);
        expect(Number.isFinite(b.decDeg)).toBe(true);
      }
    }
    for (const r of fixture.iceGiants) {
      expect(['uranus', 'neptune']).toContain(r.body);
      expect(Number.isFinite(r.angDiamArcsec)).toBe(true);
      expect(Number.isFinite(r.mag)).toBe(true);
    }
  });

  it('is reproducible from the raw responses', () => {
    const rebuilt = buildFixture();
    expect(rebuilt.saturn).toEqual(fixture.saturn);
    expect(rebuilt.jupiterMoons).toEqual(fixture.jupiterMoons);
    expect(rebuilt.iceGiants).toEqual(fixture.iceGiants);
    expect(() => validateFixture(rebuilt)).not.toThrow();
  });

  it('validateFixture rejects a missing or duplicated row', () => {
    expect(() => validateFixture({ ...fixture, saturn: fixture.saturn.slice(1) })).toThrow(/24/);
    expect(() => validateFixture({ ...fixture, saturn: [...fixture.saturn.slice(1), fixture.saturn[1]] })).toThrow();
  });
});
