// Builds tests/fixtures/horizons-riseset.v1.json: when each body's centre crosses elevation 0° with no
// refraction, from Horizons' own airless elevations sampled every minute around each crossing.
//
//   node tools/fetch-horizons-riseset.mjs               fetch 32 responses (>= 1.1 s apart), save raw, then parse
//   node tools/fetch-horizons-riseset.mjs --parse-only  re-parse tests/fixtures/raw/riseset/*.txt, no network
//
// Run by hand when the reference values need refreshing. The app and the tests never call Horizons.
//
// Horizons' own rise/transit/set option is not used: for the Sun and Moon it times the refracted upper limb,
// while the app asks when the centre crosses 0° without refraction (see SOURCE.whyNotRiseSetOption).
//
// Where to sample is chosen with astronomy-engine (the same calls as src/astro/bodies.ts): that only picks the
// request windows. The reference times come from Horizons' elevations alone, and the hourly samples of the
// whole day check that no Horizons crossing was missed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Body, Equator, Horizon, Observer } from 'astronomy-engine';
import { PLACES, parseDate } from './fetch-horizons.mjs';

export { PLACES };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW_DIR = path.join(ROOT, 'tests/fixtures/raw/riseset');
const OUT_FILE = path.join(ROOT, 'tests/fixtures/horizons-riseset.v1.json');
// The file-based API: the GET API answered HTTP 502 to the long TLIST URLs (about 2,000 characters).
const API = 'https://ssd.jpl.nasa.gov/api/horizons_file.api';
const DELAY_MS = 1100;
const MIN = 60000;
const WINDOW_MIN = 10;

export const BODIES = { sun: 10, moon: 301, jupiter: 599, saturn: 699 };
export const DATES = ['2026-01-15', '2026-07-15'];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// The parameters that are the same in every request (values without Horizons' quotes; `format` is sent bare).
// COMMAND (the body's id), SITE_COORD (the place) and TLIST (the times) vary per request. `format` is a form
// field next to the input file; the rest are lines of the input file.
const FIXED_PARAMS = {
  format: 'text',
  OBJ_DATA: 'NO',
  MAKE_EPHEM: 'YES',
  EPHEM_TYPE: 'OBSERVER',
  CENTER: 'coord@399',
  COORD_TYPE: 'GEODETIC',
  QUANTITIES: '4',
  APPARENT: 'AIRLESS',
  ANG_FORMAT: 'DEG',
  CSV_FORMAT: 'YES',
  TIME_TYPE: 'UT',
  TLIST_TYPE: 'CAL',
};

export const SOURCE = {
  service: 'JPL Horizons API, NASA/JPL Solar System Dynamics',
  api: API,
  request: FIXED_PARAMS,
  perRequest: "POST with form fields format=text and input=<file>. The file starts with !$$SOF and has one KEY='value' line per setting: the fixed ones above and COMMAND='<body id>', SITE_COORD='<lon>,<lat>,<alt km>', TLIST=calendar UT times 'YYYY-Mon-DD HH:MM' separated by spaces",
  places: PLACES,
  bodies: BODIES,
  dates: DATES,
  day: 'From local mean midnight (00:00 UTC of the date minus east longitude / 15 h, rounded to the minute) for 24 hours.',
  times: 'Every hour of the day (25 times, midnight to midnight) and every minute within 10 minutes of each crossing. The windows were placed with astronomy-engine; that only chooses where to sample.',
  method: 'A crossing is two samples one minute apart whose elevations have opposite signs (elevation < 0 is below). The reference time is linear interpolation of elevation 0 between them, rounded to the millisecond. The number of crossings found must equal the number of sign changes between hourly samples. A day with none is stored with the midnight and noon elevations.',
  documentation: [
    {
      url: 'https://ssd-api.jpl.nasa.gov/doc/horizons.html',
      checked: '2026-11-22',
      quotes: [
        'APPARENT: AIRLESS, REFRACTED — toggles refraction correction of apparent coordinates (Earth topocentric only)',
        'If URL-length limits are encountered when specifying long TLISTS, the file-based Horizons API provides an alternate input method that supports long lists without the need for URL character-encoding.',
        'The Horizons TLIST parameter allows specification of up to 10,000 discrete output times, though URL length limits may impose smaller limits depending on local software. When using TLIST, do not use any of the other time-span parameters:  START_TIME, STOP_TIME, or STEP_SIZE, but do consider using TLIST_TYPE and TIME_TYPE to ensure your  input is interpreted as intended.',
        "TLIST values may be specified as individually quote-wrapped Julian Day numbers (JD), Modified Julian Day numbers (MJD, where MJD = JD - 2400000.5, the number of days since 1858-Nov-17), or any calendar date form that Horizons recognizes, such as ‘2035-Jul-12 10:17:19.373’.",
        'R_T_S_ONLY: NO, YES — toggles output only at target rise/transit/set',
        'RAD — Radar horizon (geometric horizon, NO refraction) — STEP_SIZE=\'1m RAD\' (RTS with +/-1 minute resolution)',
      ],
    },
    {
      url: 'https://ssd-api.jpl.nasa.gov/doc/horizons_file.html',
      checked: '2026-11-22',
      quotes: [
        'An input file must be created containing settings appropriate for the desired ephemeris results.',
        'curl -s -F format=text -F input=@my_input_file.txt https://ssd.jpl.nasa.gov/api/horizons_file.api > results.txt',
      ],
    },
    {
      url: 'https://ssd.jpl.nasa.gov/horizons/manual.html',
      checked: '2026-11-22',
      version: 'Version 4.98e (August 25, 2026)',
      quotes: [
        'Elevation angle is with respect to plane perpendicular to local zenith direction.  TOPOCENTRIC ONLY.',
        'Labels:  Azi____(a-app)___Elev  (airless)',
        'Both Moon and Sun rise/set are based on when the refracted upper limb of the object reaches the specified elevation. Transit and maximum elevation are based on the center of the target body.',
      ],
    },
  ],
  whyNotRiseSetOption: "The app decides 'below the horizon' when the centre's airless altitude is below 0° (src/astro/observability.ts, bodyState in src/astro/bodies.ts). Horizons' rise/set option cannot ask that for the Sun and Moon: 'Both Moon and Sun rise/set are based on when the refracted upper limb of the object reaches the specified elevation.' So the reference is Horizons' airless elevation (QUANTITIES=4, APPARENT=AIRLESS) sampled every minute.",
};

export function fixtureText(fetched, rows) {
  return JSON.stringify({ fetched, source: SOURCE, rows }, null, 1) + '\n';
}

/** Local mean midnight of the date at the place, in UTC ms, rounded to the minute. */
export function dayStartMs(place, date) {
  const lon = PLACES[place][0];
  return Date.parse(`${date}T00:00:00Z`) - Math.round((lon / 15) * 60) * MIN;
}

const pad = (n) => String(n).padStart(2, '0');
function calendar(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${MONTHS[d.getUTCMonth()]}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** Hourly times of the day plus every minute within WINDOW_MIN of each window centre, sorted, unique. */
export function requestTimes(start, centres) {
  const set = new Set();
  for (let h = 0; h <= 24; h++) set.add(start + h * 60 * MIN);
  for (const c of centres) for (let k = -WINDOW_MIN; k <= WINDOW_MIN; k++) set.add(c + k * MIN);
  return [...set].sort((a, b) => a - b);
}

/** The input file for the file-based Horizons API (one TLIST line; values quoted as in the GET API). */
export function buildInput(place, body, times) {
  const [lon, lat, alt] = PLACES[place];
  const q = (v) => `'${v}'`;
  const settings = {
    COMMAND: q(BODIES[body]),
    OBJ_DATA: q(FIXED_PARAMS.OBJ_DATA),
    MAKE_EPHEM: q(FIXED_PARAMS.MAKE_EPHEM),
    EPHEM_TYPE: q(FIXED_PARAMS.EPHEM_TYPE),
    CENTER: q(FIXED_PARAMS.CENTER),
    COORD_TYPE: q(FIXED_PARAMS.COORD_TYPE),
    SITE_COORD: q(`${lon},${lat},${alt}`),
    TLIST: times.map((t) => q(calendar(t))).join(' '),
    QUANTITIES: q(FIXED_PARAMS.QUANTITIES),
    APPARENT: q(FIXED_PARAMS.APPARENT),
    ANG_FORMAT: q(FIXED_PARAMS.ANG_FORMAT),
    CSV_FORMAT: q(FIXED_PARAMS.CSV_FORMAT),
    TIME_TYPE: q(FIXED_PARAMS.TIME_TYPE),
    TLIST_TYPE: q(FIXED_PARAMS.TLIST_TYPE),
  };
  return ['!$$SOF', ...Object.entries(settings).map(([k, v]) => `${k}=${v}`)].join('\n') + '\n';
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/** [{ utc, altDeg }] from one response, in the order returned. */
export function parseResponse(text, name) {
  const lines = text.split('\n');
  const soe = lines.findIndex((l) => l.startsWith('$$SOE'));
  const eoe = lines.findIndex((l) => l.startsWith('$$EOE'));
  if (soe < 0 || eoe < 0) throw new Error(`No data block for ${name}`);
  const head = lines[soe - 2].split(',').map((s) => s.trim());
  const elev = head.findIndex((h) => h.startsWith('Elev'));
  if (elev < 0) throw new Error(`Column Elev missing for ${name}`);
  return lines.slice(soe + 1, eoe).map((line, i) => {
    const c = line.split(',').map((s) => s.trim());
    const cell = c[elev];
    const v = Number(cell);
    if (cell === undefined || !NUMBER.test(cell) || !Number.isFinite(v)) {
      throw new Error(`${name} line ${soe + 2 + i}: bad elevation "${cell}"`);
    }
    return { utc: parseDate(c[0]), altDeg: v };
  });
}

/** Elevation 0 by linear interpolation between two samples, as an ISO string with milliseconds. */
export function interpolateCrossing(a, b) {
  const ta = Date.parse(a.utc);
  const tb = Date.parse(b.utc);
  return new Date(Math.round(ta + ((0 - a.altDeg) / (b.altDeg - a.altDeg)) * (tb - ta))).toISOString();
}

const below = (s) => s.altDeg < 0;

/** The fixture rows of one place, body and date from its samples. */
export function analyseDay(samples, place, body, date, start) {
  const name = `${place}-${body}-${date}`;
  const end = start + 24 * 60 * MIN;
  const sorted = [...samples].sort((a, b) => Date.parse(a.utc) - Date.parse(b.utc));
  const at = (ms) => {
    const s = sorted.find((x) => Date.parse(x.utc) === ms);
    if (!s) throw new Error(`${name}: no sample at ${new Date(ms).toISOString()}`);
    return s;
  };
  const hourly = Array.from({ length: 25 }, (_, h) => at(start + h * 60 * MIN));
  let hourlyChanges = 0;
  for (let i = 1; i < hourly.length; i++) if (below(hourly[i - 1]) !== below(hourly[i])) hourlyChanges++;

  const rows = [];
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1];
    const b = sorted[i];
    if (Date.parse(b.utc) - Date.parse(a.utc) !== MIN || below(a) === below(b)) continue;
    const refUtc = interpolateCrossing(a, b);
    const t = Date.parse(refUtc);
    if (t < start || t >= end) continue;
    rows.push({ body, place, date, kind: below(a) ? 'rise' : 'set', before: a, after: b, refUtc });
  }
  if (rows.length !== hourlyChanges) {
    throw new Error(`${name}: ${rows.length} crossings in the minute windows but ${hourlyChanges} sign changes between hourly samples`);
  }
  if (rows.length === 0) {
    const midnight = hourly[0];
    const noon = hourly[12];
    if (below(midnight) !== below(noon)) throw new Error(`${name}: no crossing but midnight and noon differ in sign`);
    return [{ body, place, date, kind: 'none', midnight, noon }];
  }
  return rows;
}

const ENGINE_BODY = { sun: Body.Sun, moon: Body.Moon, jupiter: Body.Jupiter, saturn: Body.Saturn };

/** Window centres only: the minutes where astronomy-engine's airless centre altitude changes sign in the day. */
export function windowCentres(place, body, start) {
  const [lon, lat, altKm] = PLACES[place];
  const observer = new Observer(lat, lon, altKm * 1000);
  const alt = (ms) => {
    const when = new Date(ms);
    const eq = Equator(ENGINE_BODY[body], when, observer, true, true);
    return Horizon(when, observer, eq.ra, eq.dec).altitude;
  };
  const out = [];
  let prev = alt(start);
  for (let m = 1; m <= 24 * 60; m++) {
    const cur = alt(start + m * MIN);
    if ((prev < 0) !== (cur < 0)) out.push(start + m * MIN);
    prev = cur;
  }
  return out;
}

const rawName = (place, body, date) => `${place}-${body}-${date}`;

async function fetchAll() {
  fs.mkdirSync(RAW_DIR, { recursive: true });
  for (const place of Object.keys(PLACES)) {
    for (const body of Object.keys(BODIES)) {
      for (const date of DATES) {
        const start = dayStartMs(place, date);
        const form = new FormData();
        form.append('format', FIXED_PARAMS.format);
        form.append('input', new Blob([buildInput(place, body, requestTimes(start, windowCentres(place, body, start)))], { type: 'text/plain' }), 'input.txt');
        const res = await fetch(API, { method: 'POST', body: form });
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${rawName(place, body, date)}`);
        fs.writeFileSync(path.join(RAW_DIR, `${rawName(place, body, date)}.txt`), await res.text());
        console.log(`fetched ${rawName(place, body, date)}`);
        await new Promise((r) => setTimeout(r, DELAY_MS));
      }
    }
  }
}

export function parseAll(rawDir = RAW_DIR) {
  const rows = [];
  for (const place of Object.keys(PLACES)) {
    for (const body of Object.keys(BODIES)) {
      for (const date of DATES) {
        const name = rawName(place, body, date);
        const samples = parseResponse(fs.readFileSync(path.join(rawDir, `${name}.txt`), 'utf8'), name);
        rows.push(...analyseDay(samples, place, body, date, dayStartMs(place, date)));
      }
    }
  }
  return rows;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const parseOnly = process.argv.includes('--parse-only');
  const today = new Date().toISOString().slice(0, 10);
  let fetched = today;
  if (parseOnly && fs.existsSync(OUT_FILE)) fetched = JSON.parse(fs.readFileSync(OUT_FILE, 'utf8')).fetched ?? today;
  if (!parseOnly) await fetchAll();
  const rows = parseAll();
  fs.writeFileSync(OUT_FILE, fixtureText(fetched, rows));
  console.log(`${rows.length} rows -> ${path.relative(ROOT, OUT_FILE)}`);
}
