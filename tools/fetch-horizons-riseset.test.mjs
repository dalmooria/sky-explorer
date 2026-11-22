import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BODIES, DATES, PLACES, SOURCE, analyseDay, buildInput, dayStartMs, fixtureText, interpolateCrossing, parseAll, parseResponse, requestTimes,
} from './fetch-horizons-riseset.mjs';
import { PLACES as POSITION_PLACES } from './fetch-horizons.mjs';

const fixtureFile = fs.readFileSync(new URL('../tests/fixtures/horizons-riseset.v1.json', import.meta.url), 'utf8');
const fixture = JSON.parse(fixtureFile);
const MIN = 60000;

describe('Horizons rise/set fixture: source and date', () => {
  it('uses the same four places as the position fixture and four bodies on two dates', () => {
    expect(PLACES).toEqual(POSITION_PLACES);
    expect(Object.keys(BODIES)).toEqual(['sun', 'moon', 'jupiter', 'saturn']);
    expect(DATES).toEqual(['2026-01-15', '2026-07-15']);
  });

  it('records the fetch date and the source the tool sends', () => {
    expect(fixture.fetched).toBe('2026-11-22');
    expect(fixture.source).toEqual(SOURCE);
    expect(SOURCE.request.APPARENT).toBe('AIRLESS');
    expect(SOURCE.request.QUANTITIES).toBe('4');
    expect(SOURCE.documentation.map((d) => d.url)).toEqual([
      'https://ssd-api.jpl.nasa.gov/doc/horizons.html',
      'https://ssd-api.jpl.nasa.gov/doc/horizons_file.html',
      'https://ssd.jpl.nasa.gov/horizons/manual.html',
    ]);
    expect(SOURCE.whyNotRiseSetOption).toMatch(/refracted upper limb/);
  });

  it('every request input file carries the recorded settings and a calendar TLIST', () => {
    expect(SOURCE.api).toBe('https://ssd.jpl.nasa.gov/api/horizons_file.api');
    for (const place of Object.keys(PLACES)) {
      for (const body of Object.keys(BODIES)) {
        for (const date of DATES) {
          const lines = buildInput(place, body, [dayStartMs(place, date)]).trimEnd().split('\n');
          expect(lines[0]).toBe('!$$SOF');
          const settings = Object.fromEntries(lines.slice(1).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
          for (const [k, v] of Object.entries(SOURCE.request)) if (k !== 'format') expect(settings[k], k).toBe(`'${v}'`);
          expect(settings.COMMAND).toBe(`'${BODIES[body]}'`);
          expect(settings.SITE_COORD).toBe(`'${PLACES[place].join(',')}'`);
          expect(settings.TLIST).toMatch(/^'2026-(Jan|Jul)-1[45] \d\d:\d\d'$/);
        }
      }
    }
  });

  it('the tool writes exactly the committed file from the raw responses', () => {
    expect(fixtureText(fixture.fetched, parseAll())).toBe(fixtureFile);
  });
});

describe('request times', () => {
  it('the day starts at local mean midnight (UTC minus longitude / 15 h, to the minute)', () => {
    expect(new Date(dayStartMs('seoul', '2026-01-15')).toISOString()).toBe('2026-01-14T15:32:00.000Z');
    expect(new Date(dayStartMs('quito', '2026-01-15')).toISOString()).toBe('2026-01-15T05:14:00.000Z');
  });

  it('asks for every hour of the day and every minute within 10 minutes of each window centre', () => {
    const start = dayStartMs('seoul', '2026-01-15');
    const t = requestTimes(start, [start + 300 * MIN]);
    expect(t).toHaveLength(25 + 21 - 1); // the window's 15:32+5h = 20:32 is also an hourly time
    expect(t[0]).toBe(start);
    expect(t[t.length - 1]).toBe(start + 24 * 60 * MIN);
    expect(t).toContain(start + 290 * MIN);
    expect(t).toContain(start + 310 * MIN);
    expect([...t].sort((a, b) => a - b)).toEqual(t);
  });
});

describe('crossings', () => {
  it('interpolates linearly between the two samples', () => {
    const c = interpolateCrossing({ utc: '2026-01-15T00:00:00Z', altDeg: -0.1 }, { utc: '2026-01-15T00:01:00Z', altDeg: 0.3 });
    expect(c).toBe('2026-01-15T00:00:15.000Z');
  });

  const start = Date.parse('2026-01-15T00:00:00Z');
  const s = (min, altDeg) => ({ utc: new Date(start + min * MIN).toISOString().replace('.000Z', 'Z'), altDeg });
  const hourly = (fn) => Array.from({ length: 25 }, (_, h) => s(h * 60, fn(h * 60)));

  it('finds a rise and a set from minute pairs and checks them against the hourly signs', () => {
    const alt = (m) => (m >= 365.5 && m <= 1085.5 ? 1 : -1) * (Math.abs(m - 365.5) < Math.abs(m - 1085.5) ? Math.abs(m - 365.5) : Math.abs(m - 1085.5)) * 0.2;
    const minutes = [...[365, 366].map((m) => s(m, alt(m))), ...[1085, 1086].map((m) => s(m, alt(m)))];
    const rows = analyseDay([...hourly(alt), ...minutes], 'seoul', 'sun', '2026-01-15', start);
    expect(rows.map((r) => r.kind)).toEqual(['rise', 'set']);
    expect(rows[0].before.utc).toBe(s(365, 0).utc);
    expect(rows[0].after.utc).toBe(s(366, 0).utc);
    expect(rows[0].refUtc).toBe('2026-01-15T06:05:30.000Z');
  });

  it('records a day without a crossing with the midnight and noon elevations', () => {
    const rows = analyseDay(hourly(() => -5), 'tromso', 'sun', '2026-01-15', start);
    expect(rows).toEqual([{ body: 'sun', place: 'tromso', date: '2026-01-15', kind: 'none', midnight: s(0, -5), noon: s(720, -5) }]);
  });

  it('throws when the hourly signs show a crossing that no minute window caught', () => {
    const alt = (m) => (m > 400 ? 1 : -1);
    expect(() => analyseDay(hourly(alt), 'seoul', 'sun', '2026-01-15', start)).toThrow(/seoul-sun-2026-01-15/);
  });
});

describe('strict parsing', () => {
  const raw = fs.readFileSync(new URL('../tests/fixtures/raw/riseset/seoul-sun-2026-01-15.txt', import.meta.url), 'utf8');

  it('accepts the real response', () => {
    expect(parseResponse(raw, 'seoul-sun-2026-01-15').length).toBeGreaterThan(25);
  });

  it('rejects a non-numeric elevation', () => {
    const line = raw.split('\n').find((l) => /^ 2026-Jan-1\d /.test(l));
    const cells = line.split(',');
    cells[4] = '  n.a.';
    const bad = raw.replace(line, cells.join(','));
    expect(bad).not.toBe(raw);
    expect(() => parseResponse(bad, 'seoul-sun-2026-01-15')).toThrow(/seoul-sun-2026-01-15.*n\.a\./);
  });
});

describe('fixture rows', () => {
  it('covers every place, body and date, and a day is either crossings or one "none" row', () => {
    for (const place of Object.keys(PLACES)) {
      for (const body of Object.keys(BODIES)) {
        for (const date of DATES) {
          const day = fixture.rows.filter((r) => r.place === place && r.body === body && r.date === date);
          expect(day.length, `${place}-${body}-${date}`).toBeGreaterThan(0);
          if (day.some((r) => r.kind === 'none')) expect(day).toHaveLength(1);
        }
      }
    }
  });

  it('every crossing is bracketed by samples one minute apart whose elevations change sign the right way', () => {
    for (const r of fixture.rows.filter((x) => x.kind !== 'none')) {
      expect(Date.parse(r.after.utc) - Date.parse(r.before.utc)).toBe(MIN);
      if (r.kind === 'rise') expect(r.before.altDeg < 0 && r.after.altDeg >= 0).toBe(true);
      else expect(r.before.altDeg >= 0 && r.after.altDeg < 0).toBe(true);
      expect(r.refUtc).toBe(interpolateCrossing(r.before, r.after));
    }
  });

  it('a "none" day has midnight and noon elevations of the same sign', () => {
    for (const r of fixture.rows.filter((x) => x.kind === 'none')) expect(r.midnight.altDeg < 0).toBe(r.noon.altDeg < 0);
  });
});
