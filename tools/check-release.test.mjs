import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  checkArt,
  checkBudget,
  checkFont,
  checkImages,
  checkHeaders,
  checkSymlinks,
  checkLocalPatterns,
  checkRelease,
  checkRequestUrls,
  checkTextUrls,
  isAllowedTextUrl,
  checkLicenses,
  checkPhotos,
  loadAllowedUrls,
  noticeSectionProblems,
} from './check-release.mjs';
import { collectNotices, renderLicenses, RULES, OUTPUT_NAME } from './third-party-licenses.mjs';
import { PINS_FILE } from './third-party-license-pins.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const made = [];
afterAll(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

const POLICY =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";

const sha = (b) => createHash('sha256').update(b).digest('hex');
const webp = (label) => Buffer.from(`RIFF\0\0\0\0WEBP${label}`);
const ART = { 'aquila.webp': webp('aquila'), 'ara.webp': webp('ara') };
/** Stand-in for an excluded original (its hash is pinned in the fake root). */
const ORION = webp('orion-original');
const FONT = Buffer.from('f'.repeat(100));
/** Stand-ins for the real photos (their hashes are pinned in the fake root's tools/photo-hashes.json). */
const PHOTOS = { 'm13.webp': webp('m13-photo'), 'epsilon-lyrae.jpg': Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]) };
// Stand-in notices (the real texts are not retyped anywhere; these only have the shape the tool looks for).
// They carry the four parts the tool requires of every MIT notice (missingMitParts), each as a short test phrase.
const FAKE_THREE = 'The MIT License\n\nCopyright (c) test authors\n\nPermission is hereby granted, free of charge, to any person.\n\nThe above copyright notice and this permission notice shall be included, test.\n\nTHE SOFTWARE IS PROVIDED "AS IS", test.\n';
const FAKE_ASTRO = '/**\n    @preserve\n\n    MIT License\n\n    Copyright (c) test <someone@example.com>\n\n    Permission is hereby granted, free of charge.\n\n    The above copyright notice and this permission notice shall be included, test.\n\n    THE SOFTWARE IS PROVIDED "AS IS", test. THE\n    SOFTWARE.\n*/\nexport const x = 1;\n';
const rootOf = (dist) => path.dirname(dist);

/**
 * A small, valid dist in a temp directory, inside a fake repository root (its parent: tools/ pins, public/ tree).
 * `files` adds or replaces files of dist (null removes).
 */
function fakeDist(files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-release-test-'));
  made.push(root);
  const d = path.join(root, 'dist');
  const put = (dir, f, content) => {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), content);
  };
  const review = {
    items: [
      { file: 'aquila.webp', iau: 'Aql', include: true, reason: '' },
      { file: 'ara.webp', iau: 'Ara', include: true, reason: '' },
      { file: 'orion.webp', iau: 'Ori', include: false, reason: 'r', basis: 'criterion' },
    ],
  };
  const hashes = { files: { 'aquila.webp': sha(ART['aquila.webp']), 'ara.webp': sha(ART['ara.webp']), 'orion.webp': sha(ORION) } };
  put(root, 'tools/constellation-art-review.json', JSON.stringify(review));
  put(root, 'tools/constellation-art-hashes.json', JSON.stringify(hashes));
  put(root, 'tools/photo-hashes.json', JSON.stringify({ tool: { cwebp: 'test' }, originals: {}, files: Object.fromEntries(Object.entries(PHOTOS).map(([n, b]) => [n, sha(b)])) }));
  put(root, 'src/photos/photos.generated.json', JSON.stringify({ items: Object.keys(PHOTOS).map((file) => ({ file })) }));
  const publicFiles = {
    'data/milky-way.jpg': 'x'.repeat(100),
    'data/art/aquila.webp': ART['aquila.webp'],
    'data/art/ara.webp': ART['ara.webp'],
    'data/art/LICENSE.md': 'licence',
    'fonts/Galmuri11.woff2': FONT,
    'fonts/LICENSE.md': `- SHA-256: \`${sha(FONT)}\`\n`,
    'data/photos/m13.webp': PHOTOS['m13.webp'],
    'data/photos/epsilon-lyrae.jpg': PHOTOS['epsilon-lyrae.jpg'],
    'data/photos/LICENSE.md': 'photo licences 2026-11-28',
  };
  for (const [f, c] of Object.entries(publicFiles)) put(root, `public/${f}`, c);
  put(root, 'package.json', JSON.stringify({ dependencies: { three: '^1.0.0', 'astronomy-engine': '2.0.0' } }));
  put(root, 'node_modules/three/package.json', JSON.stringify({ name: 'three', version: '1.2.3', license: 'MIT' }));
  put(root, 'node_modules/three/LICENSE', FAKE_THREE);
  put(root, 'node_modules/astronomy-engine/package.json', JSON.stringify({ name: 'astronomy-engine', version: '2.0.0', license: 'MIT' }));
  put(root, 'node_modules/astronomy-engine/esm/astronomy.js', FAKE_ASTRO);
  // The fake root's own pins, computed from the stand-in notices above (as the real pins are computed from the installed files).
  put(root, PINS_FILE, JSON.stringify(Object.fromEntries(collectNotices(root).map((n) => [n.name, { version: n.version, sha256: sha(n.text), computedFrom: n.source }]))));
  const base = {
    'index.html': `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${POLICY}"><link rel="icon" href="data:,"><script type="module" src="./assets/a.js"></script><link rel="stylesheet" href="./assets/a.css"></head><body></body></html>`,
    'assets/a.js': 'console.log(1)',
    'assets/a.css': 'body{margin:0}',
    'data/stars.v1.json': 'x'.repeat(100),
    'data/constellations.v1.json': 'x'.repeat(100),
    'data/constellation-art.v1.json': JSON.stringify({ items: [{ iau: 'Aql', file: 'aquila.webp' }, { iau: 'Ara', file: 'ara.webp' }], excluded: [{ iau: 'Ori', reason: 'r' }] }),
    ...publicFiles,
    [OUTPUT_NAME]: renderLicenses(collectNotices(root)),
    '_headers': `/*\n  Content-Security-Policy: ${POLICY}; frame-ancestors 'none'\n  Referrer-Policy: no-referrer\n`,
  };
  for (const [f, content] of Object.entries({ ...base, ...files })) if (content !== null) put(d, f, content);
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
const P172 = (a, b, c) => [172, a, b, c].join('.');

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

describe('checkArt and checkImages (bytes, not names)', () => {
  const art = (files) => {
    const d = fakeDist(files);
    return [...checkArt(d, rootOf(d)), ...checkImages(d, rootOf(d))].join('\n');
  };
  it('passes the good fake dist', () => {
    const d = fakeDist();
    expect(checkArt(d, rootOf(d))).toEqual([]);
    expect(checkImages(d, rootOf(d))).toEqual([]);
  });
  it('fails on a missing illustration', () => {
    expect(art({ 'data/art/ara.webp': null })).toMatch(/ara\.webp/);
  });
  it('fails when the alignment data is missing', () => {
    expect(art({ 'data/constellation-art.v1.json': null })).toMatch(/alignment/);
  });
  // The six plantings of an excluded original (a reviewer did these against the name-only check; all passed then).
  it('planting 1: excluded bytes over an included name', () => {
    const f = art({ 'data/art/ara.webp': ORION });
    expect(f).toMatch(/ara\.webp/);
    expect(f).toMatch(/hash/i);
  });
  it('planting 2: excluded bytes under an upper-case extension', () => {
    expect(art({ 'data/art/orion.WEBP': ORION })).toMatch(/orion\.WEBP/);
  });
  it('planting 3: excluded bytes outside data/art', () => {
    expect(art({ 'data/orion.webp': ORION })).toMatch(/data\/orion\.webp/);
  });
  it('planting 4: excluded bytes in a sub-folder of data/art', () => {
    expect(art({ 'data/art/x/orion.webp': ORION })).toMatch(/data\/art\/x/);
  });
  it('planting 5: excluded bytes as a png', () => {
    expect(art({ 'data/art/orion.png': ORION })).toMatch(/orion\.png/);
  });
  it('planting 6: the excluded file named in the alignment items and added', () => {
    const items = [{ iau: 'Aql', file: 'aquila.webp' }, { iau: 'Ara', file: 'ara.webp' }, { iau: 'Ori', file: 'orion.webp' }];
    const f = art({ 'data/constellation-art.v1.json': JSON.stringify({ items, excluded: [] }), 'data/art/orion.webp': ORION });
    expect(f).toMatch(/orion\.webp/);
  });
  it('fails on an included name holding the bytes of another included picture', () => {
    expect(art({ 'data/art/ara.webp': ART['aquila.webp'] })).toMatch(/ara\.webp/);
  });
  it('fails on an excluded hash anywhere in dist, whatever the name or extension', () => {
    expect(art({ 'assets/readme.txt': ORION })).toMatch(/readme\.txt/);
    expect(art({ 'data/notes.bin': ORION })).toMatch(/notes\.bin/);
  });
  it('fails on other files in data/art but allows LICENSE.md', () => {
    expect(art({ 'data/art/notes.txt': 'x' })).toMatch(/notes\.txt/);
  });
  it.each([['webp-magic.bin', webp('x')], ['a.PNG', Buffer.from('x')], ['a.jpeg', Buffer.from('x')], ['a.gif', Buffer.from('x')], ['a.avif', Buffer.from('x')], ['a.svg', Buffer.from('<svg/>')], ['m.dat', Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10])], ['j.dat', Buffer.from([0xff, 0xd8, 0xff, 0xe0])], ['g.dat', Buffer.from('GIF89a')]])(
    'fails on an image that is not in the build allow list: %s',
    (name) => {
      const files = { [`assets/${name}`]: name === 'webp-magic.bin' ? webp('x') : name === 'm.dat' ? Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10]) : name === 'j.dat' ? Buffer.from([0xff, 0xd8, 0xff, 0xe0]) : name === 'g.dat' ? Buffer.from('GIF89a') : name === 'a.svg' ? '<svg/>' : 'x' };
      expect(art(files)).toContain(name);
    },
  );
  it('fails when an allowed image has other bytes than the tracked file', () => {
    expect(art({ 'data/milky-way.jpg': 'changed' })).toMatch(/milky-way\.jpg/);
  });
  it('the allow list is the public tree: an image at the same path with the same bytes passes', () => {
    const d = fakeDist();
    expect(checkImages(d, rootOf(d))).toEqual([]);
  });
});

describe('checkPhotos: dist/data/photos holds exactly the pinned photos, byte for byte', () => {
  const photos = (files) => {
    const d = fakeDist(files);
    return checkPhotos(d, rootOf(d)).join('\n');
  };
  it('passes the good fake dist', () => {
    expect(photos({})).toBe('');
  });
  it('fails on a missing photo', () => {
    expect(photos({ 'data/photos/m13.webp': null })).toMatch(/photos: .*m13\.webp/);
  });
  it('fails on a photo with other bytes than its pin (a re-encoded or swapped file)', () => {
    expect(photos({ 'data/photos/m13.webp': webp('other') })).toMatch(/m13\.webp.*pinned/);
    expect(photos({ 'data/photos/m13.webp': PHOTOS['epsilon-lyrae.jpg'] })).toMatch(/m13\.webp/);
  });
  it('fails on an extra file, a sub-folder or a missing LICENSE.md', () => {
    expect(photos({ 'data/photos/extra.webp': webp('x') })).toMatch(/extra\.webp/);
    expect(photos({ 'data/photos/x/m13.webp': PHOTOS['m13.webp'] })).toMatch(/data\/photos\/x/);
    expect(photos({ 'data/photos/LICENSE.md': null })).toMatch(/LICENSE\.md/);
  });
  it('fails when the folder is missing', () => {
    const d = fakeDist();
    fs.rmSync(path.join(d, 'data/photos'), { recursive: true });
    expect(checkPhotos(d, rootOf(d)).join('\n')).toMatch(/data\/photos/);
  });
  it('fails when the photo list and the pins name different files', () => {
    const d = fakeDist();
    fs.writeFileSync(path.join(rootOf(d), 'src/photos/photos.generated.json'), JSON.stringify({ items: [{ file: 'm13.webp' }] }));
    expect(checkPhotos(d, rootOf(d)).join('\n')).toMatch(/epsilon-lyrae\.jpg/);
  });
  it('fails when the pins cannot be read', () => {
    const d = fakeDist();
    fs.rmSync(path.join(rootOf(d), 'tools/photo-hashes.json'));
    expect(checkPhotos(d, rootOf(d)).join('\n')).toMatch(/photo-hashes\.json/);
  });
  it('runs through checkRelease', () => {
    const d = fakeDist({ 'data/photos/m13.webp': webp('other') });
    expect(checkRelease(d, { root: rootOf(d), allowedUrls: allowed }).failures.join('\n')).toMatch(/photos: /);
  });
  it('the real tracked photos pass with the real pins and the real list', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'check-release-photos-'));
    made.push(d);
    fs.cpSync(path.join(ROOT, 'public/data/photos'), path.join(d, 'data/photos'), { recursive: true });
    expect(checkPhotos(d, ROOT)).toEqual([]);
  });
});

describe('the real pins, without data-src', () => {
  const hashes = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/constellation-art-hashes.json'), 'utf8'));
  const review = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/constellation-art-review.json'), 'utf8'));
  const included = review.items.filter((i) => i.include).map((i) => i.file).sort();
  const artDir = path.join(ROOT, 'public/data/art');
  it('every tracked public/data/art/*.webp has exactly the pinned hash of its name, and the names are the included set', () => {
    const names = fs.readdirSync(artDir).filter((f) => f !== 'LICENSE.md').sort();
    expect(names).toEqual(included);
    for (const n of names) expect(sha(fs.readFileSync(path.join(artDir, n))), n).toBe(hashes.files[n]);
  });
  it('the review covers exactly the 85 pinned originals', () => {
    expect(review.items.map((i) => i.file).sort()).toEqual(Object.keys(hashes.files).sort());
  });
  const realDist = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'check-release-real-'));
    made.push(d);
    fs.cpSync(artDir, path.join(d, 'data/art'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'public/data/constellation-art.v1.json'), path.join(d, 'data/constellation-art.v1.json'));
    return d;
  };
  it('a copy of the tracked art passes checkArt with the real pins', () => {
    expect(checkArt(realDist(), ROOT)).toEqual([]);
  });
  it('renaming a real included file to another included name fails', () => {
    const d = realDist();
    fs.copyFileSync(path.join(d, 'data/art/aquila.webp'), path.join(d, 'data/art/ara.webp'));
    const f = checkArt(d, ROOT).join('\n');
    expect(f).toMatch(/ara\.webp/);
  });
  it('an excluded original (any of the 9 pinned hashes) is refused under an included name', () => {
    // The tracked tree has no excluded original; use the pinned hash of one by checking the logic with a stand-in pin.
    const d = realDist();
    const excluded = review.items.find((i) => !i.include).file;
    fs.writeFileSync(path.join(d, 'data/art/ara.webp'), 'stand-in');
    const pins = { review, hashes: { ...hashes, files: { ...hashes.files, [excluded]: sha('stand-in') } } };
    expect(checkArt(d, ROOT, pins).join('\n')).toMatch(/ara\.webp/);
    expect(checkImages(d, ROOT, pins).join('\n')).toMatch(/excluded illustration/);
  });
});

describe('checkFont', () => {
  it('passes when dist/fonts/Galmuri11.woff2 has the hash written in public/fonts/LICENSE.md', () => {
    const d = fakeDist();
    expect(checkFont(d, rootOf(d))).toEqual([]);
  });
  it('fails on other bytes, and when the font is missing', () => {
    const d = fakeDist({ 'fonts/Galmuri11.woff2': 'other' });
    expect(checkFont(d, rootOf(d)).join('\n')).toMatch(/Galmuri11/);
    const e = fakeDist({ 'fonts/Galmuri11.woff2': null });
    expect(checkFont(e, rootOf(e)).length).toBe(1);
  });
  it('the tracked font has the hash written in its LICENSE.md', () => {
    const lic = fs.readFileSync(path.join(ROOT, 'public/fonts/LICENSE.md'), 'utf8');
    const want = lic.match(/SHA-256:\s*`([0-9a-f]{64})`/)?.[1];
    expect(want).toBeTruthy();
    expect(sha(fs.readFileSync(path.join(ROOT, 'public/fonts/Galmuri11.woff2')))).toBe(want);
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
    [`http://${P172(16, 0, 1)}/`],
    [`ip ${P172(20, 3, 4)}`],
    [`${P172(31, 255, 255)}`],
    [`http://[::1]:8080/`],
    [`//::1/x`],
    [`host=[::1]`],
    [`x ::1 y`],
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
  it('does not flag 172 addresses outside 16-31, nor ::1 inside identifiers, selectors or longer groups', () => {
    expect(bad(`var a="${P172(15, 0, 1)}";var b="${P172(32, 0, 1)}";var c="${P172(0, 0, 1)}";`)).toBe('');
    expect(bad('a::1{color:red} var x=b::1; var y="fe80::1"; var z="2001:db8::1"; var w="::1a";')).toBe('');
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
    const d = fakeDist();
    expect(checkRelease(d, { root: rootOf(d), allowedUrls: allowed }).failures).toEqual([]);
  });
  it('collects every failure into one list', () => {
    const d = fakeDist({ 'data/art/orion.webp': 'w', 'assets/a.js': 'fetch("https://a.example/x");var p="' + USERS + 'x"' });
    const { failures } = checkRelease(d, { root: rootOf(d), allowedUrls: allowed });
    expect(failures.length).toBeGreaterThanOrEqual(3);
  });
});

describe.skipIf(!fs.existsSync(path.join(ROOT, 'dist/index.html')))('the real build (when dist exists)', () => {
  it('has no local or personal pattern, including the 172.16-31 range and the IPv6 loopback', () => {
    expect(checkLocalPatterns(path.join(ROOT, 'dist'))).toEqual([]);
  });
});

describe('symbolic links', () => {
  const linked = (name, target, type) => {
    const d = fakeDist();
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'check-release-link-'));
    made.push(out);
    fs.mkdirSync(path.join(out, 'folder'));
    fs.writeFileSync(path.join(out, 'folder/orion.webp'), ORION);
    fs.writeFileSync(path.join(out, 'orion.webp'), ORION);
    fs.symlinkSync(path.join(out, target), path.join(d, name), type);
    return d;
  };
  it('passes a dist without links', () => {
    expect(checkSymlinks(fakeDist())).toEqual([]);
  });
  it('fails on a link to a file, with its path', () => {
    const d = linked('data/art/orion.webp', 'orion.webp', 'file');
    expect(checkSymlinks(d).join('\n')).toContain('data/art/orion.webp');
    expect(checkRelease(d, { root: rootOf(d), allowedUrls: allowed }).failures.join('\n')).toContain('data/art/orion.webp');
  });
  it('fails on a link to a folder, with its path', () => {
    const d = linked('data/more', 'folder', 'dir');
    expect(checkSymlinks(d).join('\n')).toContain('data/more');
    expect(checkRelease(d, { root: rootOf(d), allowedUrls: allowed }).failures.join('\n')).toContain('data/more');
  });
  it('fails on a dangling link', () => {
    const d = fakeDist();
    fs.symlinkSync(path.join(d, 'nowhere'), path.join(d, 'dangling'));
    expect(checkSymlinks(d).join('\n')).toContain('dangling');
  });
});

describe('checkRelease runs every check (wiring)', () => {
  const run = (files) => {
    const d = fakeDist(files);
    return checkRelease(d, { root: rootOf(d), allowedUrls: allowed }).failures.join('\n');
  };
  it('checkImages: an excluded original planted elsewhere fails through checkRelease', () => {
    expect(run({ 'assets/planted.bin': ORION })).toMatch(/images: assets\/planted\.bin/);
  });
  it('checkFont: an altered font fails through checkRelease', () => {
    expect(run({ 'fonts/Galmuri11.woff2': 'altered' })).toMatch(/font: /);
  });
  it('checkArt: a wrong illustration fails through checkRelease', () => {
    expect(run({ 'data/art/ara.webp': ORION })).toMatch(/art: /);
  });
  it('a good dist has none', () => {
    expect(run({})).toBe('');
  });
});

describe('checkLicenses', () => {
  const file = (d) => path.join(d, OUTPUT_NAME);
  it('passes the file written by the tool', () => {
    const d = fakeDist();
    expect(checkLicenses(d, rootOf(d))).toEqual([]);
  });
  it('fails when the file is missing', () => {
    const d = fakeDist({ [OUTPUT_NAME]: null });
    expect(checkLicenses(d, rootOf(d)).join('\n')).toMatch(/THIRD-PARTY-LICENSES\.txt is missing/);
  });
  it('fails when a dependency is not named', () => {
    const d = fakeDist();
    const text = fs.readFileSync(file(d), 'utf8');
    fs.writeFileSync(file(d), text.slice(0, text.indexOf('\n' + '-'.repeat(72) + '\nastronomy-engine')));
    expect(checkLicenses(d, rootOf(d)).join('\n')).toMatch(/astronomy-engine 2\.0\.0/);
  });
  it('fails when the version is not the installed one', () => {
    const d = fakeDist();
    fs.writeFileSync(file(d), fs.readFileSync(file(d), 'utf8').replace('three 1.2.3', 'three 1.2.4'));
    expect(checkLicenses(d, rootOf(d)).join('\n')).toMatch(/three 1\.2\.3/);
  });
  it('fails when a licence text is altered by one character', () => {
    const d = fakeDist();
    fs.writeFileSync(file(d), fs.readFileSync(file(d), 'utf8').replace('Permission is hereby granted', 'Permission is hereby granted,'));
    expect(checkLicenses(d, rootOf(d)).join('\n')).toMatch(/three 1\.2\.3.*differs|differs.*three/);
  });
  it('fails when the installed package has no notice where the rule looks', () => {
    const d = fakeDist();
    fs.writeFileSync(path.join(rootOf(d), 'node_modules/three/LICENSE'), 'no notice here');
    expect(checkLicenses(d, rootOf(d)).join('\n')).toMatch(/Permission is hereby granted/);
  });
  it('fails for a dependency without a rule', () => {
    const d = fakeDist();
    fs.writeFileSync(path.join(rootOf(d), 'package.json'), JSON.stringify({ dependencies: { three: '1', 'new-lib': '1' } }));
    expect(checkLicenses(d, rootOf(d)).join('\n')).toMatch(/new-lib: no rule/);
  });
  it('checks every section of the written file for the four MIT parts on its own (not through the extractor)', () => {
    const full = FAKE_THREE;
    const cut = full.slice(0, full.indexOf('The above'));
    const text = renderLicenses([
      { name: 'three', version: '1.2.3', license: 'MIT', source: 'node_modules/three/LICENSE', text: full },
      { name: 'astronomy-engine', version: '2.0.0', license: 'MIT', source: 'node_modules/astronomy-engine/esm/astronomy.js', text: cut },
    ]);
    const problems = noticeSectionProblems(text);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/astronomy-engine 2\.0\.0.*"The above copyright notice.*"THE SOFTWARE IS PROVIDED"/);
    expect(noticeSectionProblems(renderLicenses([{ name: 'three', version: '1.2.3', license: 'MIT', source: 's', text: full }]))).toEqual([]);
    expect(noticeSectionProblems('no sections at all')).toEqual(['licences: dist/THIRD-PARTY-LICENSES.txt has no notice sections']);
  });
  it('fails when the written file holds a section without the four MIT parts, even if every installed notice is present', () => {
    const d = fakeDist();
    const extra = renderLicenses([{ name: 'extra', version: '1.0.0', license: 'MIT', source: 'node_modules/extra/LICENSE', text: 'Copyright (c) test\n' }]).slice(renderLicenses([]).length);
    fs.writeFileSync(file(d), fs.readFileSync(file(d), 'utf8') + extra);
    expect(checkLicenses(d, rootOf(d)).join('\n')).toMatch(/extra 1\.0\.0.*"Permission is hereby granted"/);
  });
  /** Changes the installed fake package, then rewrites the licences file from it as the build would: only the pins can tell. */
  function reinstall(d, file, edit) {
    const f = path.join(rootOf(d), 'node_modules', file);
    fs.writeFileSync(f, edit(fs.readFileSync(f, 'utf8')));
    fs.writeFileSync(path.join(d, OUTPUT_NAME), renderLicenses(collectNotices(rootOf(d))));
  }
  it('fails when a notice ends early, although the file matches the extraction and has the four MIT parts', () => {
    const d = fakeDist();
    reinstall(d, 'astronomy-engine/esm/astronomy.js', (t) => t.replace('    THE SOFTWARE IS PROVIDED "AS IS", test. THE\n', '    THE SOFTWARE IS PROVIDED\n'));
    expect(checkLicenses(d, rootOf(d)).join('\n')).toMatch(/astronomy-engine 2\.0\.0.*pinned SHA-256.*re-verify/);
  });
  it('fails when a notice is altered in the middle', () => {
    const d = fakeDist();
    reinstall(d, 'three/LICENSE', (t) => t.replace('free of charge', 'free of all charge'));
    const out = checkLicenses(d, rootOf(d)).join('\n');
    expect(out).toMatch(/three 1\.2\.3.*pinned SHA-256.*re-verify/);
    expect(out).not.toMatch(/astronomy-engine/);
  });
  it('fails when the installed version has no pin (a version bump), even with an unchanged notice', () => {
    const d = fakeDist();
    const pkg = path.join(rootOf(d), 'node_modules/astronomy-engine/package.json');
    fs.writeFileSync(pkg, JSON.stringify({ name: 'astronomy-engine', version: '2.0.1', license: 'MIT' }));
    fs.writeFileSync(path.join(d, OUTPUT_NAME), renderLicenses(collectNotices(rootOf(d))));
    expect(checkLicenses(d, rootOf(d)).join('\n')).toMatch(/astronomy-engine 2\.0\.1 is installed but the pin is for 2\.0\.0.*re-verify/);
  });
  it('fails when a dependency has no pin at all', () => {
    const d = fakeDist();
    fs.writeFileSync(path.join(rootOf(d), PINS_FILE), JSON.stringify({}));
    expect(checkLicenses(d, rootOf(d)).join('\n')).toMatch(/three: no pinned SHA-256.*re-verify/);
  });
  it('is part of checkRelease', () => {
    const d = fakeDist({ [OUTPUT_NAME]: null });
    expect(checkRelease(d, { root: rootOf(d), allowedUrls: allowed }).failures.join('\n')).toMatch(/licences: /);
  });
  it('has a rule for every real dependency, and the real installed notices are found', () => {
    const real = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).dependencies;
    for (const name of Object.keys(real)) expect(RULES[name]).toBeDefined();
    const notices = collectNotices(ROOT);
    expect(notices.map((n) => n.name).sort()).toEqual(Object.keys(real).sort());
    for (const n of notices) expect(n.text).toMatch(/Copyright/);
  });
});
