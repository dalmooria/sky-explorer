// Builds public/data/constellations.v1.json from two pinned sources kept in data-src/
// (not committed; see data-src/README.md):
//   - Stellarium western sky culture index.json (constellation lines, HIP numbers)
//   - Korean Wikipedia constellation list wikitext (Korean names, mapped by IAU abbreviation)
// Usage: node tools/build-constellations.mjs [--fetch]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'data-src');
const OUT_FILE = path.join(ROOT, 'public/data/constellations.v1.json');

export const STELLARIUM_SHA = '2d80ce70984c14bba7da2d31a0f9b27e292861c9';
export const WIKI_TITLE = '국제천문연맹 지정 별자리';
export const WIKI_REVID = 40397389;
export const CHECKED = '2026-11-20';
const USER_AGENT = 'sky-explorer-data-fetch/1.0 (static web app data build)';

const STELLARIUM_BASE = `https://raw.githubusercontent.com/Stellarium/stellarium-skycultures/${STELLARIUM_SHA}/western`;
const WIKI_PAGE_URL = `https://ko.wikipedia.org/wiki/${encodeURIComponent(WIKI_TITLE.replaceAll(' ', '_'))}`;
const WIKI_REV_URL = `https://ko.wikipedia.org/w/index.php?title=${encodeURIComponent(WIKI_TITLE.replaceAll(' ', '_'))}&oldid=${WIKI_REVID}`;

const FILES = {
  index: path.join(SRC_DIR, 'stellarium-western-index.json'),
  description: path.join(SRC_DIR, 'stellarium-western-description.md'),
  wiki: path.join(SRC_DIR, 'ko-constellations.json'),
};

/** Convert one source polyline to HIP numbers. Only the "thin" width marker is dropped. */
export function convertLine(line) {
  const out = [];
  for (const e of line) {
    if (e === 'thin') continue;
    if (typeof e !== 'number' || !Number.isInteger(e) || e <= 0) {
      throw new Error(`Unexpected polyline element: ${JSON.stringify(e)}`);
    }
    out.push(e);
  }
  if (out.length < 2) throw new Error(`Polyline has fewer than 2 points: ${JSON.stringify(line)}`);
  return out;
}

function cleanName(cell) {
  let s = cell.replace(/<ref[^>]*\/>/g, '').replace(/<ref[^>]*>[\s\S]*?<\/ref>/g, '');
  s = s.replace(/\{\{efn\|[^{}]*\}\}/g, ''); // footnote template (Serpens)
  s = s.split(/<br\s*\/?>/i)[0];
  s = s.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1');
  return s.trim();
}

/** Map IAU abbreviation -> Korean name from the wikitext table (name cell, then IAU cell, per row). */
export function parseKoNames(wikitext) {
  const names = new Map();
  for (const row of wikitext.split(/\n\|-[^\n]*\n/)) {
    const m = row.match(/^\|\s*([^\n]*?)\s*\|\|\s*([A-Za-z]{2,3})\s*\|\|/);
    if (!m) continue;
    const name = cleanName(m[1]);
    if (!name) throw new Error(`Empty Korean name for ${m[2]}`);
    if (names.has(m[2])) throw new Error(`Duplicate abbreviation ${m[2]}`);
    names.set(m[2], name);
  }
  return names;
}

// Stellarium's western index writes Triangulum Australe as "Tra"; the official IAU code is "TrA".
// Fixed alias, guarded by the Latin name so it cannot silently apply to a different constellation.
const IAU_ALIASES = { Tra: { iau: 'TrA', latin: 'Triangulum Australe' } };

export function officialIau(c) {
  const alias = IAU_ALIASES[c.iau];
  if (!alias) return c.iau;
  if (c.common_name?.native !== alias.latin) {
    throw new Error(`Alias ${c.iau} expected ${alias.latin}, got ${JSON.stringify(c.common_name)}`);
  }
  return alias.iau;
}

export function buildOutput(stellariumIndex, wikitext, meta = {}) {
  const koNames = parseKoNames(wikitext);
  const constellations = stellariumIndex.constellations.map((c) => {
    const iau = officialIau(c);
    const nameKo = koNames.get(iau);
    if (!nameKo) throw new Error(`No Korean name for ${iau}`);
    return { iau, nameKo, lines: c.lines.map(convertLine) };
  });
  const iaus = new Set(constellations.map((c) => c.iau));
  if (constellations.length !== 88 || iaus.size !== 88) {
    throw new Error(`Expected 88 distinct constellations, got ${constellations.length}/${iaus.size}`);
  }
  for (const abbr of koNames.keys()) {
    if (!iaus.has(abbr)) throw new Error(`Wikipedia abbreviation ${abbr} not in Stellarium data`);
  }
  return {
    version: 1,
    source:
      `Lines: Stellarium stellarium-skycultures, western/index.json at commit ${STELLARIUM_SHA} ` +
      `(https://github.com/Stellarium/stellarium-skycultures/tree/${STELLARIUM_SHA}/western). ` +
      `Korean names: Korean Wikipedia "${WIKI_TITLE}" (${WIKI_PAGE_URL}), revision ${WIKI_REVID} (${WIKI_REV_URL}).`,
    license:
      'Lines: CC BY-SA (Stellarium western sky culture, "Text and data: CC BY-SA"; version not stated by the source). ' +
      'Korean names: CC BY-SA 4.0 (Korean Wikipedia). This file is shared under the same terms; ' +
      'lines were reduced to HIP number arrays (the "thin" width marker removed).',
    checked: meta.checked ?? CHECKED,
    constellations,
  };
}

async function download(url, dest) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
}

async function fetchSources() {
  fs.mkdirSync(SRC_DIR, { recursive: true });
  await download(`${STELLARIUM_BASE}/index.json`, FILES.index);
  await download(`${STELLARIUM_BASE}/description.md`, FILES.description);
  const params = new URLSearchParams({
    action: 'parse',
    oldid: String(WIKI_REVID),
    prop: 'wikitext|revid',
    format: 'json',
    formatversion: '2',
  });
  await download(`https://ko.wikipedia.org/w/api.php?${params}`, FILES.wiki);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--fetch')) await fetchSources();
  const index = JSON.parse(fs.readFileSync(FILES.index, 'utf8'));
  const wiki = JSON.parse(fs.readFileSync(FILES.wiki, 'utf8')).parse;
  if (wiki.revid !== WIKI_REVID) throw new Error(`Wikipedia revision ${wiki.revid} != pinned ${WIKI_REVID}`);
  const out = buildOutput(index, wiki.wikitext);
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(out) + '\n');
  console.log(`${out.constellations.length} constellations -> ${path.relative(ROOT, OUT_FILE)}`);
}
