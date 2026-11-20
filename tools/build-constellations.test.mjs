import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { convertLine, officialIau, parseKoNames } from './build-constellations.mjs';

const data = JSON.parse(
  fs.readFileSync(new URL('../public/data/constellations.v1.json', import.meta.url), 'utf8'),
);

describe('constellations.v1.json', () => {
  it('records version, source, license and check date', () => {
    expect(data.version).toBe(1);
    expect(data.source).toMatch(/[0-9a-f]{40}/);
    expect(data.source).toMatch(/ko\.wikipedia\.org/);
    expect(data.license).toMatch(/CC BY-SA/);
    expect(data.checked).toBe('2026-11-20');
  });

  it('has exactly 88 constellations with unique iau codes', () => {
    expect(data.constellations).toHaveLength(88);
    expect(new Set(data.constellations.map((c) => c.iau)).size).toBe(88);
  });

  it('has a non-empty Korean name for every constellation', () => {
    for (const c of data.constellations) {
      expect(typeof c.nameKo).toBe('string');
      expect(c.nameKo.trim()).not.toBe('');
      expect(c.nameKo).not.toMatch(/[\[\]{}<>|]/);
    }
  });

  it('has polylines of at least 2 integer HIP numbers', () => {
    for (const c of data.constellations) {
      expect(c.lines.length).toBeGreaterThan(0);
      for (const line of c.lines) {
        expect(line.length).toBeGreaterThanOrEqual(2);
        for (const hip of line) expect(Number.isInteger(hip)).toBe(true);
      }
    }
  });

  it('draws Orion with Betelgeuse (27989) and Rigel (24436)', () => {
    const ori = data.constellations.find((c) => c.iau === 'Ori');
    const hips = new Set(ori.lines.flat());
    expect(hips.has(27989)).toBe(true);
    expect(hips.has(24436)).toBe(true);
    expect(ori.nameKo).toBe('오리온자리');
  });
});

describe('convertLine', () => {
  it('strips the "thin" width marker', () => {
    expect(convertLine(['thin', 33856, 33152, 31592])).toEqual([33856, 33152, 31592]);
  });

  it('keeps plain numeric lines unchanged', () => {
    expect(convertLine([1, 2, 3])).toEqual([1, 2, 3]);
  });

  it('throws on any other string instead of dropping it silently', () => {
    expect(() => convertLine(['bold', 1, 2])).toThrow();
    expect(() => convertLine([1, 'x', 2])).toThrow();
  });

  it('throws on non-integer numbers', () => {
    expect(() => convertLine([1, NaN, 2])).toThrow();
    expect(() => convertLine([1, 2.5])).toThrow();
  });

  it('throws when fewer than 2 points remain', () => {
    expect(() => convertLine(['thin', 5])).toThrow();
  });
});

describe('parseKoNames', () => {
  const wikitext = `{| class="wikitable"
|-
| 안드로메다자리<br />Andromeda, {{IPAc-en|a}}<ref name=OED>x</ref> || And || Andr || Andromedae
|-
| [[공기펌프자리]]<br />Antlia || Ant || Antl || Antliae
|-
| [[기린자리]] <br />Camelopardalis || Cam || Caml || x
|}`;
  it('maps IAU abbreviation to the Korean name in the same row', () => {
    const m = parseKoNames(wikitext);
    expect(m.get('And')).toBe('안드로메다자리');
    expect(m.get('Ant')).toBe('공기펌프자리');
    expect(m.get('Cam')).toBe('기린자리');
    expect(m.size).toBe(3);
  });
});

describe('Tra -> TrA alias guard', () => {
  it('maps Stellarium "Tra" to TrA when the Latin name is Triangulum Australe', () => {
    expect(officialIau({ iau: 'Tra', common_name: { native: 'Triangulum Australe' } })).toBe('TrA');
  });
  it('throws when "Tra" carries another Latin name', () => {
    expect(() => officialIau({ iau: 'Tra', common_name: { native: 'Triangulum' } })).toThrow(/Triangulum Australe/);
    expect(() => officialIau({ iau: 'Tra' })).toThrow();
  });
  it('leaves other codes alone', () => {
    expect(officialIau({ iau: 'Ori', common_name: { native: 'Orion' } })).toBe('Ori');
  });
});
