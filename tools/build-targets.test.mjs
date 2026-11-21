import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  optNumber,
  parseOpenNgcCsv,
  parseOpenNgcDec,
  parseOpenNgcRa,
  parseWdsLine,
  positionAngleDeg,
  selectFieldStars,
  separationArcsec,
} from './build-targets.mjs';

// 실제 WDS 요약 파일(wdsweb_summ2.txt, 2026-11-21)의 줄을 그대로 옮겼다.
const ALBIREO = '19307+2758STFA 43AB    1755 2025  296  58  54  34.2  34.3  3.19  4.68 K3II+B9.5 +006-015 -001-001          NS   193043.29+275734.9';
const MIZAR_ALCOR = '13239+5456STF1744AC    1831 2020   15  72  73 720.0 715.5  2.23  4.01 A1VpSrSi  +121-022 +119-018          NV   132355.42+545531.5';
const ACRUX = '12266-6306DUN 252AB    1826 2024  104 114 111   5.4   3.5  1.25  1.55 B0.5V+B1V -035-015 -043-008 -62 2745 NL   122635.94-630556.6';
const ALMACH = '02039+4220STF 205A,BC  1777 2025  380  67  61  12.0   8.3  2.31  5.02 K3IIb     +042-049 +017-047 +41  395 NS   020353.92+421947.5';
const MISSING = '19307+2758RBR  12Ba,Bb   -1   -1    0  -1  -1  -1.0  -1.0  5.1   9.2  B8V+G4V   -002-001          +27 3411 NX   193045.40+275755.0';
const NO_MAG = '18443+3940STFA 37EI    2000 2015    7  68  68 109.1 108.9 12.3  10.12           -000-007 -007-004          N    184420.41+393742.8';

describe('OpenNGC coordinates', () => {
  it('reads RA in hours and Dec in degrees (Andromeda galaxy)', () => {
    expect(parseOpenNgcRa('00:42:44.35')).toBeCloseTo(0.71232, 5);
    expect(parseOpenNgcDec('+41:16:08.6')).toBeCloseTo(41.2691, 4);
  });
  it('keeps the minus sign of a declination between 0 and -1 degrees', () => {
    expect(parseOpenNgcDec('-00:30:00.0')).toBeCloseTo(-0.5, 10);
    expect(parseOpenNgcDec('-60:21:22.7')).toBeCloseTo(-60.35631, 4);
  });
});

describe('optNumber', () => {
  it('turns an empty cell into null, not 0', () => {
    expect(optNumber('')).toBeNull();
    expect(optNumber('  ')).toBeNull();
    expect(optNumber(undefined)).toBeNull();
    expect(optNumber('0')).toBe(0);
    expect(optNumber('16.50')).toBe(16.5);
  });
});

describe('parseOpenNgcCsv', () => {
  it('reads semicolon-separated rows by header name and keeps empty cells empty', () => {
    const rows = parseOpenNgcCsv('Name;Type;MajAx;MinAx\nNGC6205;GCl;16.50;\nNGC0224;G;177.83;69.66\n');
    expect(rows).toEqual([
      { Name: 'NGC6205', Type: 'GCl', MajAx: '16.50', MinAx: '' },
      { Name: 'NGC0224', Type: 'G', MajAx: '177.83', MinAx: '69.66' },
    ]);
  });
});

describe('separation and position angle', () => {
  it('RA one second of time larger at Dec 0 is 15 arcsec away at 90 degrees', () => {
    const ra = 6;
    const ra2 = ra + 1 / 3600;
    expect(separationArcsec(ra, 0, ra2, 0)).toBeCloseTo(15, 6);
    expect(positionAngleDeg(ra, 0, ra2, 0)).toBeCloseTo(90, 6);
  });
  it('north is 0 degrees, south 180, west 270', () => {
    expect(positionAngleDeg(6, 10, 6, 10.01)).toBeCloseTo(0, 6);
    expect(positionAngleDeg(6, 10, 6, 9.99)).toBeCloseTo(180, 6);
    expect(positionAngleDeg(6, 0, 6 - 1 / 3600, 0)).toBeCloseTo(270, 6);
  });
  it('separation is symmetric and handles the RA wrap at 24h', () => {
    expect(separationArcsec(23.9999, 0, 0.0001, 0)).toBeCloseTo(separationArcsec(0.0001, 0, 23.9999, 0), 9);
    expect(separationArcsec(23.9999, 0, 0.0001, 0)).toBeCloseTo(2 * 0.0001 * 15 * 3600, 3);
  });
});

describe('selectFieldStars', () => {
  const star = (id, raHours, decDeg, mag) => ({ id, hip: null, raHours, decDeg, mag, ci: null, pmRaMasYr: 0, pmDecMasYr: 0 });
  it('keeps stars inside the radius with 6.5 < mag <= 8.0 only', () => {
    const stars = [
      star(1, 6, 0, 7.0), // in
      star(2, 6, 0, 6.5), // 6.5 itself belongs to the sky stars
      star(3, 6, 0, 6.4),
      star(4, 6, 0, 8.0), // in
      star(5, 6, 0, 8.01),
      star(6, 6, 2.9, 7.0), // in (2.9 deg)
      star(7, 6, 3.4, 7.0), // outside 3.3 deg
      star(8, 6, -3.2, 7.5), // in
    ];
    const got = selectFieldStars(stars, { raHours: 6, decDeg: 0 }, 3.3).map((s) => s.id);
    expect(got).toEqual([1, 4, 6, 8]);
  });
  it('drops stars within the exclusion radius of any given point', () => {
    const stars = [star(1, 6, 0, 7.0), star(2, 6, 0.1, 7.0), star(3, 6, 1, 7.0)];
    const got = selectFieldStars(stars, { raHours: 6, decDeg: 0 }, 3.3, [{ raHours: 6, decDeg: 0.0001 }], 60);
    expect(got.map((s) => s.id)).toEqual([2, 3]);
  });
});

describe('parseWdsLine', () => {
  it('reads Albireo (STFA 43 AB): last year, last PA and separation, both magnitudes', () => {
    const w = parseWdsLine(ALBIREO);
    expect(w.wdsId).toBe('STFA 43 AB');
    expect(w.discoverer).toBe('STFA 43');
    expect(w.components).toBe('AB');
    expect(w.coord).toBe('19307+2758');
    expect(w.lastYear).toBe(2025);
    expect(w.paDeg).toBe(54);
    expect(w.sepArcsec).toBe(34.3);
    expect(w.mag1).toBe(3.19);
    expect(w.mag2).toBe(4.68);
    expect(w.notes).toContain('N');
  });
  it('reads the Mizar-Alcor line and a line with a comma in the components', () => {
    const m = parseWdsLine(MIZAR_ALCOR);
    expect(m.wdsId).toBe('STF1744 AC');
    expect(m.sepArcsec).toBe(715.5);
    expect(m.paDeg).toBe(73);
    expect(m.lastYear).toBe(2020);
    const a = parseWdsLine(ALMACH);
    expect(a.wdsId).toBe('STF 205 A,BC');
    expect(a.components).toBe('A,BC');
    expect(a.sepArcsec).toBe(8.3);
    expect(a.paDeg).toBe(61);
  });
  it('reads a southern line (Acrux)', () => {
    const x = parseWdsLine(ACRUX);
    expect(x.coord).toBe('12266-6306');
    expect(x.sepArcsec).toBe(3.5);
    expect(x.paDeg).toBe(111);
    expect(x.mag1).toBe(1.25);
    expect(x.mag2).toBe(1.55);
  });
  it('treats -1 placeholders and blank magnitudes as null, never as values', () => {
    const m = parseWdsLine(MISSING);
    expect(m.lastYear).toBeNull();
    expect(m.paDeg).toBeNull();
    expect(m.sepArcsec).toBeNull();
    const n = parseWdsLine(NO_MAG);
    expect(n.mag1).toBe(12.3);
    expect(n.mag2).toBe(10.12);
    const blank = parseWdsLine('18443+3940CHR  77Ca,Cb 1985 2005    5  66 225   0.2   0.1  5.25   .   A6IV      +008+054          +39 3510 NO   184422.78+393645.8');
    expect(blank.mag2).toBeNull();
  });
});

// 원본이 data-src/ 에 있을 때만: 만든 JSON 을 원본 칸과 대조한다 (원본은 커밋하지 않는다).
const NGC = new URL('../data-src/openngc-NGC.csv', import.meta.url);
const ADD = new URL('../data-src/openngc-addendum.csv', import.meta.url);
const haveSource = fs.existsSync(NGC) && fs.existsSync(ADD);

describe.skipIf(!haveSource)('generated targets match the OpenNGC cells', () => {
  const load = () => {
    const rows = parseOpenNgcCsv(fs.readFileSync(NGC, 'utf8')).concat(parseOpenNgcCsv(fs.readFileSync(ADD, 'utf8')));
    return {
      byName: new Map(rows.map((r) => [r.Name, r])),
      out: JSON.parse(fs.readFileSync(new URL('../src/targets/targets.generated.json', import.meta.url), 'utf8')),
    };
  };
  const FROM = {
    pleiades: 'Mel022',
    hyades: 'C041',
    beehive: 'NGC2632',
    'jewel-box': 'NGC4755',
    m13: 'NGC6205',
    'omega-centauri': 'NGC5139',
    '47-tucanae': 'NGC0104',
    'orion-nebula': 'NGC1976',
    'ring-nebula': 'NGC6720',
    'lagoon-nebula': 'NGC6523',
    'carina-nebula': 'NGC3372',
    andromeda: 'NGC0224',
    lmc: 'ESO056-115',
    m81: 'NGC3031',
    m82: 'NGC3034',
  };
  for (const [id, name] of Object.entries(FROM)) {
    it(`${id} (${name}) copies MajAx, MinAx, PosAng and the magnitude cell exactly`, () => {
      const { byName, out } = load();
      const t = out.targets.find((x) => x.id === id);
      const r = byName.get(name);
      expect(t, id).toBeDefined();
      expect(r, name).toBeDefined();
      expect(t.sizeArcmin.major).toBe(optNumber(r.MajAx));
      expect(t.sizeArcmin.minor).toBe(optNumber(r.MinAx));
      expect(t.sizeArcmin.paDeg).toBe(optNumber(r.PosAng));
      const v = optNumber(r['V-Mag']);
      const b = optNumber(r['B-Mag']);
      expect(t.mag).toBe(v ?? b);
      expect(t.magBand).toBe(v !== null ? 'V' : b !== null ? 'B' : null);
    });
  }
});
