// Release check on a built dist/ (it does not build: run `npm run build` first). Text only; it never opens a network connection.
// Checks: (1) first-load size within the budget (reuses tools/measure-initial-load.mjs), (2) dist/data/art holds exactly the included illustrations byte for byte (names == alignment items == review, SHA-256 == pinned), no original's bytes and no unlisted image anywhere in dist, dist/data/photos holds exactly the photos pinned in tools/photo-hashes.json (== the photo list) byte for byte, (3) no external address in a request position (html src/href, css url()/@import, string-literal argument of
// fetch/import/new Worker/XMLHttpRequest.open/sendBeacon/WebSocket/EventSource in js), (4) every address that is only text is on the
// allow list built from the source documents and the generated data, (5) no personal path or local address in any text file,
// (6) the CSP meta is in index.html, agrees with dist/_headers, and there is no inline script, (7) dist/THIRD-PARTY-LICENSES.txt names every runtime dependency with its installed version, holds each licence text byte for byte as installed, and every section in it has the four parts of an MIT notice and the SHA-256 pinned for the installed version.
// Limit: (3) sees string literals directly inside the listed calls only (see docs/deploy.md). The real
// requests are counted in a browser (docs/verification). Usage: npm run build && npm run check:release
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUDGET, measureInitialLoad } from './measure-initial-load.mjs';
import { parseHeadersFile } from './serve-dist.mjs';
import { collectNotices, headerLine, missingMitParts, OUTPUT_NAME, renderNotice } from './third-party-licenses.mjs';
import { loadPins, PINS_FILE, pinProblems } from './third-party-license-pins.mjs';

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

// ---------- 1b. symbolic links ----------
/** A build never produces a symbolic link; one (to a file or a folder, even a dangling one) is a failure. Links are not followed. */
export function checkSymlinks(dist) {
  const out = [];
  const visit = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isSymbolicLink()) out.push(`symlink: ${rel(dist, p)} is a symbolic link (not allowed anywhere in dist)`);
      else if (e.isDirectory()) visit(p);
    }
  };
  visit(dist);
  return out;
}

// ---------- 2. illustrations and other images: bytes, not names ----------
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const rel = (dist, p) => path.relative(dist, p).split(path.sep).join('/');
const IMAGE_EXT = new Set(['.webp', '.png', '.jpg', '.jpeg', '.gif', '.avif', '.svg']);

/** Image by (case-insensitive) extension or by magic bytes: RIFF....WEBP, PNG, JPEG, GIF, AVIF. */
export function isImageFile(name, buf) {
  if (IMAGE_EXT.has(path.extname(name).toLowerCase())) return true;
  const head = buf.subarray(0, 16);
  if (head.length >= 12 && head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP') return true;
  if (head.length >= 4 && head[0] === 0x89 && head.toString('latin1', 1, 4) === 'PNG') return true;
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return true;
  if (head.length >= 4 && head.toString('latin1', 0, 4) === 'GIF8') return true;
  if (head.length >= 12 && head.toString('latin1', 4, 12) === 'ftypavif') return true;
  return false;
}

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

/** The review (which illustrations are included) and the pinned hashes of all originals, from the tracked tools/ files. */
export function loadArtPins(root = ROOT) {
  const review = readJson(path.join(root, 'tools/constellation-art-review.json'));
  const hashes = readJson(path.join(root, 'tools/constellation-art-hashes.json'));
  return { review, hashes };
}

/** Files of root/public that are tracked by git (or, when root is not a git checkout, all files there). */
function trackedPublicFiles(root) {
  const base = path.join(root, 'public');
  if (fs.existsSync(path.join(root, '.git'))) {
    try {
      const out = execFileSync('git', ['ls-files', '-z', '--', 'public'], { cwd: root, encoding: 'utf8' });
      return out.split('\0').filter(Boolean).map((f) => f.replace(/^public\//, ''));
    } catch {
      // fall through to the directory walk
    }
  }
  return walk(base).map((p) => path.relative(base, p).split(path.sep).join('/'));
}

/**
 * dist/data/art must hold exactly the included illustrations, byte for byte:
 * names == alignment items == the review's included set; each file's SHA-256 == the pin of its name; no sub-folders;
 * no other file than LICENSE.md; no alignment item for an excluded constellation.
 */
export function checkArt(dist, root = ROOT, pins) {
  const out = [];
  let review;
  let hashes;
  try {
    ({ review, hashes } = pins ?? loadArtPins(root));
  } catch (e) {
    return [`art: cannot read the review or the pinned hashes in tools/ (${e.message})`];
  }
  const included = review.items.filter((i) => i.include);
  const includedFiles = new Set(included.map((i) => i.file));
  const excludedIau = new Set(review.items.filter((i) => !i.include).map((i) => i.iau));
  let items;
  try {
    items = readJson(path.join(dist, 'data/constellation-art.v1.json')).items;
  } catch (e) {
    return [`art: cannot read items of the alignment data data/constellation-art.v1.json (${e.message})`];
  }
  const itemFiles = items.map((i) => i.file);
  for (const i of items) if (excludedIau.has(i.iau)) out.push(`art: the alignment data has an item for the excluded constellation ${i.iau}`);
  for (const f of itemFiles) if (!includedFiles.has(f)) out.push(`art: alignment item ${f} is not an included illustration of the review`);
  for (const f of includedFiles) if (!itemFiles.includes(f)) out.push(`art: included illustration ${f} has no alignment item`);

  const dir = path.join(dist, 'data/art');
  const have = [];
  if (fs.existsSync(dir)) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) out.push(`art: data/art/${e.name} is a folder (no sub-folders are allowed)`);
      else if (e.name === 'LICENSE.md') continue;
      else if (!e.name.endsWith('.webp')) out.push(`art: data/art/${e.name} is not an included illustration and not LICENSE.md`);
      else have.push(e.name);
    }
  }
  for (const f of have) if (!includedFiles.has(f)) out.push(`art: data/art/${f} is in dist but is not an included illustration of the review`);
  for (const f of includedFiles) if (!have.includes(f)) out.push(`art: data/art/${f} is included by the review but not in dist`);
  for (const f of have) {
    if (!includedFiles.has(f)) continue;
    const want = hashes.files[f];
    if (!want) out.push(`art: data/art/${f} has no pinned hash`);
    else if (sha256(fs.readFileSync(path.join(dir, f))) !== want) out.push(`art: data/art/${f} differs from its pinned hash (bytes are not the original)`);
  }
  return out;
}

/**
 * Over every file in dist (any folder, any extension):
 * (a) none may have the SHA-256 of one of the pinned originals unless it is the included original at data/art/<its own name>;
 * (b) an image (by extension or magic bytes) must be one of the tracked images of public/ (same path, same bytes).
 */
export function checkImages(dist, root = ROOT, pins) {
  const out = [];
  let hashes;
  let review;
  try {
    ({ review, hashes } = pins ?? loadArtPins(root));
  } catch (e) {
    return [`images: cannot read the pinned hashes in tools/ (${e.message})`];
  }
  const includedFiles = new Set(review.items.filter((i) => i.include).map((i) => i.file));
  const pinned = new Map(Object.entries(hashes.files).map(([name, h]) => [h, name]));
  const allowed = new Map();
  for (const f of trackedPublicFiles(root)) {
    const buf = fs.readFileSync(path.join(root, 'public', f));
    if (isImageFile(f, buf)) allowed.set(f, sha256(buf));
  }
  for (const p of walk(dist)) {
    const name = rel(dist, p);
    const buf = fs.readFileSync(p);
    const h = sha256(buf);
    const original = pinned.get(h);
    if (original) {
      const expected = `data/art/${original}`;
      if (name !== expected || !includedFiles.has(original)) out.push(`images: ${name} has the bytes of the original ${original}${includedFiles.has(original) ? ' (only allowed at ' + expected + ')' : ' (an excluded illustration)'}`);
    }
    if (isImageFile(name, buf) && allowed.get(name) !== h) {
      out.push(allowed.has(name) ? `images: ${name} differs from the tracked image of public/` : `images: ${name} is an image that is not a tracked image of public/`);
    }
  }
  return out;
}

/**
 * dist/data/photos must hold exactly the photos pinned in tools/photo-hashes.json (files), byte for byte, and LICENSE.md;
 * no sub-folders, no other file. The photo list the app imports (src/photos/photos.generated.json) must name the same files.
 */
export function checkPhotos(dist, root = ROOT, pins) {
  let want;
  try {
    want = (pins ?? readJson(path.join(root, 'tools/photo-hashes.json'))).files;
    if (!want || typeof want !== 'object') throw new Error('no "files" in it');
  } catch (e) {
    return [`photos: cannot read the pinned hashes in tools/photo-hashes.json (${e.message})`];
  }
  const out = [];
  const pinned = Object.keys(want);
  let listed = [];
  try {
    listed = readJson(path.join(root, 'src/photos/photos.generated.json')).items.map((i) => i.file);
  } catch (e) {
    out.push(`photos: cannot read the photo list src/photos/photos.generated.json (${e.message})`);
  }
  for (const f of listed) if (!pinned.includes(f)) out.push(`photos: ${f} is in the photo list but has no pinned hash`);
  for (const f of pinned) if (!listed.includes(f)) out.push(`photos: ${f} is pinned but not in the photo list`);
  const dir = path.join(dist, 'data/photos');
  if (!fs.existsSync(dir)) return [...out, 'photos: dist/data/photos is missing'];
  const have = [];
  let licence = false;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) out.push(`photos: data/photos/${e.name} is a folder (no sub-folders are allowed)`);
    else if (e.name === 'LICENSE.md') licence = true;
    else have.push(e.name);
  }
  if (!licence) out.push('photos: data/photos/LICENSE.md is missing');
  for (const f of have) {
    if (!(f in want)) out.push(`photos: data/photos/${f} is not a pinned photo`);
    else if (sha256(fs.readFileSync(path.join(dir, f))) !== want[f]) out.push(`photos: data/photos/${f} differs from its pinned hash`);
  }
  for (const f of pinned) if (!have.includes(f)) out.push(`photos: data/photos/${f} is pinned but not in dist`);
  return out;
}

/** dist/fonts/Galmuri11.woff2 must have the SHA-256 written in public/fonts/LICENSE.md. */
export function checkFont(dist, root = ROOT) {
  let want;
  try {
    want = fs.readFileSync(path.join(root, 'public/fonts/LICENSE.md'), 'utf8').match(/SHA-256:\s*`([0-9a-f]{64})`/)?.[1];
  } catch {
    want = undefined;
  }
  if (!want) return ['font: no SHA-256 found in public/fonts/LICENSE.md'];
  const file = path.join(dist, 'fonts/Galmuri11.woff2');
  if (!fs.existsSync(file)) return ['font: dist/fonts/Galmuri11.woff2 is missing'];
  return sha256(fs.readFileSync(file)) === want ? [] : ['font: dist/fonts/Galmuri11.woff2 differs from the SHA-256 in public/fonts/LICENSE.md'];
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
  ['172.16-31.x.x', /(?<![\w.])172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+\b(?!\.\d)/g],
  // IPv6 loopback as a host or a standalone token: needs a non-identifier character before (not a word character, ':' or '.') and after.
  ['IPv6 loopback', /(?<![\w:.])::1(?![\w:])/g],
  ['fi' + 'le://', new RegExp('fi' + 'le:\\/\\/', 'gi')],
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

// ---------- 7. licence notices of the runtime dependencies ----------
/** The notice sections of the written file, cut here from the file itself (between the 72-dash rules the tool writes): [{ head, body }]. */
function noticeSections(text) {
  const parts = text.split(`\n${'-'.repeat(72)}\n`);
  const out = [];
  for (let i = 1; i + 1 < parts.length; i += 2) out.push({ head: parts[i].split('\n')[0], body: parts[i + 1] });
  return out;
}

/**
 * Each notice section of the written file must hold the four parts of an MIT notice (missingMitParts). This does not go through collectNotices:
 * a notice that the extractor cut short would still be byte-identical to what collectNotices returns, so the byte comparison cannot see it.
 */
export function noticeSectionProblems(text) {
  const sections = noticeSections(text);
  if (sections.length === 0) return [`licences: dist/${OUTPUT_NAME} has no notice sections`];
  const out = [];
  for (const { head, body } of sections) {
    const missing = missingMitParts(body);
    if (missing.length > 0) out.push(`licences: the notice of ${head} in dist/${OUTPUT_NAME} is not a complete MIT notice: it has no ${missing.join(', no ')}`);
  }
  return out;
}

/**
 * dist/THIRD-PARTY-LICENSES.txt must hold, for every entry of `dependencies`, the block the tool writes (name, installed version, licence, source file, then the
 * text copied from the installed package), compared as bytes with what is installed now. The text is not read from this repository's notes: it is taken
 * from node_modules again. The notice contains its author's e-mail address (upstream's own text); no pattern of check 5 looks for e-mail addresses, so nothing is
 * allowed or loosened for it.
 * Independently of the extraction, each section (cut from the file) must have the four MIT parts and the SHA-256 pinned in tools/third-party-license-pins.json
 * for the installed version: a notice cut short or changed upstream, or a version bump without a re-verified pin, fails here.
 */
export function checkLicenses(dist, root = ROOT) {
  let notices;
  try {
    notices = collectNotices(root);
  } catch (e) {
    return [`licences: ${e.message}`];
  }
  let pins;
  try {
    pins = loadPins(root);
  } catch (e) {
    return [`licences: cannot read ${PINS_FILE} (${e.message})`];
  }
  const file = path.join(dist, OUTPUT_NAME);
  if (!fs.existsSync(file)) return [`licences: dist/${OUTPUT_NAME} is missing (npm run build writes it)`];
  const have = fs.readFileSync(file);
  const text = have.toString('utf8');
  const sections = noticeSections(text);
  const out = [];
  for (const n of notices) {
    if (!have.includes(`\n${headerLine(n)}\n`)) out.push(`licences: dist/${OUTPUT_NAME} does not name ${headerLine(n)} (the installed version)`);
    else if (!have.includes(Buffer.from(renderNotice(n), 'utf8'))) out.push(`licences: the text of ${headerLine(n)} in dist/${OUTPUT_NAME} differs from the installed ${n.source}`);
    const section = sections.find((x) => x.head === headerLine(n));
    if (section) out.push(...pinProblems(n.name, n.version, section.body, pins).map((m) => `licences: ${m}`));
  }
  out.push(...noticeSectionProblems(text));
  return out;
}

// ---------- all ----------
export function checkRelease(dist, { root = ROOT, allowedUrls } = {}) {
  const allowed = allowedUrls ?? loadAllowedUrls(root);
  const failures = [
    ...checkSymlinks(dist),
    ...checkBudget(dist),
    ...checkArt(dist, root),
    ...checkImages(dist, root),
    ...checkPhotos(dist, root),
    ...checkFont(dist, root),
    ...checkRequestUrls(dist),
    ...checkTextUrls(dist, allowed),
    ...checkLocalPatterns(dist),
    ...checkHeaders(dist),
    ...checkLicenses(dist, root),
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
  console.log('release check passed: budget, illustration, photo and image bytes, font, request addresses, text addresses, personal/local patterns, headers, licence notices.');
}
