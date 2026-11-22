// Measures what the built app loads on first open: dist/index.html, every script,
// stylesheet and modulepreload it references, and the files listed in DATA_MANIFEST
// (stars, constellations, Milky Way image, constellation art data, the pixel font; nothing else under dist/data counts).
// Sizes are raw bytes and gzip bytes (node:zlib, level 9) per file. Budget: 3 MB gzip.
// Usage: npm run build && npm run measure:size
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BUDGET = 3 * 1024 * 1024;

/**
 * The files under dist/ that the app fetches on first open besides what index.html references.
 * Nothing else under dist/data counts (licence notes, sub-folders such as data/art/).
 * `required: false` means: counted when present, not an error when missing.
 * The font is fetched by the @font-face rule in index.html, which the HTML scan below does not see, so it is listed here.
 */
export const DATA_MANIFEST = [
  { file: 'data/stars.v1.json', required: true },
  { file: 'data/constellations.v1.json', required: true },
  { file: 'data/milky-way.jpg', required: true },
  { file: 'data/constellation-art.v1.json', required: true },
  { file: 'fonts/Galmuri11.woff2', required: true },
];

const gzipLen = (buf) => zlib.gzipSync(buf, { level: 9 }).length;

/** Files referenced by index.html (scripts, stylesheets, modulepreloads) plus the manifest. */
export function initialFiles(dist, manifest = DATA_MANIFEST) {
  const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  const files = new Set(['index.html']);
  for (const tag of html.match(/<(?:script|link)\b[^>]*>/g) ?? []) {
    const isLink = tag.startsWith('<link');
    if (isLink && !/rel="(?:stylesheet|modulepreload)"/.test(tag)) continue;
    const ref = tag.match(/\b(?:src|href)="([^"]+)"/)?.[1];
    if (!ref || /^(?:[a-z]+:|\/\/)/i.test(ref)) continue;
    files.add(path.normalize(ref.replace(/^\.\//, '')));
  }
  for (const { file, required } of manifest) {
    const p = path.normalize(file);
    if (fs.existsSync(path.join(dist, p)) && fs.statSync(path.join(dist, p)).isFile()) files.add(p);
    else if (required) throw new Error(`${file} is listed as required but is not in dist`);
  }
  return [...files];
}

/** Sizes of dist/data/art/*.webp: fetched only when illustrations are switched on. */
export function artTotal(dist) {
  const dir = path.join(dist, 'data/art');
  let count = 0;
  let raw = 0;
  let gz = 0;
  if (fs.existsSync(dir)) {
    for (const f of fs.readdirSync(dir).sort()) {
      if (!f.endsWith('.webp')) continue;
      const p = path.join(dir, f);
      if (!fs.statSync(p).isFile()) continue;
      const buf = fs.readFileSync(p);
      count += 1;
      raw += buf.length;
      gz += gzipLen(buf);
    }
  }
  return { count, raw, gz };
}

export function measureInitialLoad(dist, manifest = DATA_MANIFEST) {
  const rows = [];
  let raw = 0;
  let gz = 0;
  for (const f of initialFiles(dist, manifest)) {
    const buf = fs.readFileSync(path.join(dist, f));
    const g = gzipLen(buf);
    raw += buf.length;
    gz += g;
    rows.push([f.split(path.sep).join('/'), buf.length, g]);
  }
  return { rows, raw, gz, art: artTotal(dist) };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const DIST = path.join(ROOT, 'dist');
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    console.error('dist/index.html not found. Run `npm run build` first.');
    process.exit(1);
  }
  let result;
  try {
    result = measureInitialLoad(DIST);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  const { rows, raw, gz, art } = result;
  const pad = (s, n) => String(s).padStart(n);
  for (const [f, r, g] of rows) console.log(`${f.padEnd(34)} raw ${pad(r, 9)}  gzip ${pad(g, 9)}`);
  console.log(`${'total'.padEnd(34)} raw ${pad(raw, 9)}  gzip ${pad(gz, 9)}`);
  console.log(`${`illustrations (${art.count} files)`.padEnd(34)} raw ${pad(art.raw, 9)}  gzip ${pad(art.gz, 9)}  (loaded only when illustrations are switched on; not in the total)`);
  console.log(`budget ${BUDGET} bytes (3 MiB): ${gz <= BUDGET ? 'within' : 'OVER'}, ${((gz / BUDGET) * 100).toFixed(1)}%`);
  process.exit(gz <= BUDGET ? 0 : 1);
}
