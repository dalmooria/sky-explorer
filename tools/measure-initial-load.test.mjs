import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { artTotal, DATA_MANIFEST, initialFiles, measureInitialLoad } from './measure-initial-load.mjs';

function fakeDist({ withArtJson = true } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dist-test-'));
  fs.mkdirSync(path.join(d, 'assets'));
  fs.mkdirSync(path.join(d, 'data/art'), { recursive: true });
  fs.writeFileSync(
    path.join(d, 'index.html'),
    '<html><link rel="stylesheet" href="./assets/a.css"><script type="module" src="./assets/a.js"></script></html>',
  );
  fs.writeFileSync(path.join(d, 'assets/a.css'), 'body{}');
  fs.writeFileSync(path.join(d, 'assets/a.js'), 'console.log(1)');
  for (const f of ['stars.v1.json', 'constellations.v1.json', 'milky-way.jpg']) fs.writeFileSync(path.join(d, 'data', f), 'x'.repeat(100));
  fs.mkdirSync(path.join(d, 'fonts'));
  fs.writeFileSync(path.join(d, 'fonts/Galmuri11.woff2'), 'f'.repeat(300));
  fs.writeFileSync(path.join(d, 'fonts/LICENSE.md'), 'licence');
  if (withArtJson) fs.writeFileSync(path.join(d, 'data/constellation-art.v1.json'), '{}');
  fs.writeFileSync(path.join(d, 'data/stars.LICENSE.md'), 'licence');
  fs.writeFileSync(path.join(d, 'data/art/LICENSE.md'), 'licence');
  fs.writeFileSync(path.join(d, 'data/art/one.webp'), 'w'.repeat(50));
  fs.writeFileSync(path.join(d, 'data/art/two.webp'), 'w'.repeat(70));
  return d;
}

describe('measureInitialLoad', () => {
  it('does not fail when dist/data holds a folder, and counts only the listed files', () => {
    const r = measureInitialLoad(fakeDist());
    expect(r.rows.map((x) => x[0]).sort()).toEqual([
      'assets/a.css',
      'assets/a.js',
      'data/constellation-art.v1.json',
      'data/constellations.v1.json',
      'data/milky-way.jpg',
      'data/stars.v1.json',
      'fonts/Galmuri11.woff2',
      'index.html',
    ]);
  });

  it('does not count THIRD-PARTY-LICENSES.txt (nothing requests it at start)', () => {
    const d = fakeDist();
    fs.writeFileSync(path.join(d, 'THIRD-PARTY-LICENSES.txt'), 'x'.repeat(5000));
    expect(measureInitialLoad(d).rows.map((x) => x[0])).not.toContain('THIRD-PARTY-LICENSES.txt');
  });

  it('reports the illustrations separately and keeps them out of the total', () => {
    const d = fakeDist();
    const r = measureInitialLoad(d);
    expect(r.art.count).toBe(2);
    expect(r.art.raw).toBe(120);
    expect(r.raw).toBe(r.rows.reduce((a, x) => a + x[1], 0));
    expect(artTotal(path.join(d, 'nowhere'))).toEqual({ count: 0, raw: 0, gz: 0 });
  });

  it('fails when a required manifest entry is missing', () => {
    expect(() => measureInitialLoad(fakeDist({ withArtJson: false }))).toThrow(/constellation-art\.v1\.json/);
  });

  it('accepts a missing entry that is not marked required', () => {
    const d = fakeDist();
    const m = [...DATA_MANIFEST, { file: 'assets/font.woff2', required: false }];
    expect(() => initialFiles(d, m)).not.toThrow();
    expect(initialFiles(d, m)).not.toContain(path.normalize('assets/font.woff2'));
  });

  it('lists the constellation art data as required', () => {
    expect(DATA_MANIFEST).toContainEqual({ file: 'data/constellation-art.v1.json', required: true });
    expect(DATA_MANIFEST).toContainEqual({ file: 'fonts/Galmuri11.woff2', required: true });
  });
});
