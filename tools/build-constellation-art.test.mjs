import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  ART_SOURCE,
  buildArt,
  hashChanges,
  planHashWrite,
  hygPositions,
  licenceText,
  parseWebpSize,
  sha256File,
  verifyHashes,
  writeArtDir,
} from './build-constellation-art.mjs';
import { parseCsv } from './build-stars.mjs';

const ROOT = new URL('../', import.meta.url);
const rootPath = (p) => path.join(ROOT.pathname, p);

// ---- fixed small inputs ----
const con = (iau, native, file, size, anchors) => ({
  id: `CON western ${iau}`,
  lines: [],
  iau,
  common_name: { english: native, native },
  ...(file ? { image: { file: `illustrations/${file}`, size, anchors } } : {}),
});
const A3 = (a, b, c) => [
  { pos: a, hip: 1 },
  { pos: b, hip: 2 },
  { pos: c, hip: 3 },
];
const smallIndex = () => ({
  constellations: [
    con('Aql', 'Aquila', 'aquila.webp', [512, 512], A3([100, 200], [256, 128], [500, 10])),
    con('Tra', 'Triangulum Australe', 'triangulum-australe.webp', [200, 100], A3([50, 25], [100, 50], [150, 75])),
    con('Ant', 'Antlia', 'antlia.webp', [256, 256], A3([0, 0], [256, 256], [128, 64])),
    con('Pup', 'Puppis', null),
  ],
});
const review = (items) => ({ reviewed: '2026-11-22', criterion: 'x', items });
const smallReview = () =>
  review([
    { file: 'aquila.webp', iau: 'Aql', include: true, reason: '' },
    { file: 'triangulum-australe.webp', iau: 'TrA', include: true, reason: '' },
    { file: 'antlia.webp', iau: 'Ant', include: false, reason: 'because', basis: 'other' },
  ]);
const HYG = [
  'id,hip,ra,dec,mag',
  '1,1,1.5,10.25,5',
  '2,2,2.000001,-20.5,5',
  '3,3,23.999999,89.5,5',
  '4,4,5,5,5',
].join('\n');
const smallPositions = () => hygPositions(HYG, new Set([1, 2, 3]));
const pixelOf = (file) => ({ 'aquila.webp': [1024, 256], 'triangulum-australe.webp': [200, 100], 'antlia.webp': [256, 256] })[file];
const opts = { total: 4, checked: '2026-11-22', pixelOf };

describe('buildArt with small fixed input', () => {
  it('u and v are pos divided by the index size, even when the real pixel size differs', () => {
    const out = buildArt(smallIndex(), smallReview(), smallPositions(), opts);
    const aql = out.items.find((i) => i.iau === 'Aql');
    expect(aql.pixel).toEqual([1024, 256]);
    expect(aql.anchors[0].u).toBeCloseTo(100 / 512, 12);
    expect(aql.anchors[0].v).toBeCloseTo(200 / 512, 12);
    expect(aql.anchors[2].u).toBeCloseTo(500 / 512, 12);
    expect(aql.anchors[2].v).toBeCloseTo(10 / 512, 12);
    const tra = out.items.find((i) => i.iau === 'TrA');
    expect(tra.anchors[1].u).toBeCloseTo(0.5, 12);
    expect(tra.anchors[2].v).toBeCloseTo(0.75, 12);
  });

  it('turns Tra into TrA', () => {
    const out = buildArt(smallIndex(), smallReview(), smallPositions(), opts);
    expect(out.items.map((i) => i.iau)).toContain('TrA');
    expect(JSON.stringify(out)).not.toMatch(/"Tra"/);
  });

  it('takes raDeg and decDeg from HYG ra x 15 and dec', () => {
    const out = buildArt(smallIndex(), smallReview(), smallPositions(), opts);
    const a = out.items.find((i) => i.iau === 'Aql').anchors;
    expect(a[0]).toMatchObject({ hip: 1, raDeg: 22.5, decDeg: 10.25 });
    expect(a[1].raDeg).toBeCloseTo(2.000001 * 15, 9);
    expect(a[1].decDeg).toBe(-20.5);
    expect(a[2].raDeg).toBeCloseTo(23.999999 * 15, 9);
  });

  it('fails when an anchor HIP is not in HYG', () => {
    const pos = hygPositions(HYG.replace('\n3,3,23.999999,89.5,5', ''), new Set([1, 2, 3]));
    expect(() => buildArt(smallIndex(), smallReview(), pos, opts)).toThrow(/HIP 3/);
  });

  it('fails when an illustration is missing from the review', () => {
    const r = smallReview();
    r.items.pop();
    expect(() => buildArt(smallIndex(), r, smallPositions(), opts)).toThrow(/antlia\.webp/);
  });

  it('fails when a review abbreviation is not one of the constellations', () => {
    const r = smallReview();
    r.items[0].iau = 'Zzz';
    expect(() => buildArt(smallIndex(), r, smallPositions(), opts)).toThrow(/Zzz/);
  });

  it('fails when the review names a file the index does not have', () => {
    const r = smallReview();
    r.items.push({ file: 'ghost.webp', iau: 'Pup', include: true, reason: '' });
    expect(() => buildArt(smallIndex(), r, smallPositions(), opts)).toThrow(/ghost\.webp/);
  });

  it('fails when the review abbreviation does not belong to the file', () => {
    const r = smallReview();
    r.items[0].iau = 'Ant';
    expect(() => buildArt(smallIndex(), r, smallPositions(), opts)).toThrow('Review says aquila.webp belongs to Ant, the index says Aql');
  });

  it('fails when an illustration has other than three anchors', () => {
    const idx = smallIndex();
    idx.constellations[0].image.anchors.pop();
    expect(() => buildArt(idx, smallReview(), smallPositions(), opts)).toThrow(/anchor/);
  });

  it('requires a basis on every excluded item', () => {
    const r = smallReview();
    delete r.items[2].basis;
    expect(() => buildArt(smallIndex(), r, smallPositions(), opts)).toThrow('Excluded Ant needs basis');
    r.items[2].basis = 'because';
    expect(() => buildArt(smallIndex(), r, smallPositions(), opts)).toThrow('Excluded Ant needs basis');
  });

  it('keeps excluded pictures out of items and records only iau and reason', () => {
    const out = buildArt(smallIndex(), smallReview(), smallPositions(), opts);
    expect(out.items.map((i) => i.iau)).toEqual(['Aql', 'TrA']);
    expect(out.excluded).toEqual([{ iau: 'Ant', reason: 'because' }]);
    expect(JSON.stringify(out)).not.toMatch(/antlia/);
    expect(out.noImage).toEqual(['Pup']);
  });

  it('only allows safe file names', () => {
    const idx = smallIndex();
    idx.constellations[0].image.file = 'illustrations/../Aquila.webp';
    const r = smallReview();
    r.items[0].file = '../Aquila.webp';
    expect(() => buildArt(idx, r, smallPositions(), opts)).toThrow(/file name/);
  });

  it('records source, licence statements quoted from the source, and the check date', () => {
    const out = buildArt(smallIndex(), smallReview(), smallPositions(), opts);
    expect(out.v).toBe(1);
    expect(out.source.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(out.source.checked).toBe('2026-11-22');
    expect(out.source.illustrations.statement).toEqual(['Illustrations by Johan Meuris.', 'Illustrations: Free Art License']);
    expect(out.source.alignment.author).toBe("Stellarium's team");
    expect(out.source.alignment.statement).toEqual(['Text and data: CC BY-SA']);
    expect(out.source.anchorPositions).toMatch(/HYG.*v4\.4.*[0-9a-f]{40}.*CC BY-SA 4\.0/);
    expect(JSON.stringify(out.source)).not.toMatch(/Free Art License \d|version 1/i);
  });
});

describe('parseWebpSize', () => {
  const riff = (chunk) => {
    const b = Buffer.alloc(12 + chunk.length);
    b.write('RIFF', 0, 'ascii');
    b.writeUInt32LE(4 + chunk.length, 4);
    b.write('WEBP', 8, 'ascii');
    chunk.copy(b, 12);
    return b;
  };
  it('reads a lossy VP8 header', () => {
    const c = Buffer.alloc(18 + 8);
    c.write('VP8 ', 0, 'ascii');
    c.writeUInt32LE(18, 4);
    c.set([0x9d, 0x01, 0x2a], 11);
    c.writeUInt16LE(300 | (1 << 14), 14); // scale bits are ignored
    c.writeUInt16LE(150, 16);
    expect(parseWebpSize(riff(c))).toEqual([300, 150]);
  });
  it('reads a lossless VP8L header', () => {
    const c = Buffer.alloc(14);
    c.write('VP8L', 0, 'ascii');
    c.writeUInt32LE(5, 4);
    c[8] = 0x2f;
    const bits = (400 - 1) | ((200 - 1) << 14);
    c.writeUInt32LE(bits >>> 0, 9);
    expect(parseWebpSize(riff(c))).toEqual([400, 200]);
  });
  it('reads an extended VP8X header', () => {
    const c = Buffer.alloc(18);
    c.write('VP8X', 0, 'ascii');
    c.writeUInt32LE(10, 4);
    c.writeUIntLE(1000 - 1, 12, 3);
    c.writeUIntLE(700 - 1, 15, 3);
    expect(parseWebpSize(riff(c))).toEqual([1000, 700]);
  });
  it('rejects things that are not webp', () => {
    expect(() => parseWebpSize(Buffer.from('not an image at all, really'))).toThrow(/WebP/);
  });
});

describe('writeArtDir', () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'art-test-'));
  it('leaves exactly the listed files and LICENSE.md, dropping anything from an earlier run', () => {
    const src = tmp();
    const out = path.join(tmp(), 'art');
    for (const n of ['a.webp', 'b.webp', 'c.webp']) fs.writeFileSync(path.join(src, n), n);
    writeArtDir({ srcDir: src, outDir: out, files: ['a.webp', 'b.webp', 'c.webp'], licence: 'L1' });
    expect(fs.readdirSync(out).sort()).toEqual(['LICENSE.md', 'a.webp', 'b.webp', 'c.webp']);
    fs.writeFileSync(path.join(out, 'stray.txt'), 'x');
    fs.mkdirSync(path.join(out, 'sub'));
    writeArtDir({ srcDir: src, outDir: out, files: ['a.webp', 'c.webp'], licence: 'L2' });
    expect(fs.readdirSync(out).sort()).toEqual(['LICENSE.md', 'a.webp', 'c.webp']);
    expect(fs.readFileSync(path.join(out, 'LICENSE.md'), 'utf8')).toBe('L2');
    expect(fs.readFileSync(path.join(out, 'c.webp'), 'utf8')).toBe('c.webp');
  });
});

describe('verifyHashes', () => {
  it('fails when a file to be copied has no pinned hash', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'art-hash-'));
    fs.writeFileSync(path.join(dir, 'a.webp'), 'aaa');
    const h = { files: { 'a.webp': crypto.createHash('sha256').update('aaa').digest('hex') } };
    expect(() => verifyHashes(dir, h, ['a.webp'])).not.toThrow();
    expect(() => verifyHashes(dir, h, ['a.webp', 'z.webp'])).toThrow('z.webp: no pinned hash');
  });

  it('passes when the files match and fails on a changed or missing file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'art-hash-'));
    fs.writeFileSync(path.join(dir, 'a.webp'), 'aaa');
    const good = { files: { 'a.webp': crypto.createHash('sha256').update('aaa').digest('hex') } };
    expect(() => verifyHashes(dir, good)).not.toThrow();
    fs.writeFileSync(path.join(dir, 'a.webp'), 'aab');
    expect(() => verifyHashes(dir, good)).toThrow(/a\.webp/);
    expect(() => verifyHashes(dir, { files: { ...good.files, 'b.webp': '0'.repeat(64) } })).toThrow(/b\.webp/);
  });
});

// ---- real data ----
const SRC = rootPath('data-src');
const have =
  fs.existsSync(path.join(SRC, 'stellarium-illustrations')) &&
  fs.existsSync(path.join(SRC, 'stellarium-western-index.json')) &&
  fs.existsSync(path.join(SRC, 'hyg_v44.csv.gz'));

describe.skipIf(!have)('generated constellation art matches the real sources', () => {
  const art = JSON.parse(fs.readFileSync(rootPath('public/data/constellation-art.v1.json'), 'utf8'));
  const reviewFile = JSON.parse(fs.readFileSync(rootPath('tools/constellation-art-review.json'), 'utf8'));
  const hashes = JSON.parse(fs.readFileSync(rootPath('tools/constellation-art-hashes.json'), 'utf8'));
  const artDir = rootPath('public/data/art');
  const srcDir = path.join(SRC, 'stellarium-illustrations');

  it('has 85 pictures in total, split between items and excluded', () => {
    expect(art.items.length + art.excluded.length).toBe(85);
    expect(art.items.length).toBe(reviewFile.items.filter((i) => i.include).length);
    expect(art.excluded.length).toBe(reviewFile.items.filter((i) => !i.include).length);
  });

  it('lists Pup, Ser and Vel as having no image', () => {
    expect([...art.noImage].sort()).toEqual(['Pup', 'Ser', 'Vel']);
  });

  it('has no abbreviation twice, and items and excluded do not overlap', () => {
    const all = [...art.items.map((i) => i.iau), ...art.excluded.map((e) => e.iau), ...art.noImage];
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBe(88);
  });

  it('never gives a file name for an excluded picture', () => {
    for (const e of art.excluded) expect(Object.keys(e).sort()).toEqual(['iau', 'reason']);
    const text = JSON.stringify(art);
    for (const r of reviewFile.items.filter((i) => !i.include)) expect(text).not.toContain(r.file);
  });

  it('item file names are safe and every item has three anchors with u, v in 0..1', () => {
    for (const it of art.items) {
      expect(it.file).toMatch(/^[a-z0-9_-]+\.webp$/);
      expect(it.anchors).toHaveLength(3);
      for (const a of it.anchors) {
        expect(a.u).toBeGreaterThanOrEqual(0);
        expect(a.u).toBeLessThanOrEqual(1);
        expect(a.v).toBeGreaterThanOrEqual(0);
        expect(a.v).toBeLessThanOrEqual(1);
      }
    }
  });

  it('copies are byte-identical to the originals (SHA-256)', () => {
    for (const it of art.items) {
      const a = sha256File(path.join(srcDir, it.file));
      expect(sha256File(path.join(artDir, it.file))).toBe(a);
      expect(a).toBe(hashes.files[it.file]);
    }
  });

  it('the hashes file covers all 85 originals and the originals match it', () => {
    expect(Object.keys(hashes.files)).toHaveLength(85);
    expect(() => verifyHashes(srcDir, hashes)).not.toThrow();
  });

  it('pixel equals the size read from the webp header', () => {
    for (const it of art.items) {
      expect(parseWebpSize(fs.readFileSync(path.join(artDir, it.file)))).toEqual(it.pixel);
    }
  });

  it('public/data/art holds exactly the item files plus LICENSE.md', () => {
    const names = fs.readdirSync(artDir).filter((n) => n.endsWith('.webp')).sort();
    expect(names).toEqual(art.items.map((i) => i.file).sort());
    expect(fs.readdirSync(artDir).filter((n) => !n.endsWith('.webp'))).toEqual(['LICENSE.md']);
  });

  it('anchor positions come from the HYG original, including HIP 91589', () => {
    const rows = parseCsv(zlib.gunzipSync(fs.readFileSync(path.join(SRC, 'hyg_v44.csv.gz'))).toString('utf8'));
    const head = rows[0];
    const iHip = head.indexOf('hip');
    const iRa = head.indexOf('ra');
    const iDec = head.indexOf('dec');
    const byHip = new Map();
    for (const line of rows.slice(1)) {
      const c = line;
      if (c[iHip]) byHip.set(Number(c[iHip]), c);
    }
    for (const it of art.items) {
      for (const a of it.anchors) {
        const c = byHip.get(a.hip);
        expect(a.raDeg).toBeCloseTo(Number(c[iRa]) * 15, 6);
        expect(a.decDeg).toBeCloseTo(Number(c[iDec]), 6);
      }
    }
    const tel = art.items.flatMap((i) => i.anchors).find((a) => a.hip === 91589);
    expect(tel.raDeg).toBeCloseTo(280.18, 2);
    expect(tel.decDeg).toBeCloseTo(-47.03, 2);
  });

  it('the file in the repository is what the tool builds now', () => {
    const out = buildArt(
      JSON.parse(fs.readFileSync(path.join(SRC, 'stellarium-western-index.json'), 'utf8')),
      reviewFile,
      hygPositions(
        zlib.gunzipSync(fs.readFileSync(path.join(SRC, 'hyg_v44.csv.gz'))).toString('utf8'),
        new Set(art.items.flatMap((i) => i.anchors.map((a) => a.hip))),
      ),
      { checked: art.source.checked, pixelOf: (f) => parseWebpSize(fs.readFileSync(path.join(srcDir, f))) },
    );
    expect(out).toEqual(art);
  });

  it('review basis counts are 7 criterion and 2 other, and LICENSE.md says so', () => {
    const out = reviewFile.items.filter((i) => !i.include);
    const nCrit = out.filter((i) => i.basis === 'criterion').length;
    const nOther = out.filter((i) => i.basis === 'other').length;
    expect([nCrit, nOther]).toEqual([7, 2]);
    expect(out.filter((i) => i.basis === undefined)).toHaveLength(0);
    expect(reviewFile.items.filter((i) => i.include && 'basis' in i)).toHaveLength(0);
    const t = fs.readFileSync(path.join(artDir, 'LICENSE.md'), 'utf8');
    expect(t).toContain(`${out.length} of the 85 illustrations are not included. ${nCrit} were left out under this criterion (Korean): ${reviewFile.criterion} ${nOther} were left out for other reasons recorded in the review file`);
    expect(t).toContain('pending a decision by the project owner.');
  });

  it('LICENSE.md is what licenceText writes and names no excluded file', () => {
    const t = fs.readFileSync(path.join(artDir, 'LICENSE.md'), 'utf8');
    expect(t).toBe(licenceText(art, reviewFile));
    for (const r of reviewFile.items.filter((i) => !i.include)) expect(t).not.toContain(r.file);
  });

  it('LICENSE.md quotes the source statements and states no licence version', () => {
    const t = fs.readFileSync(path.join(artDir, 'LICENSE.md'), 'utf8');
    expect(t).toContain('Illustrations by Johan Meuris.');
    expect(t).toContain('Illustrations: Free Art License');
    expect(t).toContain('Text and data: CC BY-SA');
    expect(t).toContain(art.source.commit);
  });
});

describe('hash regeneration is separate from validation', () => {
  it('hashChanges names changed, added and removed files', () => {
    const r = hashChanges({ 'a.webp': '1', 'b.webp': '2', 'c.webp': '3' }, { 'a.webp': '1', 'b.webp': 'X', 'd.webp': '4' });
    expect(r).toEqual({ changed: ['b.webp'], added: ['d.webp'], removed: ['c.webp'] });
  });
  it('reports nothing for identical pins', () => {
    expect(hashChanges({ 'a.webp': '1' }, { 'a.webp': '1' })).toEqual({ changed: [], added: [], removed: [] });
  });
});

describe('provenance of the two tool data files', () => {
  const read = (f) => JSON.parse(fs.readFileSync(rootPath(f), 'utf8'));
  const licence = fs.readFileSync(rootPath('public/data/art/LICENSE.md'), 'utf8');
  const art = read('public/data/constellation-art.v1.json');
  for (const f of ['tools/constellation-art-review.json', 'tools/constellation-art-hashes.json']) {
    it(`${f} has a source block with repository, commit, path, statements and the check date`, () => {
      const { source } = read(f);
      expect(source.repo).toBe('https://github.com/Stellarium/stellarium-skycultures');
      expect(source.commit).toBe('2d80ce70984c14bba7da2d31a0f9b27e292861c9');
      expect(source.path).toBe('western/illustrations');
      expect(source.checked).toBe('2026-11-22');
      expect(source.statements).toEqual(art.source.illustrations.statement);
      for (const q of source.statements) expect(licence).toContain(`"${q}"`);
    });
    it(`${f} states no Free Art License version`, () => {
      expect(JSON.stringify(read(f).source)).not.toMatch(/Free Art License\s*(?:v|version\s*)?\d/i);
    });
  }
  it('the hashes file keeps its commit and its source equals the tool constant', () => {
    const h = read('tools/constellation-art-hashes.json');
    expect(h.commit).toBe(h.source.commit);
    expect(h.source).toEqual(ART_SOURCE);
  });
  it('the review file says which fields are this project\'s own judgments', () => {
    const r = read('tools/constellation-art-review.json');
    expect(r.source.ownJudgments).toEqual(expect.arrayContaining(['criterion', 'items[].include', 'items[].reason', 'items[].basis', 'reviewed']));
  });
});

describe('planHashWrite: the gate of --hash', () => {
  const old = { commit: 'c1', files: { 'a.webp': '1', 'b.webp': '2' } };
  it('no change: writes nothing and succeeds, with or without the flag', () => {
    for (const confirmed of [false, true]) {
      const r = planHashWrite(old, { commit: 'c1', files: { ...old.files } }, confirmed);
      expect(r).toMatchObject({ write: false, ok: true, report: [] });
    }
  });
  it('a hash change without the flag: reported, not written, not ok', () => {
    const r = planHashWrite(old, { commit: 'c1', files: { 'a.webp': 'X', 'b.webp': '2' } }, false);
    expect(r.ok).toBe(false);
    expect(r.write).toBe(false);
    expect(r.report).toEqual(['changed: a.webp']);
  });
  it('a commit change without the flag: reported, not written, not ok', () => {
    const r = planHashWrite(old, { commit: 'c2', files: { ...old.files } }, false);
    expect(r.ok).toBe(false);
    expect(r.write).toBe(false);
    expect(r.report).toEqual(['commit: c1 -> c2']);
  });
  it('with the flag: a change is written and ok', () => {
    const r = planHashWrite(old, { commit: 'c2', files: { 'a.webp': 'X', 'b.webp': '2', 'c.webp': '3' } }, true);
    expect(r).toMatchObject({ write: true, ok: true });
    expect(r.report).toEqual(['commit: c1 -> c2', 'changed: a.webp', 'added: c.webp']);
  });
  it('the first pin (no existing file) is written', () => {
    expect(planHashWrite(null, { commit: 'c1', files: { 'a.webp': '1' } }, false)).toMatchObject({ write: true, ok: true });
  });
});
