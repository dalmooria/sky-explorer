// Builds tests/fixtures/horizons.v1.json from JPL Horizons responses.
//
//   node tools/fetch-horizons.mjs               fetch all 28 responses (>= 1 s apart), save raw, then parse
//   node tools/fetch-horizons.mjs --parse-only  re-parse tests/fixtures/raw/*.txt, no network
//
// Run by hand when the reference values need refreshing. The app and the
// tests never call Horizons.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW_DIR = path.join(ROOT, 'tests/fixtures/raw');
const OUT_FILE = path.join(ROOT, 'tests/fixtures/horizons.v1.json');
const API = 'https://ssd.jpl.nasa.gov/api/horizons.api';
const DELAY_MS = 1100;

// longitude (east positive, deg), latitude (deg), altitude (km)
export const PLACES = {
  seoul: [126.98, 37.57, 0.05],
  quito: [-78.47, -0.18, 2.85],
  sydney: [151.21, -33.87, 0.05],
  tromso: [18.96, 69.65, 0.05],
};
export const BODIES = {
  sun: 10, moon: 301, mercury: 199, venus: 299, mars: 499, jupiter: 599, saturn: 699,
};
export const TIMES = [
  '2026-11-20T12:00:00Z',
  '2026-06-21T00:00:00Z',
  '2026-12-21T12:00:00Z',
  '2027-03-10T18:00:00Z',
  '1900-06-15T12:00:00Z',
  '2100-06-15T12:00:00Z',
];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const julianDay = (iso) => new Date(iso).getTime() / 86400000 + 2440587.5;

export function buildUrl(place, body) {
  const [lon, lat, alt] = PLACES[place];
  const params = {
    format: 'text',
    COMMAND: `'${BODIES[body]}'`,
    OBJ_DATA: "'NO'",
    MAKE_EPHEM: "'YES'",
    EPHEM_TYPE: "'OBSERVER'",
    CENTER: "'coord@399'",
    COORD_TYPE: "'GEODETIC'",
    SITE_COORD: `'${lon},${lat},${alt}'`,
    TLIST: TIMES.map((t) => `'${julianDay(t)}'`).join(' '),
    QUANTITIES: "'4,9,10,13'",
    APPARENT: "'AIRLESS'",
    ANG_FORMAT: "'DEG'",
    CSV_FORMAT: "'YES'",
  };
  const query = Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');
  return `${API}?${query}`;
}

// " 2026-Nov-20 12:00:00.000" -> "2026-11-20T12:00:00Z"
// Horizons returns rows in time order, not request order, so utc must come
// from this date column.
export function parseDate(text) {
  const m = /^(\d{4})-([A-Za-z]{3})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.\d+)?$/.exec(text.trim());
  if (!m) throw new Error(`Unrecognised Horizons date: "${text}"`);
  const month = MONTHS.indexOf(m[2]) + 1;
  if (month === 0) throw new Error(`Unrecognised month in date: "${text}"`);
  const pad = (n) => String(n).padStart(2, '0');
  return `${m[1]}-${pad(month)}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`;
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

// A whole cell must be one finite number: "n.a." or "42.349junk" is an error, not NaN or 42.349.
function parseNumber(cell, what, place, body, lineNo) {
  const v = Number(cell);
  if (cell === undefined || !NUMBER.test(cell) || !Number.isFinite(v)) {
    throw new Error(`${place}-${body} line ${lineNo}: bad ${what} "${cell}"`);
  }
  return v;
}

export function parseResponse(text, place, body) {
  const lines = text.split('\n');
  const soe = lines.findIndex((l) => l.startsWith('$$SOE'));
  const eoe = lines.findIndex((l) => l.startsWith('$$EOE'));
  if (soe < 0 || eoe < 0) throw new Error(`No data block for ${place}-${body}`);
  const head = lines[soe - 2].split(',').map((s) => s.trim());
  const col = (prefix) => {
    const i = head.findIndex((h) => h.startsWith(prefix));
    if (i < 0) throw new Error(`Column ${prefix} missing for ${place}-${body}`);
    return i;
  };
  const idx = {
    az: col('Azi'), alt: col('Elev'), mag: col('APmag'), illum: col('Illu%'), diam: col('Ang-diam'),
  };
  return lines.slice(soe + 1, eoe).map((line, i) => {
    const lineNo = soe + 2 + i; // 1-based line number in the response
    const c = line.split(',').map((s) => s.trim());
    const num = (key, what) => parseNumber(c[idx[key]], what, place, body, lineNo);
    return {
      body,
      place,
      utc: parseDate(c[0]),
      azDeg: num('az', 'azimuth'),
      altDeg: num('alt', 'elevation'),
      mag: num('mag', 'APmag'),
      illumPct: num('illum', 'Illu%'),
      diamArcsec: num('diam', 'Ang-diam'),
    };
  });
}

// Before the fixture is replaced: one row for every place x body x requested time, nothing else.
export function validateRows(rows) {
  const expected = Object.keys(PLACES).length * Object.keys(BODIES).length * TIMES.length;
  if (rows.length !== expected) throw new Error(`Expected ${expected} rows, got ${rows.length}`);
  const seen = new Set();
  for (const r of rows) {
    const key = `${r.place}|${r.body}|${r.utc}`;
    if (!(r.place in PLACES) || !(r.body in BODIES) || !TIMES.includes(r.utc)) throw new Error(`Unexpected row ${key}`);
    if (seen.has(key)) throw new Error(`Duplicate row ${key}`);
    seen.add(key);
  }
}

async function fetchAll() {
  fs.mkdirSync(RAW_DIR, { recursive: true });
  for (const place of Object.keys(PLACES)) {
    for (const body of Object.keys(BODIES)) {
      const res = await fetch(buildUrl(place, body));
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${place}-${body}`);
      fs.writeFileSync(path.join(RAW_DIR, `${place}-${body}.txt`), await res.text());
      console.log(`fetched ${place}-${body}`);
      await new Promise((r) => setTimeout(r, DELAY_MS));
    }
  }
}

export function parseAll(rawDir = RAW_DIR) {
  const rows = [];
  for (const place of Object.keys(PLACES)) {
    for (const body of Object.keys(BODIES)) {
      const text = fs.readFileSync(path.join(rawDir, `${place}-${body}.txt`), 'utf8');
      rows.push(...parseResponse(text, place, body));
    }
  }
  return rows;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const parseOnly = process.argv.includes('--parse-only');
  const today = new Date().toISOString().slice(0, 10);
  let fetched = today;
  if (parseOnly && fs.existsSync(OUT_FILE)) {
    fetched = JSON.parse(fs.readFileSync(OUT_FILE, 'utf8')).fetched ?? today;
  }
  if (!parseOnly) await fetchAll();
  const rows = parseAll();
  validateRows(rows);
  if (process.argv.includes('--fetched')) {
    fetched = process.argv[process.argv.indexOf('--fetched') + 1];
  }
  fs.writeFileSync(OUT_FILE, JSON.stringify({ fetched, refraction: 'airless', rows }, null, 1) + '\n');
  console.log(`${rows.length} rows -> ${path.relative(ROOT, OUT_FILE)}`);
}
