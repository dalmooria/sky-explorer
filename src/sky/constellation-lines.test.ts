import { expect, test } from 'vitest';
import type { SkyData, Star } from '../data/load';
import { buildLineAttributes } from './constellation-lines';
import { buildStarAttributes } from './star-field';

const star = (hip: number, raHours: number, decDeg: number, pmRa: number, pmDec: number): Star => ({
  id: hip + 100000,
  hip,
  raHours,
  decDeg,
  mag: 3,
  ci: 0.5,
  pmRaMasYr: pmRa,
  pmDecMasYr: pmDec,
});

const stars = [star(1, 11.88, 37.7, 4003.69, -5813), star(2, 12.5, 30, 0, 0), star(3, 13, 25, -100, 50)];
const data: Pick<SkyData, 'byHip' | 'constellations'> = {
  byHip: new Map(stars.map((s) => [s.hip!, s])),
  constellations: [{ iau: 'Tst', nameKo: '시험자리', lines: [[1, 2, 3], [3, 1]] }],
};

test('each polyline becomes segments whose endpoints carry the star attributes', () => {
  const lines = buildLineAttributes(data);
  const starAttrs = buildStarAttributes(stars);
  const expectedHips = [1, 2, 2, 3, 3, 1];
  expect(lines.position.length).toBe(expectedHips.length * 3);
  expect(lines.pm.length).toBe(expectedHips.length * 3);
  expectedHips.forEach((hip, v) => {
    const s = stars.findIndex((x) => x.hip === hip);
    expect(Array.from(lines.position.slice(v * 3, v * 3 + 3))).toEqual(Array.from(starAttrs.position.slice(s * 3, s * 3 + 3)));
    expect(Array.from(lines.pm.slice(v * 3, v * 3 + 3))).toEqual(Array.from(starAttrs.pm.slice(s * 3, s * 3 + 3)));
  });
});
