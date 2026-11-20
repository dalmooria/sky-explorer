import fs from 'node:fs';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { parseCsv, buildStars } from './build-stars.mjs';

const raw = fs.readFileSync(new URL('../public/data/stars.v1.json', import.meta.url), 'utf8');
const data = JSON.parse(raw);
const constellations = JSON.parse(
  fs.readFileSync(new URL('../public/data/constellations.v1.json', import.meta.url), 'utf8'),
);
const F = Object.fromEntries(data.fields.map((f, i) => [f, i]));

describe('stars.v1.json', () => {
  it('records version, source, license, check date and layout', () => {
    expect(data.version).toBe(1);
    expect(data.source).toMatch(/HYG v4\.4/);
    expect(data.source).toMatch(/[0-9a-f]{40}/);
    expect(data.license).toBe('CC BY-SA 4.0');
    expect(data.checked).toBe('2026-11-20');
    expect(data.epoch).toBe('J2000');
    expect(data.magLimit).toBe(6.5);
    expect(data.fields).toEqual(['id', 'hip', 'raHours', 'decDeg', 'mag', 'ci', 'pmRaMasYr', 'pmDecMasYr']);
  });

  it('contains Sirius with the expected position, magnitude and proper motion', () => {
    const s = data.stars.find((r) => r[F.id] === 32263);
    expect(s).toBeDefined();
    expect(s[F.hip]).toBe(32349);
    expect(Math.abs(s[F.raHours] - 6.7525)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(s[F.decDeg] - -16.716)).toBeLessThanOrEqual(0.001);
    expect(Math.abs(s[F.mag] - -1.44)).toBeLessThanOrEqual(0.05);
    expect(s[F.pmRaMasYr]).toBe(-546.01);
    expect(s[F.pmDecMasYr]).toBe(-1223.08);
    expect(data.names['32263']).toBe('Sirius');
  });

  it('has exactly 8920 stars with unique ids', () => {
    expect(data.stars).toHaveLength(8920);
    expect(new Set(data.stars.map((r) => r[F.id])).size).toBe(8920);
  });

  it('has 50 stars without hip and 40 without ci', () => {
    expect(data.stars.filter((r) => r[F.hip] === null)).toHaveLength(50);
    expect(data.stars.filter((r) => r[F.ci] === null)).toHaveLength(40);
    for (const r of data.stars) {
      expect(r[F.hip] === null || Number.isInteger(r[F.hip])).toBe(true);
      expect(r[F.ci] === null || typeof r[F.ci] === 'number').toBe(true);
      expect(typeof r[F.pmRaMasYr]).toBe('number');
      expect(typeof r[F.pmDecMasYr]).toBe('number');
    }
  });

  it('keeps ranges sane and never exceeds the magnitude limit', () => {
    for (const r of data.stars) {
      expect(r[F.raHours]).toBeGreaterThanOrEqual(0);
      expect(r[F.raHours]).toBeLessThan(24);
      expect(Math.abs(r[F.decDeg])).toBeLessThanOrEqual(90);
      expect(r[F.mag]).toBeLessThanOrEqual(6.5);
    }
  });

  it('does not include the Sun (HYG id 0)', () => {
    expect(data.stars.some((r) => r[F.id] === 0)).toBe(false);
    expect(data.stars.some((r) => r[F.mag] < -20)).toBe(false);
  });

  it('includes every HIP number used by a constellation line', () => {
    const have = new Set(data.stars.map((r) => r[F.hip]).filter((h) => h !== null));
    const used = new Set(constellations.constellations.flatMap((c) => c.lines.flat()));
    expect(used.size).toBeGreaterThan(600);
    const missing = [...used].filter((h) => !have.has(h));
    expect(missing).toEqual([]);
  });

  it('adds no star only because of a constellation line (line rule changes nothing for the shipped data)', () => {
    expect(data.stars.filter((r) => r[F.mag] > data.magLimit)).toEqual([]);
    // 실은 별 목록을 HYG 꼴의 CSV 로 되돌려 빌더에 다시 넣는다. 선의 HIP 을 줘도, 등급 조건만 줘도 같은 개수여야 한다.
    const q = (v) => (v === null || v === undefined ? '' : String(v));
    const csvText = [
      '"id","hip","proper","ra","dec","pmra","pmdec","mag","ci"',
      ...data.stars.map((r) =>
        [r[F.id], r[F.hip], data.names[String(r[F.id])], r[F.raHours], r[F.decDeg], r[F.pmRaMasYr], r[F.pmDecMasYr], r[F.mag], r[F.ci]]
          .map(q)
          .join(','),
      ),
    ].join('\n');
    const lineHips = new Set(constellations.constellations.flatMap((c) => c.lines.flat()));
    const withLines = buildStars(csvText, { lineHips });
    const magnitudeOnly = buildStars(csvText, { lineHips: new Set() });
    expect(magnitudeOnly.stars.length).toBe(data.stars.length);
    expect(withLines.stars.length).toBe(magnitudeOnly.stars.length);
    expect(withLines.stars).toEqual(data.stars);
  });

  it('names refer to existing star ids', () => {
    const ids = new Set(data.stars.map((r) => String(r[F.id])));
    for (const [k, v] of Object.entries(data.names)) {
      expect(ids.has(k)).toBe(true);
      expect(v.trim()).not.toBe('');
    }
  });

  it('is at most 400KB after gzip', () => {
    expect(zlib.gzipSync(raw).length).toBeLessThanOrEqual(400 * 1024);
  });
});

describe('parsing', () => {
  const header = '"id","hip","proper","ra","dec","pmra","pmdec","mag","ci"';
  const csv = (rows) => [header, ...rows].join('\n') + '\n';
  const meta = { lineHips: new Set() };

  it('parseCsv handles quoted fields, commas and empty cells', () => {
    const rows = parseCsv('a,b,c\n1,"x, y",\n2,"he said ""hi""",z\n');
    expect(rows).toEqual([
      ['a', 'b', 'c'],
      ['1', 'x, y', ''],
      ['2', 'he said "hi"', 'z'],
    ]);
  });

  it('turns empty hip and ci into null and empty proper motion into 0', () => {
    const out = buildStars(csv(['5,,,1.5,2.5,,,3.25,', '6,60,Foo,1.5,-2.5,10.126,-20.124,3.25,0.4567']), meta);
    expect(out.stars[0]).toEqual([5, null, 1.5, 2.5, 3.25, null, 0, 0]);
    expect(out.stars[1]).toEqual([6, 60, 1.5, -2.5, 3.25, 0.457, 10.13, -20.12]);
    expect(out.names).toEqual({ 6: 'Foo' });
  });

  it('keeps stars at exactly the limit, drops fainter ones and the Sun', () => {
    const out = buildStars(csv(['0,,Sol,0,0,0,0,-26.7,0.6', '1,1,,1,1,0,0,6.5,0.1', '2,2,,1,1,0,0,6.51,0.1']), meta);
    expect(out.stars.map((r) => r[0])).toEqual([1]);
  });

  it('adds a fainter star when a constellation line uses its hip', () => {
    const out = buildStars(csv(['2,222,,1,1,0,0,7.2,0.1', '3,333,,1,1,0,0,7.3,0.1']), { lineHips: new Set([222]) });
    expect(out.stars.map((r) => r[0])).toEqual([2]);
  });
});
