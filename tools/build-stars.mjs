// Builds public/data/stars.v1.json from the HYG database v4.4 (hyg_v44.csv.gz kept in data-src/,
// not committed; see data-src/README.md). Keeps stars with magnitude <= 6.5 plus any star whose
// HIP number is used by a constellation line, and drops the Sun (HYG id 0).
// Usage: node tools/build-stars.mjs [--fetch]
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'data-src');
const SRC_FILE = path.join(SRC_DIR, 'hyg_v44.csv.gz');
const CONSTELLATIONS_FILE = path.join(ROOT, 'public/data/constellations.v1.json');
const OUT_FILE = path.join(ROOT, 'public/data/stars.v1.json');

export const HYG_COMMIT = '53e3df311869e813ace5f1ad2ec4ce909f13256c';
export const HYG_SHA256 = '00b349893b9a53106dd488d8371e8d2fa586043e500bb3cdb8bff3931682197d';
export const HYG_PATH = 'data/hyg/CURRENT/hyg_v44.csv.gz';
export const CHECKED = '2026-11-20';
export const MAG_LIMIT = 6.5;
const USER_AGENT = 'sky-explorer-data-fetch/1.0 (static web app data build)';

const REPO_URL = 'https://codeberg.org/astronexus/hyg';
// The .gz file is stored with Git LFS; /media/ serves the real bytes (/raw/ would serve the pointer).
const DOWNLOAD_URL = `${REPO_URL}/media/commit/${HYG_COMMIT}/${HYG_PATH}`;

export const FIELDS = ['id', 'hip', 'raHours', 'decDeg', 'mag', 'ci', 'pmRaMasYr', 'pmDecMasYr'];

/** Minimal RFC 4180 CSV parser (quoted fields, doubled quotes, CRLF). Returns an array of string arrays. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function round(value, digits) {
  const r = Number(value.toFixed(digits));
  return r === 0 ? 0 : r; // no negative zero
}

function num(cell, what, id) {
  const v = Number(cell);
  if (cell.trim() === '' || !Number.isFinite(v)) throw new Error(`Bad ${what} "${cell}" for HYG id ${id}`);
  return v;
}

/**
 * @param {string} csvText HYG CSV text
 * @param {{lineHips: Set<number>}} opts HIP numbers used by constellation lines (always kept)
 */
export function buildStars(csvText, { lineHips }) {
  const [header, ...body] = parseCsv(csvText);
  const col = Object.fromEntries(header.map((h, i) => [h, i]));
  for (const name of ['id', 'hip', 'proper', 'ra', 'dec', 'pmra', 'pmdec', 'mag', 'ci']) {
    if (!(name in col)) throw new Error(`Missing column ${name}`);
  }
  const stars = [];
  const names = {};
  const seen = new Set();
  for (const r of body) {
    if (r.length === 1 && r[0] === '') continue;
    const idCell = r[col.id];
    const id = num(idCell, 'id', idCell);
    if (id === 0) continue; // the Sun
    const hip = r[col.hip] === '' ? null : num(r[col.hip], 'hip', id);
    const mag = num(r[col.mag], 'mag', id);
    if (!(mag <= MAG_LIMIT) && !(hip !== null && lineHips.has(hip))) continue;
    if (seen.has(id)) throw new Error(`Duplicate HYG id ${id}`);
    seen.add(id);
    stars.push([
      id,
      hip,
      round(num(r[col.ra], 'ra', id), 4),
      round(num(r[col.dec], 'dec', id), 4),
      round(mag, 2),
      r[col.ci] === '' ? null : round(num(r[col.ci], 'ci', id), 3),
      r[col.pmra] === '' ? 0 : round(num(r[col.pmra], 'pmra', id), 2),
      r[col.pmdec] === '' ? 0 : round(num(r[col.pmdec], 'pmdec', id), 2),
    ]);
    if (r[col.proper] !== '') names[String(id)] = r[col.proper];
  }
  return {
    version: 1,
    source:
      `HYG v4.4 (Hipparcos-Yale-Gliese database): ${HYG_PATH} at commit ${HYG_COMMIT} ` +
      `(${REPO_URL}/src/commit/${HYG_COMMIT}/${HYG_PATH}).`,
    license: 'CC BY-SA 4.0',
    checked: CHECKED,
    epoch: 'J2000',
    magLimit: MAG_LIMIT,
    fields: FIELDS,
    stars,
    names,
  };
}

async function fetchSource() {
  fs.mkdirSync(SRC_DIR, { recursive: true });
  const res = await fetch(DOWNLOAD_URL, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`${res.status} ${DOWNLOAD_URL}`);
  fs.writeFileSync(SRC_FILE, Buffer.from(await res.arrayBuffer()));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--fetch')) await fetchSource();
  const gz = fs.readFileSync(SRC_FILE);
  const digest = crypto.createHash('sha256').update(gz).digest('hex');
  if (digest !== HYG_SHA256) throw new Error(`hyg_v44.csv.gz sha256 ${digest} != pinned ${HYG_SHA256}`);
  const constellations = JSON.parse(fs.readFileSync(CONSTELLATIONS_FILE, 'utf8'));
  const lineHips = new Set(constellations.constellations.flatMap((c) => c.lines.flat()));
  const out = buildStars(zlib.gunzipSync(gz).toString('utf8'), { lineHips });
  const have = new Set(out.stars.map((s) => s[1]).filter((h) => h !== null));
  const missing = [...lineHips].filter((h) => !have.has(h));
  if (missing.length) throw new Error(`Constellation HIP numbers not found in HYG: ${missing.join(',')}`);
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(out) + '\n');
  console.log(`${out.stars.length} stars -> ${path.relative(ROOT, OUT_FILE)}`);
}
