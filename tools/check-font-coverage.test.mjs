import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { countHangulSyllables, extractStringChars, missingChars, readCmap, usedChars } from './check-font-coverage.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FONT = path.join(ROOT, 'public/fonts/Galmuri11.woff2');

const u16 = (n) => Buffer.from([(n >> 8) & 255, n & 255]);
const u32 = (n) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);

/** format 4: segments [start, end, delta] 모두 idRangeOffset 0, 끝에 0xFFFF 구간. glyphArray 구간은 따로. */
function format4(segs, glyphArraySeg) {
  const all = [...segs.map((s) => ({ ...s, ro: 0 })), ...(glyphArraySeg ? [{ ...glyphArraySeg, ro: 1 }] : []), { start: 0xffff, end: 0xffff, delta: 1, ro: 0 }];
  const n = all.length;
  const glyphIds = glyphArraySeg ? glyphArraySeg.ids : [];
  const parts = [u16(4), u16(0), u16(0), u16(n * 2), u16(0), u16(0), u16(0)];
  parts.push(...all.map((s) => u16(s.end)), u16(0), ...all.map((s) => u16(s.start)), ...all.map((s) => u16(s.delta & 0xffff)));
  // idRangeOffset: 해당 구간의 자리에서 glyphIdArray 첫 칸까지의 바이트 수.
  const gaIndex = all.findIndex((s) => s.ro === 1);
  parts.push(...all.map((s, i) => (s.ro === 1 ? u16((n - i) * 2) : u16(0))));
  void gaIndex;
  parts.push(...glyphIds.map((g) => u16(g)));
  const body = Buffer.concat(parts);
  body.writeUInt16BE(body.length, 2);
  return body;
}

function format12(groups) {
  const body = Buffer.concat([u16(12), u16(0), u32(16 + groups.length * 12), u32(0), u32(groups.length), ...groups.flatMap(([s, e, g]) => [u32(s), u32(e), u32(g)])]);
  return body;
}

function cmapTable(subtables) {
  const head = [u16(0), u16(subtables.length)];
  let off = 4 + subtables.length * 8;
  const recs = [];
  for (const { platform, encoding, data } of subtables) {
    recs.push(u16(platform), u16(encoding), u32(off));
    off += data.length;
  }
  return Buffer.concat([...head, ...recs, ...subtables.map((s) => s.data)]);
}

function fakeTtf(cmap) {
  const dir = Buffer.concat([u32(0x00010000), u16(1), u16(16), u16(0), u16(0), Buffer.from('cmap'), u32(0), u32(12 + 16), u32(cmap.length)]);
  return Buffer.concat([dir, cmap]);
}

function fakeWoff2(cmap) {
  const comp = zlib.brotliCompressSync(cmap);
  const dirEntry = Buffer.from([0x00, ...uintBase128(cmap.length)]); // flags: 표준 태그 0 = cmap, 변환 없음
  const header = Buffer.concat([Buffer.from('wOF2'), u32(0x00010000), u32(0), u16(1), u16(0), u32(0), u32(comp.length), Buffer.alloc(24)]);
  return Buffer.concat([header, dirEntry, comp]);
}
function uintBase128(n) {
  const out = [n & 0x7f];
  n >>= 7;
  while (n > 0) {
    out.unshift((n & 0x7f) | 0x80);
    n >>= 7;
  }
  return out;
}

const SAMPLE_CMAP = () =>
  cmapTable([
    { platform: 3, encoding: 1, data: format4([{ start: 0x41, end: 0x5a, delta: 1 }, { start: 0x30, end: 0x39, delta: 5 }], { start: 0x61, end: 0x63, delta: 0, ids: [7, 0, 9] }) },
    { platform: 3, encoding: 10, data: format12([[0xac00, 0xac02, 100], [0x1f600, 0x1f600, 200]]) },
  ]);

describe('readCmap', () => {
  it('reads format 4 (delta and glyphIdArray segments) and format 12 from a ttf', () => {
    const set = readCmap(fakeTtf(SAMPLE_CMAP()));
    expect(set.has(0x41)).toBe(true);
    expect(set.has(0x5a)).toBe(true);
    expect(set.has(0x5b)).toBe(false);
    expect(set.has(0x35)).toBe(true);
    expect(set.has(0x61)).toBe(true); // glyph 7
    expect(set.has(0x62)).toBe(false); // glyphIdArray 가 0 이면 글자가 없다
    expect(set.has(0x63)).toBe(true);
    expect(set.has(0xffff)).toBe(false);
    expect(set.has(0xac00)).toBe(true);
    expect(set.has(0xac02)).toBe(true);
    expect(set.has(0xac03)).toBe(false);
    expect(set.has(0x1f600)).toBe(true);
  });

  it('reads the same table from a woff2 container', () => {
    const set = readCmap(fakeWoff2(SAMPLE_CMAP()));
    expect([...set].sort((a, b) => a - b)).toEqual([...readCmap(fakeTtf(SAMPLE_CMAP()))].sort((a, b) => a - b));
  });

  it('throws on something that is not a font', () => {
    expect(() => readCmap(Buffer.from('not a font at all, really'))).toThrow();
  });
});

describe('extractStringChars', () => {
  it('takes string and template literals but not comments', () => {
    const src = "// 주석 한글\n/* 블록 주석 */ const a = '가나'; const b = \"다\"; const c = `라${x}마`;\nconst d = 'it\\u00e9';";
    const s = extractStringChars(src, 'ts');
    expect([...s].sort()).toEqual(['가', '나', '다', '라', '마', 'é', 'i', 't', 'x'].sort().filter((c) => c !== 'x'));
  });

  it('does not count control characters such as a \\u0001 separator', () => {
    expect(extractStringChars("const a = ['가', '나'].join('\\u0001');", 'ts').has('\u0001')).toBe(false);
  });

  it('handles an apostrophe inside a double-quoted string and nested templates', () => {
    const s = extractStringChars('const a = "그건 \'이거\'야"; const b = `a${`깊${1}이`}b`;', 'ts');
    expect(s.has('이')).toBe(true);
    expect(s.has('깊')).toBe(true);
    expect(s.has('거')).toBe(true);
  });
});

describe('usedChars and missingChars', () => {
  it('reads src strings (not tests, not __fixtures__), src json and the constellation names', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cov-'));
    fs.mkdirSync(path.join(root, 'src/__fixtures__'), { recursive: true });
    fs.mkdirSync(path.join(root, 'public/data'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src/a.ts'), "export const A = '하늘';");
    fs.writeFileSync(path.join(root, 'src/a.test.ts'), "export const T = '테스트';");
    fs.writeFileSync(path.join(root, 'src/__fixtures__/f.ts'), "export const F = '꾸밈';");
    fs.writeFileSync(path.join(root, 'src/d.json'), JSON.stringify({ n: '장소' }));
    fs.writeFileSync(path.join(root, 'public/data/constellations.v1.json'), JSON.stringify({ items: [{ nameKo: '별자리' }] }));
    const used = usedChars(root);
    for (const c of '하늘장소별자리') expect(used.has(c.codePointAt(0))).toBe(true);
    for (const c of '테스트꾸밈') expect(used.has(c.codePointAt(0))).toBe(false);
  });

  it('reports the characters the font lacks, sorted', () => {
    expect(missingChars(new Set([0x41]), new Map([[0x42, 'x'], [0x41, 'y'], [0x30, 'z']]))).toEqual([0x30, 0x42]);
  });

  it('counts Hangul syllables (U+AC00 to U+D7A3)', () => {
    expect(countHangulSyllables(new Set([0xac00, 0xac01, 0xd7a3, 0xd7a4, 0x41]))).toBe(3);
  });
});

describe('the bundled font (real cmap)', () => {
  const cmap = readCmap(fs.readFileSync(FONT));
  it('has 가, A and 0 and lacks the unused private-use character U+E0FF (checked in the real cmap)', () => {
    for (const c of ['가', 'A', '0']) expect(cmap.has(c.codePointAt(0))).toBe(true);
    expect(cmap.has(0xe0ff)).toBe(false);
  });
  it('lacks one pinned character found in the real cmap (U+1F680 rocket)', () => {
    expect(cmap.has(0x1f680)).toBe(false);
  });
});
