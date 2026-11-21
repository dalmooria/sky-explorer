// Builds src/map/land-mask.v1.json: a 180 x 90 land/sea grid (2 degree cells) from Natural Earth 110m land
// polygons, kept in data-src/ as ne_110m_land.geojson (not committed; see data-src/README.md).
// A cell is land when its centre point is inside a land polygon (even-odd rule, so holes are sea).
// Usage: node tools/build-world-map.mjs [--fetch]
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHECKED, NE_COMMIT } from './build-places.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'data-src');
const SRC_FILE = path.join(SRC_DIR, 'ne_110m_land.geojson');
const OUT_FILE = path.join(ROOT, 'src/map/land-mask.v1.json');

export const LAND_SHA256 = '9e0729ee253ca7d7a5c4ae9395fb1902264c5377c52e224d13dd85010e2835d9';
export const LAND_PATH = 'geojson/ne_110m_land.geojson';
const USER_AGENT = 'sky-explorer-data-fetch/1.0 (static web app data build)';
const REPO_URL = 'https://github.com/nvkelso/natural-earth-vector';
const DOWNLOAD_URL = `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${NE_COMMIT}/${LAND_PATH}`;

const CELL_DEG = 2;
const COLS = 180;
const ROWS = 90;

/** 점 (x, y)가 고리 안쪽인가 (짝홀 규칙의 교차 수 홀짝) */
function crossings(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** 다각형 하나(바깥 고리 + 구멍들)에서 짝홀 규칙. 경도는 ±360도 옮긴 점도 본다. */
function inPolygon(rings, x, y) {
  for (const shift of [0, -360, 360]) {
    let inside = false;
    for (const ring of rings) if (crossings(ring, x + shift, y)) inside = !inside;
    if (inside) return true;
  }
  return false;
}

function polygonsOf(geojson) {
  const out = [];
  for (const feat of geojson.features) {
    const g = feat.geometry;
    if (g.type === 'Polygon') out.push(g.coordinates);
    else if (g.type === 'MultiPolygon') out.push(...g.coordinates);
  }
  return out;
}

/** @returns {string[]} 90줄, 한 줄은 180비트(45자리 16진수). 가장 높은 비트가 경도 -180~-178. */
export function rasterizeLand(geojson) {
  const polygons = polygonsOf(geojson).map((rings) => {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const ring of rings) for (const [, y] of ring) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    return { rings, minY, maxY };
  });
  const rows = [];
  for (let r = 0; r < ROWS; r++) {
    const lat = 90 - CELL_DEG * r - CELL_DEG / 2;
    const near = polygons.filter((p) => lat >= p.minY && lat <= p.maxY);
    let bits = 0n;
    for (let c = 0; c < COLS; c++) {
      const lon = -180 + CELL_DEG * c + CELL_DEG / 2;
      bits <<= 1n;
      if (near.some((p) => inPolygon(p.rings, lon, lat))) bits |= 1n;
    }
    rows.push(bits.toString(16).padStart(COLS / 4, '0'));
  }
  return rows;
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
  const raw = fs.readFileSync(SRC_FILE);
  const digest = crypto.createHash('sha256').update(raw).digest('hex');
  if (digest !== LAND_SHA256) throw new Error(`ne_110m_land.geojson sha256 ${digest} != pinned ${LAND_SHA256}`);
  const rowsHex = rasterizeLand(JSON.parse(raw.toString('utf8')));
  const out = {
    source: `Natural Earth 110m Land (${LAND_PATH}) in ${REPO_URL} at commit ${NE_COMMIT}. A cell is land when its centre point is inside a land polygon.`,
    sourceUrl: `${REPO_URL}/blob/${NE_COMMIT}/${LAND_PATH}`,
    sourceCommit: NE_COMMIT,
    licence: 'Public domain (https://www.naturalearthdata.com/about/terms-of-use/)',
    checked: CHECKED,
    cellDeg: CELL_DEG,
    cols: COLS,
    rows: ROWS,
    rowsHex,
  };
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2) + '\n');
  console.log(`${ROWS} rows -> ${path.relative(ROOT, OUT_FILE)}`);
}
