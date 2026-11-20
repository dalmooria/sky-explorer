// Measures what the built app loads on first open: dist/index.html, every script,
// stylesheet and modulepreload it references, and the files the app fetches from dist/data
// (stars, constellations, Milky Way image; *.md licence notes are not fetched).
// Sizes are raw bytes and gzip bytes (node:zlib, level 9) per file. Budget: 3 MB gzip.
// Usage: npm run build && npm run measure:size
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const BUDGET = 3 * 1024 * 1024;

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('dist/index.html not found. Run `npm run build` first.');
  process.exit(1);
}
const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
const files = new Set(['index.html']);
for (const tag of html.match(/<(?:script|link)\b[^>]*>/g) ?? []) {
  const isLink = tag.startsWith('<link');
  if (isLink && !/rel="(?:stylesheet|modulepreload)"/.test(tag)) continue;
  const ref = tag.match(/\b(?:src|href)="([^"]+)"/)?.[1];
  if (!ref || /^(?:[a-z]+:|\/\/)/i.test(ref)) continue;
  files.add(path.normalize(ref.replace(/^\.\//, '')));
}
const dataDir = path.join(DIST, 'data');
for (const f of fs.readdirSync(dataDir).sort()) {
  if (!f.endsWith('.md')) files.add(path.join('data', f));
}

let raw = 0;
let gz = 0;
const rows = [];
for (const f of files) {
  const buf = fs.readFileSync(path.join(DIST, f));
  const g = zlib.gzipSync(buf, { level: 9 }).length;
  raw += buf.length;
  gz += g;
  rows.push([f.split(path.sep).join('/'), buf.length, g]);
}
const pad = (s, n) => String(s).padStart(n);
for (const [f, r, g] of rows) console.log(`${f.padEnd(34)} raw ${pad(r, 9)}  gzip ${pad(g, 9)}`);
console.log(`${'total'.padEnd(34)} raw ${pad(raw, 9)}  gzip ${pad(gz, 9)}`);
console.log(`budget ${BUDGET} bytes (3 MiB): ${gz <= BUDGET ? 'within' : 'OVER'}, ${((gz / BUDGET) * 100).toFixed(1)}%`);
process.exit(gz <= BUDGET ? 0 : 1);
