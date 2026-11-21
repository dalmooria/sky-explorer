import { describe, expect, it } from 'vitest';
import { buildPlaces, findByName, round2 } from './build-places.mjs';

const f = (NAME, LATITUDE, LONGITUDE, POP_MAX) => ({ properties: { NAME, LATITUDE, LONGITUDE, POP_MAX } });

describe('findByName', () => {
  it('picks the larger POP_MAX when the name is used twice', () => {
    const features = [f('London', 42.97, -81.25, 346765), f('London', 51.5, -0.12, 8567000), f('London', 37.1, -84.1, 7844)];
    expect(findByName(features, 'London').properties.LATITUDE).toBe(51.5);
  });
  it('throws when the name is absent', () => {
    expect(() => findByName([f('Paris', 48.87, 2.33, 1)], 'Atlantis')).toThrow(/Atlantis/);
  });
});

describe('round2', () => {
  it('rounds to two decimals', () => {
    expect(round2(37.568295)).toBe(37.57);
    expect(round2(-84.083354)).toBe(-84.08);
    expect(round2(0.001)).toBe(0); // no negative zero
    expect(Object.is(round2(-0.001), 0)).toBe(true);
  });
});

describe('buildPlaces', () => {
  const geo = { features: [f('Seoul', 37.568295, 126.997785, 9796000)] };
  const base = { id: 'seoul', nameKo: '서울', ne: 'Seoul', timeZone: 'Asia/Seoul', climate: 'temperate' };
  it('rounds coordinates and applies the elevation table', () => {
    const [p] = buildPlaces(geo, [base], { seoul: 50 });
    expect(p).toEqual({ id: 'seoul', nameKo: '서울', latDeg: 37.57, lonDeg: 127, elevationM: 50, timeZone: 'Asia/Seoul', climate: 'temperate' });
  });
  it('defaults elevation to 0', () => {
    expect(buildPlaces(geo, [base], {})[0].elevationM).toBe(0);
  });
  it('throws on an empty or missing time zone', () => {
    expect(() => buildPlaces(geo, [{ ...base, timeZone: '' }], {})).toThrow(/time zone/i);
    expect(() => buildPlaces(geo, [{ ...base, timeZone: undefined }], {})).toThrow(/time zone/i);
  });
});
