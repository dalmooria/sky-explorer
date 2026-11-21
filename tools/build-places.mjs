// Builds src/data/places.generated.json from Natural Earth "populated places" (10m), kept in data-src/
// as ne_10m_populated_places.geojson (not committed; see data-src/README.md). Coordinates come from the
// source (LATITUDE/LONGITUDE, rounded to 2 decimals); IANA time zones and climate bands are the table below,
// written in this repository (the source's TIMEZONE field is not used).
// Usage: node tools/build-places.mjs [--fetch]
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'data-src');
const SRC_FILE = path.join(SRC_DIR, 'ne_10m_populated_places.geojson');
const OUT_FILE = path.join(ROOT, 'src/data/places.generated.json');

export const NE_COMMIT = 'ca96624a56bd078437bca8184e78163e5039ad19';
export const NE_SHA256 = '9b8e3de09048ef00dfc70357dbb9fa324493f214b5e0ae4daf1aa79a8d10116b';
export const NE_PATH = 'geojson/ne_10m_populated_places.geojson';
export const CHECKED = '2026-11-21';
const USER_AGENT = 'sky-explorer-data-fetch/1.0 (static web app data build)';
const REPO_URL = 'https://github.com/nvkelso/natural-earth-vector';
const DOWNLOAD_URL = `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${NE_COMMIT}/${NE_PATH}`;

/** 1단계의 다섯 곳만 높이를 알고 있다. 나머지는 0. */
export const ELEVATIONS = { seoul: 50, quito: 2850, sydney: 50, tromso: 50, newyork: 10 };
/** 1단계 다섯 곳은 좌표도 기존 값을 그대로 쓴다. */
export const KEEP_COORDS = {
  seoul: [37.57, 126.98],
  quito: [-0.18, -78.47],
  sydney: [-33.87, 151.21],
  tromso: [69.65, 18.96],
  newyork: [40.71, -74.01],
};

// id, 한국어 이름, Natural Earth NAME, IANA 시간대, 기후대
const ROWS = [
  ['seoul', '서울', 'Seoul', 'Asia/Seoul', 'temperate'],
  ['tokyo', '도쿄', 'Tokyo', 'Asia/Tokyo', 'temperate'],
  ['beijing', '베이징', 'Beijing', 'Asia/Shanghai', 'temperate'],
  ['bangkok', '방콕', 'Bangkok', 'Asia/Bangkok', 'tropical'],
  ['singapore', '싱가포르', 'Singapore', 'Asia/Singapore', 'tropical'],
  ['newdelhi', '뉴델리', 'New Delhi', 'Asia/Kolkata', 'arid'],
  ['dubai', '두바이', 'Dubai', 'Asia/Dubai', 'arid'],
  ['istanbul', '이스탄불', 'Istanbul', 'Europe/Istanbul', 'temperate'],
  ['moscow', '모스크바', 'Moscow', 'Europe/Moscow', 'temperate'],
  ['cairo', '카이로', 'Cairo', 'Africa/Cairo', 'arid'],
  ['nairobi', '나이로비', 'Nairobi', 'Africa/Nairobi', 'tropical'],
  ['lagos', '라고스', 'Lagos', 'Africa/Lagos', 'tropical'],
  ['capetown', '케이프타운', 'Cape Town', 'Africa/Johannesburg', 'temperate'],
  ['london', '런던', 'London', 'Europe/London', 'temperate'],
  ['paris', '파리', 'Paris', 'Europe/Paris', 'temperate'],
  ['rome', '로마', 'Rome', 'Europe/Rome', 'temperate'],
  ['reykjavik', '레이캬비크', 'Reykjavík', 'Atlantic/Reykjavik', 'polar'],
  ['tromso', '트롬쇠', 'Tromsø', 'Europe/Oslo', 'polar'],
  ['newyork', '뉴욕', 'New York', 'America/New_York', 'temperate'],
  ['losangeles', '로스앤젤레스', 'Los Angeles', 'America/Los_Angeles', 'arid'],
  ['vancouver', '밴쿠버', 'Vancouver', 'America/Vancouver', 'temperate'],
  ['mexicocity', '멕시코시티', 'Mexico City', 'America/Mexico_City', 'temperate'],
  ['anchorage', '앵커리지', 'Anchorage', 'America/Anchorage', 'polar'],
  ['honolulu', '호놀룰루', 'Honolulu', 'Pacific/Honolulu', 'tropical'],
  ['quito', '키토', 'Quito', 'America/Guayaquil', 'tropical'],
  ['rio', '리우데자네이루', 'Rio de Janeiro', 'America/Sao_Paulo', 'tropical'],
  ['buenosaires', '부에노스아이레스', 'Buenos Aires', 'America/Argentina/Buenos_Aires', 'temperate'],
  ['ushuaia', '우수아이아', 'Ushuaia', 'America/Argentina/Ushuaia', 'polar'],
  ['sydney', '시드니', 'Sydney', 'Australia/Sydney', 'temperate'],
  ['auckland', '오클랜드', 'Auckland', 'Pacific/Auckland', 'temperate'],
].map(([id, nameKo, ne, timeZone, climate]) => ({ id, nameKo, ne, timeZone, climate }));

/** 같은 이름이 여럿이면 POP_MAX가 큰 쪽. 없으면 던진다. */
export function findByName(features, name) {
  let best = null;
  for (const feat of features) {
    if (feat.properties.NAME !== name) continue;
    if (best === null || feat.properties.POP_MAX > best.properties.POP_MAX) best = feat;
  }
  if (best === null) throw new Error(`Place "${name}" not found in Natural Earth data`);
  return best;
}

export function round2(value) {
  const r = Math.round(value * 100) / 100;
  return r === 0 ? 0 : r; // no negative zero
}

/**
 * @param {{features: object[]}} geojson
 * @param {{id: string, nameKo: string, ne: string, timeZone?: string, climate: string}[]} rows
 * @param {Record<string, number>} elevations 모르면 0
 * @param {Record<string, [number, number]>} keepCoords 원본 대신 쓸 [lat, lon]
 */
export function buildPlaces(geojson, rows, elevations, keepCoords = {}) {
  return rows.map((row) => {
    if (typeof row.timeZone !== 'string' || row.timeZone.trim() === '') {
      throw new Error(`Missing time zone for ${row.id}`);
    }
    const feat = findByName(geojson.features, row.ne);
    const keep = keepCoords[row.id];
    const { LATITUDE, LONGITUDE } = feat.properties;
    return {
      id: row.id,
      nameKo: row.nameKo,
      latDeg: keep ? keep[0] : round2(LATITUDE),
      lonDeg: keep ? keep[1] : round2(LONGITUDE),
      elevationM: elevations[row.id] ?? 0,
      timeZone: row.timeZone,
      climate: row.climate,
    };
  });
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
  if (digest !== NE_SHA256) throw new Error(`ne_10m_populated_places.geojson sha256 ${digest} != pinned ${NE_SHA256}`);
  const geojson = JSON.parse(raw.toString('utf8'));
  const places = buildPlaces(geojson, ROWS, ELEVATIONS, KEEP_COORDS);
  const out = {
    source: `Natural Earth 10m Populated Places (${NE_PATH}) in ${REPO_URL} at commit ${NE_COMMIT}. Coordinates are LATITUDE/LONGITUDE rounded to 2 decimals; the five places from phase 1 keep their earlier coordinates and elevations; other elevations are 0.`,
    sourceUrl: `${REPO_URL}/blob/${NE_COMMIT}/${NE_PATH}`,
    sourceCommit: NE_COMMIT,
    licence: 'Public domain (https://www.naturalearthdata.com/about/terms-of-use/)',
    checked: CHECKED,
    timeZoneSource: 'IANA 시간대 이름은 이 저장소에서 직접 적었다 (원본의 TIMEZONE 필드는 쓰지 않았다).',
    places,
  };
  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 2) + '\n');
  console.log(`${places.length} places -> ${path.relative(ROOT, OUT_FILE)}`);
}
