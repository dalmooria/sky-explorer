import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  checkArt,
  checkBudget,
  checkHeaders,
  checkLocalPatterns,
  checkRelease,
  checkRequestUrls,
  checkTextUrls,
  isAllowedTextUrl,
  loadAllowedUrls,
} from './check-release.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const made = [];
afterAll(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

const POLICY =
  "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'none'";

/** A small, valid dist in a temp directory. `files` adds or replaces files (null removes). */
function fakeDist(files = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'check-release-test-'));
  made.push(d);
  const base = {
    'index.html': `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${POLICY}"><link rel="icon" href="data:,"><script type="module" src="./assets/a.js"></script><link rel="stylesheet" href="./assets/a.css"></head><body></body></html>`,
    'assets/a.js': 'console.log(1)',
    'assets/a.css': 'body{margin:0}',
    'data/stars.v1.json': 'x'.repeat(100),
    'data/constellations.v1.json': 'x'.repeat(100),
    'data/milky-way.jpg': 'x'.repeat(100),
    'data/constellation-art.v1.json': JSON.stringify({ items: [{ iau: 'Aql', file: 'aquila.webp' }, { iau: 'Ara', file: 'ara.webp' }], excluded: [{ iau: 'Ori', reason: 'r' }] }),
    'data/art/aquila.webp': 'w',
    'data/art/ara.webp': 'w',
    'data/art/LICENSE.md': 'licence',
    'fonts/Galmuri11.woff2': 'f'.repeat(100),
    'fonts/LICENSE.md': 'licence',
    '_headers': `/*\n  Content-Security-Policy: ${POLICY}; frame-ancestors 'none'\n  Referrer-Policy: no-referrer\n`,
  };
  for (const [f, content] of Object.entries({ ...base, ...files })) {
    if (content === null) continue;
    fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true });
    fs.writeFileSync(path.join(d, f), content);
  }
  return d;
}

/** Every address (http/https text) found in dist/assets and dist/index.html of the real build on 2026-11-22, trailing punctuation removed. */
const BUNDLE_TEXT_URLS = [
  'http://www.w3.org/1999/xhtml',
  'https://codeberg.org/astronexus/hyg/src/commit/53e3df311869e813ace5f1ad2ec4ce909f13256c/data/hyg/CURRENT/hyg_v44.csv.gz',
  'https://github.com/cosinekitty/astronomy',
  'https://github.com/mattiaverga/OpenNGC',
  'https://github.com/mattiaverga/OpenNGC/blob/be3cd6c5498806a2fbb2f7e0452ef802dbb02be0/database_files/addendum.csv',
  'https://github.com/mattiaverga/OpenNGC/blob/be3cd6c5498806a2fbb2f7e0452ef802dbb02be0/database_files/NGC.csv',
  'https://github.com/mattiaverga/OpenNGC/tree/be3cd6c5498806a2fbb2f7e0452ef802dbb02be0/database_files',
  'https://github.com/mrdoob/three.js',
  'https://github.com/nvkelso/natural-earth-vector',
  'https://github.com/nvkelso/natural-earth-vector/blob/ca96624a56bd078437bca8184e78163e5039ad19/geojson/ne_10m_populated_places.geojson',
  'https://github.com/nvkelso/natural-earth-vector/blob/ca96624a56bd078437bca8184e78163e5039ad19/geojson/ne_110m_land.geojson',
  'https://github.com/Stellarium/stellarium-skycultures',
  'https://ko.wikipedia.org/w/index.php?title=%EA%B5%AD%EC%A0%9C%EC%B2%9C%EB%AC%B8%EC%97%B0%EB%A7%B9_%EC%A7%80%EC%A0%95_%EB%B3%84%EC%9E%90%EB%A6%AC&oldid=40397389',
  'https://nssdc.gsfc.nasa.gov/planetary/factsheet/satringfact.html',
  'https://science.nasa.gov/solar-system/skywatching/night-sky-network/aug2024-night-sky-notes/',
  'https://skyandtelescope.org/astronomy-news/many-pleiades-can-see10222014/',
  'https://svs.gsfc.nasa.gov/4720',
  'https://svs.gsfc.nasa.gov/4851/',
  'https://svs.gsfc.nasa.gov/help/',
  'https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_poles_1k.jpg',
  'https://svs.gsfc.nasa.gov/vis/a000000/a004800/a004851/milkyway_2020_4k_print.jpg',
  'https://www.astro.gsu.edu/wds/',
  'https://www.astro.gsu.edu/wds/wdstext.html',
  'https://www.astro.gsu.edu/wds/Webtextfiles/wdsweb_format.txt',
  'https://www.astro.gsu.edu/wds/Webtextfiles/wdsweb_summ2.txt',
  'https://www.astroleague.org/binocular-double-star-program-appendix-b/',
  'https://www.astroleague.org/solar-system-observing-program-outer-solar-system/',
  'https://www.celestron.com/blogs/knowledgebase/summer-constellation-spotlight-lyra',
  'https://www.celestron.com/blogs/knowledgebase/the-ultimate-guide-to-observing-saturn',
  'https://www.celestron.com/products/',
  'https://www.celestron.com/products/astromaster-70az-telescope',
  'https://www.celestron.com/products/cometron-7x50-binoculars',
  'https://www.celestron.com/products/nexstar-5se-computerized-telescope',
  'https://www.celestron.com/products/starsense-explorer-130mm-smartphone-app-enabled-tabletop-dobsonian-telescope',
  'https://www.celestron.com/products/starsense-explorer-8-smartphone-app-enabled-dobsonian-telescope',
  'https://www.celestron.com/products/x-cel-lx-9mm-eyepiece-125in',
  'https://www.naturalearthdata.com/about/terms-of-use/',
];

// The test strings are assembled from pieces so that a plain-text search for local addresses over the tracked files finds nothing here.
const USERS = ['/Us', 'ers/'].join('');
const HOME = ['/ho', 'me/'].join('');
const LH = ['local', 'host'].join('');
const LOOP = [127, 0, 0, 1].join('.');
const LAN = [192, 168, 0, 7].join('.');
const TEN = (rest) => ['10', ...rest].join('.');
const FILE = ['fi', 'le://'].join('');

const allowed = ['https://github.com/cosinekitty/astronomy', 'https://www.celestron.com/products/'];

describe('checkBudget', () => {
  it('passes a small dist', () => {
    expect(checkBudget(fakeDist())).toEqual([]);
  });
  it('fails when the first load is over the budget (gzip of random bytes does not shrink)', () => {
    const noise = randomBytes(3 * 1024 * 1024 + 4096);
    const d = fakeDist({ 'assets/a.js': noise });
    const f = checkBudget(d);
    expect(f.length).toBe(1);
    expect(f[0]).toMatch(/budget/i);
  });
  it('fails when a required data file is missing', () => {
    const f = checkBudget(fakeDist({ 'data/stars.v1.json': null }));
    expect(f[0]).toMatch(/stars\.v1\.json/);
  });
});

describe('checkArt', () => {
  it('passes when the webp names equal the alignment items', () => {
    expect(checkArt(fakeDist())).toEqual([]);
  });
  it('fails on an extra illustration (also one of an excluded constellation)', () => {
    const f = checkArt(fakeDist({ 'data/art/orion.webp': 'w' }));
    expect(f.join('\n')).toMatch(/orion\.webp/);
  });
  it('fails on a missing illustration', () => {
    const f = checkArt(fakeDist({ 'data/art/ara.webp': null }));
    expect(f.join('\n')).toMatch(/ara\.webp/);
  });
  it('fails when the alignment data is missing', () => {
    expect(checkArt(fakeDist({ 'data/constellation-art.v1.json': null })).length).toBe(1);
  });
});

describe('checkRequestUrls', () => {
  const bad = (files) => checkRequestUrls(fakeDist(files)).join('\n');
  it('passes the small dist (data: icon is not an external address)', () => {
    expect(checkRequestUrls(fakeDist())).toEqual([]);
  });
  it('flags script src, link href and img src in html', () => {
    expect(bad({ 'index.html': '<script src="https://cdn.example/x.js"></script>' })).toMatch(/cdn\.example\/x\.js/);
    expect(bad({ 'index.html': '<link rel="stylesheet" href="//fonts.example/a.css">' })).toMatch(/fonts\.example/);
    expect(bad({ 'index.html': "<img src='http://img.example/a.png'>" })).toMatch(/img\.example/);
  });
  it('names the kind of reference in the message', () => {
    expect(bad({ 'index.html': '<script src="https://a.example/x.js"></script>' })).toContain('script src');
    expect(bad({ 'index.html': '<link rel="stylesheet" href="//b.example/a.css">' })).toContain('link href');
    expect(bad({ 'index.html': "<img src='http://c.example/a.png'>" })).toContain('img src');
  });
  it('flags unquoted attribute values in html', () => {
    expect(bad({ 'index.html': '<link rel=stylesheet href=//u1.example/a.css>' })).toContain('u1.example');
    expect(bad({ 'index.html': '<script src=https://u2.example/x.js></script>' })).toContain('u2.example');
    expect(bad({ 'index.html': '<img src=http://u3.example/a.png>' })).toContain('u3.example');
    expect(bad({ 'index.html': '<link rel=stylesheet href=./assets/a.css>' })).toBe('');
  });
  it('flags url() and @import in css', () => {
    expect(bad({ 'assets/a.css': 'a{background:url(https://x.example/a.png)}' })).toMatch(/x\.example/);
    expect(bad({ 'assets/a.css': 'a{background:url("//y.example/a.png")}' })).toMatch(/y\.example/);
    expect(bad({ 'assets/a.css': '@import "https://z.example/a.css";' })).toMatch(/z\.example/);
    expect(bad({ 'assets/a.css': "@import url('https://w.example/a.css');" })).toMatch(/w\.example/);
  });
  it('does not flag relative or data: urls in css', () => {
    expect(bad({ 'assets/a.css': 'a{background:url(data:image/png;base64,AAAA)} b{background:url(./x.png)}' })).toBe('');
  });
  it('flags a string literal argument of each request function in js', () => {
    const calls = [
      'fetch("https://a.example/x")',
      "import('https://b.example/x.js')",
      'new Worker("//c.example/w.js")',
      'navigator.sendBeacon("http://d.example/b")',
      'new WebSocket("wss://e.example/s")',
      'new EventSource(`https://f.example/e`)',
      'x.open("GET","https://g.example/r")',
    ];
    for (const c of calls) {
      const name = c.match(/[a-g]\.example/)[0];
      expect(bad({ 'assets/a.js': `var q=${c};` }), c).toContain(name);
    }
  });
  it('does not flag a relative literal or a variable argument', () => {
    expect(bad({ 'assets/a.js': 'fetch("./data/stars.v1.json");fetch(u);import("./chunk.js");new Worker(url)' })).toBe('');
  });
  it('does not flag an address that is only text', () => {
    expect(bad({ 'assets/a.js': 'var s="see https://example.org/page";' })).toBe('');
  });
});

describe('checkTextUrls', () => {
  it('passes allowed addresses, a trailing punctuation mark, and a longer address that starts with an allowed one', () => {
    const d = fakeDist({ 'assets/a.js': 'var s=["https://github.com/cosinekitty/astronomy","(https://github.com/cosinekitty/astronomy).","https://www.celestron.com/products/x-cel-lx-9mm-eyepiece-125in"]' });
    expect(checkTextUrls(d, allowed)).toEqual([]);
  });
  it('accepts the W3C namespace', () => {
    expect(checkTextUrls(fakeDist({ 'assets/a.js': 'var n="http://www.w3.org/1999/xhtml"' }), allowed)).toEqual([]);
  });
  it('lists every address that is not allowed, once each, and fails', () => {
    const d = fakeDist({ 'assets/a.js': 'var a="https://evil.example/a";var b="https://evil.example/a";var c="https://other.example/b"' });
    const f = checkTextUrls(d, allowed);
    expect(f.length).toBe(2);
    expect(f.join('\n')).toMatch(/evil\.example\/a/);
    expect(f.join('\n')).toMatch(/other\.example\/b/);
  });
  it('does not let an address that only shares a prefix text pass (boundary)', () => {
    expect(isAllowedTextUrl('https://github.com/cosinekitty/astronomy-evil', allowed)).toBe(false);
    expect(isAllowedTextUrl('https://github.com/cosinekitty/astronomy/tree/x', allowed)).toBe(true);
    expect(isAllowedTextUrl('https://github.com/cosinekitty/astronomy?x=1', allowed)).toBe(true);
    expect(isAllowedTextUrl('http://www.w3.org.evil.example/', allowed)).toBe(false);
    expect(isAllowedTextUrl('https://www.celestron.com/products/', [])).toBe(true); // the base joined with a product name at run time
    expect(isAllowedTextUrl('https://www.celestron.com/other/', [])).toBe(false);
  });
});

describe('the real allow list and the real bundle', () => {
  const real = loadAllowedUrls(ROOT);
  it('is built from the documents and the generated data (not empty)', () => {
    expect(real.length).toBeGreaterThan(30);
    expect(real).toContain('https://github.com/cosinekitty/astronomy');
  });
  it('classifies every address found in the bundle on 2026-11-22 (fixed list)', () => {
    expect(BUNDLE_TEXT_URLS.length).toBeGreaterThan(30);
    const rejected = BUNDLE_TEXT_URLS.filter((u) => !isAllowedTextUrl(u, real));
    expect(rejected).toEqual([]);
  });
  it('includes the licence addresses of the notes that ship in dist/data (found by the first real run, 2026-11-22)', () => {
    expect(isAllowedTextUrl('http://creativecommons.org/licenses/by-sa/4.0/', real)).toBe(true);
  });
  it('only reads addresses from source-like fields of json data', () => {
    const j = loadAllowedUrls(ROOT);
    expect(j.some((u) => u.startsWith('https://www.astro.gsu.edu/wds/'))).toBe(true);
  });
});

describe('checkLocalPatterns', () => {
  const bad = (content, name = 'assets/a.js') => checkLocalPatterns(fakeDist({ [name]: content })).join('\n');
  it('passes a clean dist', () => {
    expect(checkLocalPatterns(fakeDist())).toEqual([]);
  });
  it.each([
    [`${USERS}someone/x`],
    [`${HOME}someone/x`],
    [`C:\\\\${USERS.slice(1, -1)}\\\\someone`],
    [`http://${LH}:5173/`],
    [LOOP],
    [`http://${LAN}:4173`],
    [`ip=${TEN([0, 0, 5])}`],
    [`http://${TEN([1, 2, 3])}:8080/x`],
    [`${FILE}/tmp/x`],
  ])('flags %s', (s) => {
    expect(bad(`var s="${s}";`)).not.toBe('');
  });
  it('looks at html, css, json and txt as well', () => {
    expect(bad(`${USERS}x`, 'index.html')).not.toBe('');
    expect(bad(`a{content:"${LH}"}`, 'assets/a.css')).not.toBe('');
    expect(bad(`{"p":"${USERS}x"}`, 'data/x.json')).not.toBe('');
    expect(bad(`${HOME}me/`, 'data/notes.txt')).not.toBe('');
  });
  it('does not mistake a dotted run of two-digit hex bytes (three.js lookup table) for an address', () => {
    expect(bad('var t="0e.0f.10.11.12.13.14.15";')).toBe('');
  });
  it('does not flag an address glued to a preceding word character (documented limit)', () => {
    expect(bad(`var v="x${TEN([0, 0, 7])}";`)).toBe('');
  });
  it('does not flag longer numbers that merely contain 10.', () => {
    expect(bad('var v="110.1.2.3";var w="2.10.1.2.3";')).toBe('');
  });
});

describe('checkHeaders', () => {
  it('passes when the meta policy and the _headers policy agree (except frame-ancestors)', () => {
    expect(checkHeaders(fakeDist())).toEqual([]);
  });
  it("reads a policy whose quotes Vite wrote as &#39;", () => {
    const d = fakeDist({ 'index.html': `<meta http-equiv="Content-Security-Policy" content="${POLICY.replace(/'/g, '&#39;')}">` });
    expect(checkHeaders(d)).toEqual([]);
  });
  it('fails without the meta policy', () => {
    const d = fakeDist({ 'index.html': '<html><head></head></html>' });
    expect(checkHeaders(d).join('\n')).toMatch(/index\.html/);
  });
  it('fails without _headers', () => {
    expect(checkHeaders(fakeDist({ _headers: null })).join('\n')).toMatch(/_headers/);
  });
  it('fails when the two policies differ', () => {
    const d = fakeDist({ _headers: "/*\n  Content-Security-Policy: default-src 'none'; frame-ancestors 'none'\n" });
    expect(checkHeaders(d).join('\n')).toMatch(/differ/i);
  });
  it('fails when there is an inline script', () => {
    const d = fakeDist({ 'index.html': `<meta http-equiv="Content-Security-Policy" content="${POLICY}"><script>alert(1)</script>` });
    expect(checkHeaders(d).join('\n')).toMatch(/inline/i);
  });
});

describe('checkRelease', () => {
  it('passes a good dist with no failures', () => {
    expect(checkRelease(fakeDist(), { root: ROOT, allowedUrls: allowed }).failures).toEqual([]);
  });
  it('collects every failure into one list', () => {
    const d = fakeDist({ 'data/art/orion.webp': 'w', 'assets/a.js': 'fetch("https://a.example/x");var p="' + USERS + 'x"' });
    const { failures } = checkRelease(d, { root: ROOT, allowedUrls: allowed });
    expect(failures.length).toBeGreaterThanOrEqual(3);
  });
});
