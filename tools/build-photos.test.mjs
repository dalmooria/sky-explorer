// tools/build-photos.mjs: the pure parts with small made-up inputs, and the tracked outputs (public/data/photos, the list, the pins)
// without data-src or cwebp. When data-src is present, the credits of the list are compared with the SOURCES.md tables.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  attributionSection,
  CHANGE,
  changeDetail,
  changeOf,
  cwebpVersion,
  END_MARK,
  imageSize,
  licenceCell,
  licenceText,
  outName,
  parseJpegSize,
  parsePngSize,
  parseTables,
  PHOTOS,
  photoItem,
  pinChanges,
  replaceSection,
  resizeArgs,
  sourceCell,
  sourceFacts,
  sourceRow,
  START_MARK,
  termQuotes,
} from './build-photos.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// ---- made-up source records (not the real credits) ----
const NASA_MD = [
  '# test',
  'NASA "Images and Media Usage Guidelines"(https://www.nasa.gov/nasa-brand-center/images-and-media/, read):',
  '',
  '- "Quote one ... here."',
  '- "Quote two."',
  '- not a quote',
  '',
  '| 대상 | 파일 | NASA ID | 제목 | 크레딧(자료 페이지에 적힌 그대로) | 빛 |',
  '|---|---|---|---|---|---|',
  "| A | a.jpg | ID-A | Title | Agency/Lab, P.Q. O'Name (Univ) | x |",
  '| B | b.jpg | ID-B | Title | Other | y |',
].join('\n');
const OTHER_MD = [
  '**NOIRLab** (https://noirlab.edu/public/copyright/): "licensed under a test licence ... visible." more text.',
  '',
  '| 대상 | 파일 | 받은 곳 | 제목 | 크레딧(페이지에 적힌 그대로) | 조건 |',
  '|---|---|---|---|---|---|',
  '| C | c.jpg | NOIRLab `id-c` | T | Lab/ORG/X | CC BY 4.0 |',
  '| D | d.png | 공용 `File:D.png` | T | Someone (Own work) | CC0 |',
].join('\n');
const metaC = { file: 'c.jpg', source: 'noirlab', id: 'id-c', page: 'https://noirlab.edu/public/images/id-c/', credit: 'Lab/ ORG /X', license: 'CC BY 4.0 (site terms)' };
const metaD = { file: 'd.png', source: 'wikimedia-commons', title: 'File:D.png', page: 'https://commons.wikimedia.org/wiki/File:D.png', license: 'CC0', license_url: 'http://example.org/cc0' };
const metaE = { file: 'e.jpg', source: 'wikimedia-commons', license: 'CC BY 4.0', license_url: 'https://example.org/by4' };

describe('reading the SOURCES.md tables', () => {
  it('parseTables keeps every cell as written, header separate, separator dropped', () => {
    const t = parseTables(NASA_MD);
    expect(t).toHaveLength(1);
    expect(t[0].header[4]).toBe('크레딧(자료 페이지에 적힌 그대로)');
    expect(t[0].rows[0][4]).toBe("Agency/Lab, P.Q. O'Name (Univ)");
    expect(t[0].rows).toHaveLength(2);
  });
  it('sourceRow finds exactly one row by file name and throws otherwise', () => {
    expect(sourceRow(NASA_MD, 'b.jpg')['NASA ID']).toBe('ID-B');
    expect(() => sourceRow(NASA_MD, 'z.jpg')).toThrow(/one row/);
    expect(() => sourceRow(`${NASA_MD}\n\n${NASA_MD}`, 'a.jpg')).toThrow(/found 2/);
  });
  it('termQuotes takes the NASA bullet quotes and the NOIRLab quote verbatim', () => {
    expect(termQuotes(NASA_MD, OTHER_MD)).toEqual({ nasa: ['Quote one ... here.', 'Quote two.'], noirlab: ['licensed under a test licence ... visible.'] });
    expect(() => termQuotes('none', OTHER_MD)).toThrow(/NASA/);
    expect(() => termQuotes(NASA_MD, 'none')).toThrow(/NOIRLab/);
  });
});

describe('sourceFacts: the credit is the SOURCES.md cell, never the json field', () => {
  it('NASA: credit from the table, the guidelines as licence, the page from the json', () => {
    const f = sourceFacts({ targetId: 'a', folder: 'nasa-photos', file: 'a.jpg' }, NASA_MD, { file: 'a.jpg', nasa_id: 'ID-A', page: 'https://images.nasa.gov/details/ID-A' });
    expect(f).toEqual({
      credit: "Agency/Lab, P.Q. O'Name (Univ)",
      licence: 'NASA Images and Media Usage Guidelines',
      licenceUrl: 'https://www.nasa.gov/nasa-brand-center/images-and-media/',
      termsUrl: null,
      sourceName: 'NASA Image and Video Library',
      sourceId: 'ID-A',
      pageUrl: 'https://images.nasa.gov/details/ID-A',
    });
  });
  it('NOIRLab: the table credit (not the json spelling), the table licence, its address from a record that states it, the terms page', () => {
    const f = sourceFacts({ targetId: 'c', folder: 'other-photos', file: 'c.jpg' }, OTHER_MD, metaC, [metaC, metaD, metaE]);
    expect(f.credit).toBe('Lab/ORG/X');
    expect(f.licence).toBe('CC BY 4.0');
    expect(f.licenceUrl).toBe('https://example.org/by4');
    expect(f.termsUrl).toBe('https://noirlab.edu/public/copyright/');
    expect(f.pageUrl).toBe(metaC.page);
  });
  it('NOIRLab: stops when no record states the licence address', () => {
    expect(() => sourceFacts({ targetId: 'c', folder: 'other-photos', file: 'c.jpg' }, OTHER_MD, metaC, [metaC])).toThrow(/address/);
  });
  it('Commons: the licence must agree with the file page; the address is the file page record', () => {
    const f = sourceFacts({ targetId: 'd', folder: 'other-photos', file: 'd.png' }, OTHER_MD, metaD, [metaD]);
    expect(f).toMatchObject({ credit: 'Someone (Own work)', licence: 'CC0', licenceUrl: 'http://example.org/cc0', sourceId: 'File:D.png' });
    expect(() => sourceFacts({ targetId: 'd', folder: 'other-photos', file: 'd.png' }, OTHER_MD, { ...metaD, license: 'CC BY 4.0' }, [])).toThrow(/says/);
  });
  it('stops when the json names another file', () => {
    expect(() => sourceFacts({ targetId: 'a', folder: 'nasa-photos', file: 'a.jpg' }, NASA_MD, { file: 'b.jpg' })).toThrow(/names/);
  });
});

describe('pixels and changes', () => {
  it('resizeArgs: only when the long side is over 1280, along the long side', () => {
    expect(resizeArgs(1280, 1280)).toEqual([]);
    expect(resizeArgs(904, 600)).toEqual([]);
    expect(resizeArgs(1920, 1879)).toEqual(['-resize', '1280', '0']);
    expect(resizeArgs(1000, 2000)).toEqual(['-resize', '0', '1280']);
  });
  it('changeOf: resized, converted only, or unchanged', () => {
    expect(changeOf({}, 1920, 1080)).toBe('크기를 줄이고 WebP로 바꿈');
    expect(changeOf({}, 1280, 747)).toBe('WebP로 바꿈');
    expect(changeOf({ copy: true }, 904, 600)).toBe('바꾸지 않음');
  });
  it('outName: <target>.webp, the original extension when copied', () => {
    expect(outName({ targetId: 'm13', file: 'm13.jpg' })).toBe('m13.webp');
    expect(outName({ targetId: 'epsilon-lyrae', file: 'epsilon-lyrae.jpg', copy: true })).toBe('epsilon-lyrae.jpg');
  });
  it('reads JPEG and PNG sizes from their headers', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0x02, 0x58, 0x03, 0x88, 3, 0, 0, 0]);
    expect(parseJpegSize(jpeg)).toEqual([904, 600]);
    const png = Buffer.alloc(24);
    png[0] = 0x89;
    png.write('PNG', 1, 'latin1');
    png.write('IHDR', 12, 'latin1');
    png.writeUInt32BE(1920, 16);
    png.writeUInt32BE(1746, 20);
    expect(parsePngSize(png)).toEqual([1920, 1746]);
    expect(() => parseJpegSize(Buffer.from('nope'))).toThrow();
  });
  it('cwebpVersion stops with an install hint when cwebp is missing', () => {
    expect(cwebpVersion(() => '1.6.0\nlibsharpyuv: 0.4.2\n')).toBe('1.6.0');
    expect(() =>
      cwebpVersion(() => {
        throw new Error('ENOENT');
      }),
    ).toThrow(/install libwebp/i);
  });
});

describe('pins', () => {
  const next = { tool: { cwebp: '1.6.0' }, originals: { 'a.jpg': '1' }, files: { 'a.webp': '2' } };
  it('nothing changes: no lines; the first pin: no lines', () => {
    expect(pinChanges(next, next)).toEqual([]);
    expect(pinChanges(null, next)).toEqual([]);
  });
  it('reports changed, added and removed hashes and a new cwebp', () => {
    const old = { tool: { cwebp: '1.5.0' }, originals: { 'a.jpg': '1', 'gone.jpg': '3' }, files: { 'a.webp': 'x' } };
    expect(pinChanges(old, { ...next, originals: { ...next.originals, 'new.jpg': '4' } })).toEqual(['originals: added new.jpg', 'originals: removed gone.jpg', 'files: changed a.webp', 'cwebp: 1.5.0 -> 1.6.0']);
  });
});

describe('texts', () => {
  const item = photoItem(
    { targetId: 'c', file: 'c.jpg', descKo: '설명이야.' },
    { credit: 'Lab/ORG/X', licence: 'CC BY 4.0', licenceUrl: 'https://example.org/by4', termsUrl: 'https://noirlab.edu/public/copyright/', sourceName: 'NOIRLab', sourceId: 'id-c', pageUrl: 'https://noirlab.edu/public/images/id-c/' },
    { original: [2960, 2002], output: [1280, 866], bytes: 1234 },
  );
  it('photoItem carries every field the app and the documents use', () => {
    expect(item).toEqual({
      targetId: 'c', file: 'c.webp', width: 1280, height: 866, bytes: 1234, descKo: '설명이야.', credit: 'Lab/ORG/X', licence: 'CC BY 4.0',
      licenceUrl: 'https://example.org/by4', termsUrl: 'https://noirlab.edu/public/copyright/', sourceName: 'NOIRLab', sourceId: 'id-c',
      pageUrl: 'https://noirlab.edu/public/images/id-c/', fetched: '2026-11-28', changeKo: '크기를 줄이고 WebP로 바꿈', originalFile: 'c.jpg', originalWidth: 2960, originalHeight: 2002,
    });
  });
  it('the ATTRIBUTION rows have the six columns of the main table, the id, the credit cell as is, and "없음" first for an unchanged file', () => {
    const m = { items: [item, { ...item, targetId: 'e', file: 'e.jpg', changeKo: CHANGE.none }] };
    const s = attributionSection(m, { nasa: ['q1'], noirlab: ['q2'] }, (id) => `이름${id}`, '1.6.0');
    expect(s.startsWith(START_MARK)).toBe(true);
    expect(s.endsWith(END_MARK)).toBe(true);
    const rows = s.split('\n').filter((l) => l.startsWith('| <!-- id: photo-'));
    expect(rows).toHaveLength(2);
    const cells = rows[0].replace(/^\| /, '').replace(/ \|$/, '').split(' | ');
    expect(cells).toHaveLength(6);
    expect(cells[0]).toContain('<!-- id: photo-c --> 실제 사진: 이름c');
    expect(cells[1]).toBe('Lab/ORG/X');
    expect(cells[2]).toBe(licenceCell(item));
    expect(cells[3]).toBe(sourceCell(item));
    expect(cells[4]).toBe(changeDetail(item, '1.6.0'));
    expect(cells[5]).toBe('2026-11-28');
    expect(rows[1].split(' | ')[4]).toMatch(/^없음/);
    expect(s).toContain('"q1"');
    expect(s).toContain('"q2"');
  });
  it('replaceSection swaps only the text between the markers and needs them', () => {
    expect(replaceSection(`a\n${START_MARK}\nold\n${END_MARK}\nb`, 'NEW')).toBe('a\nNEW\nb');
    expect(() => replaceSection('no markers', 'x')).toThrow(/markers/);
  });
  it('LICENSE.md names the licence and its address, quotes only the given statements, and carries the date', () => {
    const t = licenceText({ items: [item] }, { nasa: ['q1'], noirlab: ['q2'] }, '1.6.0');
    expect(t).toContain('- Credit: Lab/ORG/X');
    expect(t).toContain('CC BY 4.0, https://example.org/by4');
    expect(t).toContain('"q1"');
    expect(t).toMatch(/2026-11-28/);
  });
});

describe('the photo list (PHOTOS)', () => {
  const targets = JSON.parse(read('src/targets/targets.generated.json')).targets;
  it('15 photos, one per target, all real targets; jewel-box-hubble is not used; only epsilon-lyrae is copied', () => {
    expect(PHOTOS).toHaveLength(15);
    expect(new Set(PHOTOS.map((p) => p.targetId)).size).toBe(15);
    for (const p of PHOTOS) expect(targets.some((t) => t.id === p.targetId), p.targetId).toBe(true);
    expect(PHOTOS.some((p) => p.file.includes('hubble'))).toBe(false);
    expect(PHOTOS.filter((p) => p.copy).map((p) => p.targetId)).toEqual(['epsilon-lyrae']);
    for (const id of ['almach', 'acrux', 'moon', 'saturn', 'andromeda']) expect(PHOTOS.some((p) => p.targetId === id)).toBe(false);
  });
});

describe('the tracked outputs, without data-src or cwebp', () => {
  const list = JSON.parse(read('src/photos/photos.generated.json'));
  const pins = JSON.parse(read('tools/photo-hashes.json'));
  const dir = path.join(ROOT, 'public/data/photos');
  it('the list has the 15 photos in PHOTOS order, with a source and a date', () => {
    expect(list.items.map((i) => i.targetId)).toEqual(PHOTOS.map((p) => p.targetId));
    expect(list.checked).toBe('2026-11-28');
    expect(list.source.tool).toBe('tools/build-photos.mjs');
  });
  it('public/data/photos holds exactly the listed files and LICENSE.md, each with its pinned SHA-256', () => {
    expect(fs.readdirSync(dir).sort()).toEqual([...list.items.map((i) => i.file), 'LICENSE.md'].sort());
    expect(Object.keys(pins.files).sort()).toEqual(list.items.map((i) => i.file).sort());
    for (const i of list.items) expect(sha(fs.readFileSync(path.join(dir, i.file))), i.file).toBe(pins.files[i.file]);
  });
  it('pixels and bytes in the list are those of the files; no side is over 1280 except an unchanged file; WebP unless unchanged', () => {
    for (const i of list.items) {
      const buf = fs.readFileSync(path.join(dir, i.file));
      expect(imageSize(i.file, buf), i.file).toEqual([i.width, i.height]);
      expect(buf.length).toBe(i.bytes);
      if (i.changeKo === CHANGE.none) {
        expect(sha(buf)).toBe(pins.originals[i.originalFile]); // the downloaded bytes
      } else {
        expect(i.file.endsWith('.webp')).toBe(true);
        expect(Math.max(i.width, i.height)).toBeLessThanOrEqual(1280);
        expect(i.changeKo).toBe(Math.max(i.originalWidth, i.originalHeight) > 1280 ? CHANGE.resized : CHANGE.converted);
        if (i.changeKo === CHANGE.converted) expect([i.width, i.height]).toEqual([i.originalWidth, i.originalHeight]);
      }
    }
  });
  it('every NASA credit names NASA; every item has a credit, a licence with its address and a page address', () => {
    for (const i of list.items) {
      expect(i.credit.trim()).not.toBe('');
      expect(i.licenceUrl).toMatch(/^https?:\/\//);
      expect(i.pageUrl).toMatch(/^https:\/\//);
      if (i.sourceName.startsWith('NASA')) expect(i.credit).toContain('NASA');
    }
  });
  it('the 15 files together are at most 2 MiB', () => {
    expect(list.items.reduce((a, i) => a + i.bytes, 0)).toBeLessThanOrEqual(2 * 1024 * 1024);
  });
});

const srcDir = path.join(ROOT, 'data-src');
describe.skipIf(!fs.existsSync(path.join(srcDir, 'nasa-photos/SOURCES.md')) || !fs.existsSync(path.join(srcDir, 'other-photos/SOURCES.md')))('with data-src: the list agrees with the source records', () => {
  const list = JSON.parse(read('src/photos/photos.generated.json'));
  const md = { 'nasa-photos': fs.readFileSync(path.join(srcDir, 'nasa-photos/SOURCES.md'), 'utf8'), 'other-photos': fs.readFileSync(path.join(srcDir, 'other-photos/SOURCES.md'), 'utf8') };
  it.each(PHOTOS.map((p) => [p.targetId, p]))('%s: credit equals its SOURCES.md cell character for character', (id, p) => {
    const row = sourceRow(md[p.folder], p.file);
    const credit = row[Object.keys(row).find((k) => k.startsWith('크레딧'))];
    expect(list.items.find((i) => i.targetId === id).credit).toBe(credit);
  });
});
