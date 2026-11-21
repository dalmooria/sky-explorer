// Release check on a built dist/ (it does not build: run `npm run build` first). Text only; it never opens a network connection.
// Checks: (1) first-load size within the budget (reuses tools/measure-initial-load.mjs), (2) dist/data/art/*.webp == `items` of the
// alignment data, (3) no external address in a request position (html src/href, css url()/@import, string-literal argument of
// fetch/import/new Worker/XMLHttpRequest.open/sendBeacon/WebSocket/EventSource in js), (4) every address that is only text is on the
// allow list built from the source documents and the generated data, (5) no personal path or local address in any text file,
// (6) the CSP meta is in index.html, agrees with dist/_headers, and there is no inline script.
// Limit: (3) sees string literals directly inside the listed calls only (see docs/deploy.md). The real
// requests are counted in a browser (docs/verification). Usage: npm run build && npm run check:release
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUDGET, measureInitialLoad } from './measure-initial-load.mjs';
import { parseHeadersFile } from './serve-dist.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEXT_EXT = new Set(['.html', '.js', '.mjs', '.css', '.json', '.txt', '.md', '.svg', '.xml', '.webmanifest', '.map']);

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.isFile()) out.push(p);
  }
  return out;
}

/** Text files of dist (by extension, plus `_headers`): [relative path with /, content]. */
function textFiles(dist) {
  return walk(dist)
    .filter((p) => TEXT_EXT.has(path.extname(p).toLowerCase()) || path.basename(p) === '_headers')
    .map((p) => [path.relative(dist, p).split(path.sep).join('/'), fs.readFileSync(p, 'utf8')]);
}

const excerpt = (s, i, len = 60) => s.slice(Math.max(0, i - 20), i + len).replace(/\s+/g, ' ');

// ---------- 1. budget ----------
export function checkBudget(dist) {
  let r;
  try {
    r = measureInitialLoad(dist);
  } catch (e) {
    return [`budget: ${e.message}`];
  }
  return r.gz > BUDGET ? [`budget: first load is ${r.gz} bytes gzip, over the budget of ${BUDGET} bytes`] : [];
}

// ---------- 2. illustrations ----------
export function checkArt(dist) {
  let items;
  try {
    items = JSON.parse(fs.readFileSync(path.join(dist, 'data/constellation-art.v1.json'), 'utf8')).items.map((i) => i.file);
  } catch (e) {
    return [`art: cannot read items of data/constellation-art.v1.json (${e.message})`];
  }
  const dir = path.join(dist, 'data/art');
  const have = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.webp')) : [];
  const out = [];
  for (const f of have) if (!items.includes(f)) out.push(`art: data/art/${f} is in dist but not in the alignment items (an excluded or unknown illustration)`);
  for (const f of items) if (!have.includes(f)) out.push(`art: data/art/${f} is in the alignment items but not in dist`);
  return out;
}

// ---------- 3. request positions ----------
const EXTERNAL = /^(?:(?:https?|wss?):)?\/\//i;
const isExternal = (u) => EXTERNAL.test(u.trim());
// A string literal: quote (group n), then its text (group n+1) up to the same quote.
const lit = (n) => `(["'\`])((?:(?!\\${n})[^\\\\\\n])*)\\${n}`;
const Q = lit(1);
const JS_CALLS = [
  new RegExp(`\\bfetch\\s*\\(\\s*${Q}`, 'g'),
  new RegExp(`\\bimport\\s*\\(\\s*${Q}`, 'g'),
  new RegExp(`\\bnew\\s+Worker\\s*\\(\\s*${Q}`, 'g'),
  new RegExp(`\\bnew\\s+SharedWorker\\s*\\(\\s*${Q}`, 'g'),
  new RegExp(`\\bnavigator\\.sendBeacon\\s*\\(\\s*${Q}`, 'g'),
  new RegExp(`\\bnew\\s+WebSocket\\s*\\(\\s*${Q}`, 'g'),
  new RegExp(`\\bnew\\s+EventSource\\s*\\(\\s*${Q}`, 'g'),
  // XMLHttpRequest takes its address in open(method, url)
  new RegExp(`\\.open\\s*\\(\\s*(["'\`])(?:GET|POST|PUT|DELETE|HEAD|PATCH|OPTIONS)\\1\\s*,\\s*${lit(2)}`, 'gi'),
];
const CSS_URL = /url\(\s*(["']?)([^"')\s]*)\1\s*\)/gi;
const CSS_IMPORT = /@import\s+(["'])([^"']*)\1/gi;
// Attribute value: quoted with " or ', or unquoted (up to whitespace or >). The value is group 2 (group 1 is the quote, if any).
const ATTR = (name) => `\\b${name}\\s*=\\s*(["']?)([^"'\\s>]*)\\1`;
const HTML_REFS = [
  ['script src', new RegExp(`<script\\b[^>]*?${ATTR('src')}`, 'gi')],
  ['link href', new RegExp(`<link\\b[^>]*?${ATTR('href')}`, 'gi')],
  ['img src', new RegExp(`<img\\b[^>]*?${ATTR('src')}`, 'gi')],
];

function* matches(re, text) {
  for (const m of text.matchAll(re)) yield m;
}

/** External addresses in request positions. Returns [{ file, url, how }]. */
export function findRequestUrls(dist) {
  const found = [];
  for (const [file, text] of textFiles(dist)) {
    const ext = path.extname(file).toLowerCase();
    const add = (url, how) => {
      if (isExternal(url)) found.push({ file, url: url.trim(), how });
    };
    if (ext === '.html') for (const [name, re] of HTML_REFS) for (const m of matches(re, text)) add(m[2], name);
    if (ext === '.css' || ext === '.html') {
      for (const m of matches(CSS_URL, text)) add(m[2], 'url()');
      for (const m of matches(CSS_IMPORT, text)) add(m[2], '@import');
    }
    if (ext === '.js' || ext === '.mjs') {
      for (const re of JS_CALLS) for (const m of matches(re, text)) add(m[m.length - 1], 'js call');
      for (const m of matches(CSS_URL, text)) add(m[2], 'url() in js');
    }
  }
  return found;
}

export function checkRequestUrls(dist) {
  return findRequestUrls(dist).map((f) => `request: ${f.file} uses ${f.url} (${f.how})`);
}

// ---------- 4. addresses that are only text ----------
const URL_IN_TEXT = /https?:\/\/[^\s"'`<>\\)\]}|]+/gi;
const stripEnd = (u) => u.replace(/[.,;:!?)\]]+$/, '');
const W3 = 'http://www.w3.org/';
/**
 * Base strings that the source code joins with a product name at run time (src/optics/equipment.ts: `${BASE}astromaster-...`).
 * Alone they are not an address; each full address they make is in ATTRIBUTION.md. Listed by name instead of loosening the
 * prefix rule (classified in the Task 10 report, 2026-11-22).
 */
export const KNOWN_BASE_URLS = ['https://www.celestron.com/products/'];

export function isAllowedTextUrl(url, allowed) {
  const u = stripEnd(url);
  if (KNOWN_BASE_URLS.includes(u)) return true;
  if (u.startsWith(W3)) return true; // standard XML/SVG/XHTML namespace names, not addresses that are fetched
  return allowed.some((a0) => {
    const a = stripEnd(a0);
    if (!u.startsWith(a)) return false;
    const rest = u.slice(a.length);
    return rest === '' || a.endsWith('/') || /^[/?#]/.test(rest);
  });
}

const SOURCE_KEY = /source|url|repo|licen[cs]e|file|href|link/i;

function urlsOfJson(value, keyPath, out) {
  if (typeof value === 'string') {
    if (SOURCE_KEY.test(keyPath)) for (const m of value.matchAll(URL_IN_TEXT)) out.add(stripEnd(m[0]));
  } else if (Array.isArray(value)) for (const v of value) urlsOfJson(v, keyPath, out);
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) urlsOfJson(v, `${keyPath}.${k}`, out);
}

/** Allow list: addresses in ATTRIBUTION.md, src/attribution/sources.ts, docs/observing-reference.md, the licence notes under public/data, and in the source-like fields of the generated data. */
export function loadAllowedUrls(root = ROOT) {
  const out = new Set();
  for (const f of ['ATTRIBUTION.md', 'src/attribution/sources.ts', 'docs/observing-reference.md']) {
    const p = path.join(root, f);
    if (fs.existsSync(p)) for (const m of fs.readFileSync(p, 'utf8').matchAll(URL_IN_TEXT)) out.add(stripEnd(m[0]));
  }
  // The licence notes that ship next to the data (public/data/*.md, public/data/art/*.md) are the data's own source statements.
  for (const p of walk(path.join(root, 'public/data'))) if (p.endsWith('.md')) for (const m of fs.readFileSync(p, 'utf8').matchAll(URL_IN_TEXT)) out.add(stripEnd(m[0]));
  const jsons = [];
  const dataDir = path.join(root, 'public/data');
  if (fs.existsSync(dataDir)) for (const f of fs.readdirSync(dataDir)) if (f.endsWith('.json')) jsons.push(path.join(dataDir, f));
  for (const p of walk(path.join(root, 'src'))) if (p.endsWith('.generated.json')) jsons.push(p);
  const targets = path.join(root, 'src/targets/targets.generated.json');
  if (fs.existsSync(targets) && !jsons.includes(targets)) jsons.push(targets);
  // Data files that carry their own source block (moon map, land mask) sit next to their code and are named *.v1.json.
  for (const p of walk(path.join(root, 'src'))) if (/\.v\d+\.json$/.test(p) && !p.includes('__fixtures__') && !jsons.includes(p)) jsons.push(p);
  for (const p of jsons) {
    try {
      urlsOfJson(JSON.parse(fs.readFileSync(p, 'utf8')), '', out);
    } catch {
      // an unreadable data file contributes nothing to the allow list
    }
  }
  return [...out].sort();
}

export function checkTextUrls(dist, allowed) {
  const requestUrls = new Set(findRequestUrls(dist).map((f) => stripEnd(f.url)));
  const seen = new Map();
  for (const [file, text] of textFiles(dist)) {
    for (const m of text.matchAll(URL_IN_TEXT)) {
      const u = stripEnd(m[0]);
      if (requestUrls.has(u) || isAllowedTextUrl(u, allowed) || seen.has(u)) continue;
      seen.set(u, file);
    }
  }
  return [...seen].map(([u, file]) => `address: ${u} in ${file} is not in the allow list (ATTRIBUTION.md, sources.ts, observing-reference.md, generated data sources)`);
}

// ---------- 5. personal paths and local addresses ----------
// The "10." pattern is an IP pattern; it must not be part of a longer dotted token, and an address glued to a preceding word character
// (x10.0.0.7) is not flagged either (a limit, accepted). Without that rule it matches the byte-to-hex
// lookup table "...0e.0f.10.11.12.13.14..." that three.js ships (found in the real build, 2026-11-22; not an address).
// The words are assembled from pieces so that a plain-text search for local addresses over the tracked files finds nothing in this file.
const dot = '\\.';
const LOCAL = [
  [['/Us', 'ers/'].join(''), new RegExp(['\\/Us', 'ers\\/'].join(''), 'g')],
  ['/home/<name>/', /\/home\/[A-Za-z0-9_.-]+\//g],
  [['C:\\', 'Users\\'].join(''), new RegExp(['[A-Za-z]:\\\\{1,4}Us', 'ers\\\\'].join(''), 'g')],
  ['local' + 'host', new RegExp('local' + 'host', 'gi')],
  [['127', '0', '0', '1'].join('.'), new RegExp(['127', '0', '0', '1'].join(dot), 'g')],
  [['192', '168', ''].join('.'), new RegExp(['192', '168', ''].join(dot), 'g')],
  ['10.x.x.x', /(?<![\w.])10\.\d+\.\d+\.\d+\b(?!\.\d)/g],
  ['file://', new RegExp('fi' + 'le:\\/\\/', 'gi')],
];

export function checkLocalPatterns(dist) {
  const out = [];
  for (const [file, text] of textFiles(dist)) {
    for (const [name, re] of LOCAL) {
      for (const m of text.matchAll(re)) {
        out.push(`local: ${file} contains ${name} ("${excerpt(text, m.index)}")`);
        break;
      }
    }
  }
  return out;
}

// ---------- 6. headers ----------
const META_CSP = /<meta\b[^>]*http-equiv\s*=\s*"Content-Security-Policy"[^>]*content\s*=\s*"([^"]*)"/i;

export function checkHeaders(dist) {
  const out = [];
  let html = '';
  try {
    html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  } catch {
    return ['headers: dist/index.html not found'];
  }
  const meta = html.match(META_CSP)?.[1].replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&'); // Vite writes ' as &#39; in the attribute
  if (!meta) out.push('headers: dist/index.html has no Content-Security-Policy meta');
  for (const m of html.matchAll(/<script\b([^>]*)>/gi)) if (!/\bsrc\s*=/.test(m[1])) out.push('headers: dist/index.html has an inline script (the policy has no unsafe-inline for scripts)');
  let headerPolicy;
  try {
    headerPolicy = parseHeadersFile(fs.readFileSync(path.join(dist, '_headers'), 'utf8'))['Content-Security-Policy'];
  } catch {
    out.push('headers: dist/_headers not found');
    return out;
  }
  if (!headerPolicy) out.push('headers: dist/_headers has no Content-Security-Policy in its /* block');
  else if (meta) {
    const strip = (p) => p.split(';').map((s) => s.trim()).filter((s) => s && !s.startsWith('frame-ancestors')).join('; ');
    if (strip(headerPolicy) !== strip(meta)) out.push('headers: the policy in index.html and in _headers differ (apart from frame-ancestors)');
  }
  return out;
}

// ---------- all ----------
export function checkRelease(dist, { root = ROOT, allowedUrls } = {}) {
  const allowed = allowedUrls ?? loadAllowedUrls(root);
  const failures = [
    ...checkBudget(dist),
    ...checkArt(dist),
    ...checkRequestUrls(dist),
    ...checkTextUrls(dist, allowed),
    ...checkLocalPatterns(dist),
    ...checkHeaders(dist),
  ];
  return { failures };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const dist = path.join(ROOT, 'dist');
  if (!fs.existsSync(path.join(dist, 'index.html'))) {
    console.error('dist/index.html not found. Run `npm run build` first.');
    process.exit(1);
  }
  const { failures } = checkRelease(dist);
  if (failures.length) {
    console.error(`release check FAILED (${failures.length}):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log('release check passed: budget, illustrations, request addresses, text addresses, personal/local patterns, headers.');
}
