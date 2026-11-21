import { describe, expect, it } from 'vitest';
import horizons from '../../tests/fixtures/horizons-phase3.v1.json';
import { CAPABILITIES, MOON_MAP, RING } from './reference-data';

describe('capability manifest', () => {
  it('has every flag as a boolean', () => {
    for (const key of ['ringDimensions', 'moonMap', 'horizonsSaturnPole', 'horizonsJupiterMoons', 'horizonsIceGiantDiameters'] as const) {
      expect(typeof CAPABILITIES[key]).toBe('boolean');
    }
  });

  it('ring dimensions: five values in order, with a source, when available', () => {
    if (!CAPABILITIES.ringDimensions) {
      expect(RING).toBeNull();
      return;
    }
    expect(RING).not.toBeNull();
    const r = RING!;
    expect(r.saturnRadiusKm).toBeLessThan(r.bInnerKm);
    expect(r.bInnerKm).toBeLessThan(r.cassiniInnerKm);
    expect(r.cassiniInnerKm).toBeLessThan(r.cassiniOuterKm);
    expect(r.cassiniOuterKm).toBeLessThan(r.aOuterKm);
    expect(r.sourceUrl).toMatch(/^https:\/\//);
    expect(r.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('moon map: 16,200 values, real contrast, maria darker than highlands, when available', () => {
    if (!CAPABILITIES.moonMap) {
      expect(MOON_MAP).toBeNull();
      return;
    }
    expect(MOON_MAP).not.toBeNull();
    const m = MOON_MAP!;
    expect(m.cols).toBe(180);
    expect(m.rows).toBe(90);
    expect(m.data).toHaveLength(16200);
    expect(Math.max(...m.data) - Math.min(...m.data)).toBeGreaterThanOrEqual(60);
    // column 0 = longitude -180 deg, row 0 = latitude +90 deg; cells are 2 deg wide
    const at = (lonDeg: number, latDeg: number) =>
      m.data[Math.floor((90 - latDeg) / 2) * m.cols + Math.floor((lonDeg + 180) / 2)];
    expect(at(-57, 18)).toBeLessThan(at(10, -60)); // Oceanus Procellarum vs southern highlands
    // east-west: a mirrored map would fail these (Procellarum alone cannot tell, Crisium is dark too)
    expect(at(-31, 9) - at(31, 9)).toBeGreaterThanOrEqual(15); // Mare Tranquillitatis (east) darker than its mirror
    expect(at(-11, -43) - at(11, -43)).toBeGreaterThanOrEqual(15); // Tycho's bright region (west of centre)
    // north-south: Mare Imbrium (north) darker than the mirrored southern point
    expect(at(-16, -33) - at(-16, 33)).toBeGreaterThanOrEqual(15);
    expect(m.sourceUrl).toMatch(/^https:\/\//);
    expect(m.licence.length).toBeGreaterThan(0);
    expect(m.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('Saturn pole bundle: 24 rows when available, empty otherwise', () => {
    expect(horizons.saturn.length).toBe(CAPABILITIES.horizonsSaturnPole ? 24 : 0);
  });

  it('Jupiter system bundle: 24 rows when available, empty otherwise', () => {
    expect(horizons.jupiterMoons.length).toBe(CAPABILITIES.horizonsJupiterMoons ? 24 : 0);
  });

  it('ice giant bundle: 48 rows without repeated place/instant/body when available, empty otherwise', () => {
    expect(horizons.iceGiants.length).toBe(CAPABILITIES.horizonsIceGiantDiameters ? 48 : 0);
    const keys = new Set(horizons.iceGiants.map((r) => `${r.place}|${r.utc}|${r.body}`));
    expect(keys.size).toBe(horizons.iceGiants.length);
  });

  it('records the ICRF frame of the Horizons values', () => {
    expect(horizons.frame).toBe('ICRF');
  });
});
