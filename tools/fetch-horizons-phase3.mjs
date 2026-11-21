// Builds tests/fixtures/horizons-phase3.v1.json from JPL Horizons responses (ICRF/J2000 only).
//
//   node tools/fetch-horizons-phase3.mjs               fetch 32 responses (>= 1.1 s apart), save raw, then parse
//   node tools/fetch-horizons-phase3.mjs --parse-only  re-parse tests/fixtures/raw/phase3/*.txt, no network
//
// Observer-table quantities (Horizons manual, checked 2026-11-21):
//   1  Astrometric RA & DEC, in the reference frame of the ephemeris (ICRF)
//   32 Target north-pole RA & DEC, "consistent with the requested reference frame (ICRF ...)"
//   9  Visual magnitude, 13 Target angular diameter
// Quantities 2 (apparent, of-date) and 17 (north pole angle of date) are never requested.
// Places, times, endpoint and pacing come from tools/fetch-horizons.mjs (PLACES and TIMES are imported;
// its private number reader and julianDay are copied here because that file does not export them).
// Run by hand; the app and the tests never call Horizons.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLACES, TIMES, parseDate } from './fetch-horizons.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW_DIR = path.join(ROOT, 'tests/fixtures/raw/phase3');
const OUT_FILE = path.join(ROOT, 'tests/fixtures/horizons-phase3.v1.json');
const API = 'https://ssd.jpl.nasa.gov/api/horizons.api';
const DELAY_MS = 1100;
const USER_AGENT = 'sky-explorer-data-fetch/1.0 (static web app data build)';

export const TARGETS = {
  saturn: { id: 699, quantities: '1,32' },
  jupiter: { id: 599, quantities: '1' },
  io: { id: 501, quantities: '1' },
  europa: { id: 502, quantities: '1' },
  ganymede: { id: 503, quantities: '1' },
  callisto: { id: 504, quantities: '1' },
  uranus: { id: 799, quantities: '9,13' },
  neptune: { id: 899, quantities: '9,13' },
};
const MOONS = ['io', 'europa', 'ganymede', 'callisto'];
const ICE = ['uranus', 'neptune'];

const julianDay = (iso) => new Date(iso).getTime() / 86400000 + 2440587.5;

export function buildUrl(place, target) {
  const [lon, lat, alt] = PLACES[place];
  const params = {
    format: 'text',
    COMMAND: `'${TARGETS[target].id}'`,
    OBJ_DATA: "'NO'",
    MAKE_EPHEM: "'YES'",
    EPHEM_TYPE: "'OBSERVER'",
    CENTER: "'coord@399'",
    COORD_TYPE: "'GEODETIC'",
    SITE_COORD: `'${lon},${lat},${alt}'`,
    TLIST: TIMES.map((t) => `'${julianDay(t)}'`).join(' '),
    QUANTITIES: `'${TARGETS[target].quantities}'`,
    APPARENT: "'AIRLESS'",
    ANG_FORMAT: "'DEG'",
    CSV_FORMAT: "'YES'",
  };
  const query = Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');
  return `${API}?${query}`;
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

// A whole cell must be one finite number: "n.a." or "12.4junk" is an error.
function parseNumber(cell, what, place, target, lineNo) {
  const v = Number(cell);
  if (cell === undefined || !NUMBER.test(cell) || !Number.isFinite(v)) {
    throw new Error(`${place}-${target} line ${lineNo}: bad ${what} "${cell}"`);
  }
  return v;
}

// Columns are found by their header label; only the ones present in the response are read.
const COLUMNS = {
  raDeg: 'R.A._(ICRF)',
  decDeg: 'DEC_(ICRF)',
  mag: 'APmag',
  angDiamArcsec: 'Ang-diam',
  poleRaDeg: 'N.Pole-RA',
  poleDecDeg: 'N.Pole-DC',
};

export function parseResponse(text, place, target) {
  const lines = text.split('\n');
  const soe = lines.findIndex((l) => l.startsWith('$$SOE'));
  const eoe = lines.findIndex((l) => l.startsWith('$$EOE'));
  if (soe < 0 || eoe < 0) throw new Error(`No data block for ${place}-${target}`);
  const head = lines[soe - 2].split(',').map((s) => s.trim());
  const idx = {};
  for (const [key, label] of Object.entries(COLUMNS)) {
    const i = head.indexOf(label);
    if (i >= 0) idx[key] = i;
  }
  return lines.slice(soe + 1, eoe).map((line, i) => {
    const lineNo = soe + 2 + i;
    const c = line.split(',').map((s) => s.trim());
    const row = { utc: parseDate(c[0]) };
    for (const [key, col] of Object.entries(idx)) row[key] = parseNumber(c[col], key, place, target, lineNo);
    return row;
  });
}

export function validateFixture(f) {
  const n = Object.keys(PLACES).length * TIMES.length;
  const check = (rows, expected, keyOf, name) => {
    if (rows.length !== expected) throw new Error(`${name}: expected ${expected} rows, got ${rows.length}`);
    const seen = new Set();
    for (const r of rows) {
      const key = keyOf(r);
      if (!(r.place in PLACES) || !TIMES.includes(r.utc)) throw new Error(`${name}: unexpected row ${key}`);
      if (seen.has(key)) throw new Error(`${name}: duplicate row ${key}`);
      seen.add(key);
    }
  };
  check(f.saturn, n, (r) => `${r.place}|${r.utc}`, 'saturn');
  check(f.jupiterMoons, n, (r) => `${r.place}|${r.utc}`, 'jupiterMoons');
  check(f.iceGiants, n * ICE.length, (r) => `${r.body}|${r.place}|${r.utc}`, 'iceGiants');
  for (const r of f.iceGiants) if (!ICE.includes(r.body)) throw new Error(`iceGiants: unexpected body ${r.body}`);
}

function readTarget(rawDir, place, target) {
  const text = fs.readFileSync(path.join(rawDir, `${place}-${target}.txt`), 'utf8');
  return parseResponse(text, place, target);
}

export function buildFixture(rawDir = RAW_DIR, checked = null) {
  const saturn = [];
  const jupiterMoons = [];
  const iceGiants = [];
  for (const place of Object.keys(PLACES)) {
    for (const r of readTarget(rawDir, place, 'saturn')) {
      saturn.push({
        place, utc: r.utc, raDeg: r.raDeg, decDeg: r.decDeg, poleRaDeg: r.poleRaDeg, poleDecDeg: r.poleDecDeg,
      });
    }
    const jup = readTarget(rawDir, place, 'jupiter');
    const moons = Object.fromEntries(MOONS.map((m) => [m, readTarget(rawDir, place, m)]));
    jup.forEach((j, i) => {
      const moonPos = {};
      for (const m of MOONS) {
        if (moons[m][i].utc !== j.utc) throw new Error(`${place}-${m}: time order differs from Jupiter`);
        moonPos[m] = { raDeg: moons[m][i].raDeg, decDeg: moons[m][i].decDeg };
      }
      jupiterMoons.push({ place, utc: j.utc, jupiter: { raDeg: j.raDeg, decDeg: j.decDeg }, moons: moonPos });
    });
    for (const body of ICE) {
      for (const r of readTarget(rawDir, place, body)) {
        iceGiants.push({ body, place, utc: r.utc, angDiamArcsec: r.angDiamArcsec, mag: r.mag });
      }
    }
  }
  return {
    source: 'JPL Horizons observer tables (https://ssd.jpl.nasa.gov/api/horizons.api); quantities 1, 32, 9, 13; airless, topocentric',
    checked,
    frame: 'ICRF',
    saturn,
    jupiterMoons,
    iceGiants,
  };
}

async function fetchAll() {
  fs.mkdirSync(RAW_DIR, { recursive: true });
  for (const place of Object.keys(PLACES)) {
    for (const target of Object.keys(TARGETS)) {
      const res = await fetch(buildUrl(place, target), { headers: { 'User-Agent': USER_AGENT } });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${place}-${target}`);
      fs.writeFileSync(path.join(RAW_DIR, `${place}-${target}.txt`), await res.text());
      console.log(`fetched ${place}-${target}`);
      await new Promise((r) => setTimeout(r, DELAY_MS));
    }
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const parseOnly = process.argv.includes('--parse-only');
  let checked = new Date().toISOString().slice(0, 10);
  if (parseOnly && fs.existsSync(OUT_FILE)) checked = JSON.parse(fs.readFileSync(OUT_FILE, 'utf8')).checked ?? checked;
  if (!parseOnly) await fetchAll();
  const fixture = buildFixture(RAW_DIR, checked);
  validateFixture(fixture);
  fs.writeFileSync(OUT_FILE, JSON.stringify(fixture, null, 1) + '\n');
  console.log(`${fixture.saturn.length}/${fixture.jupiterMoons.length}/${fixture.iceGiants.length} rows -> ${path.relative(ROOT, OUT_FILE)}`);
}
