// Checks which characters the app uses that a font file lacks. Reads the font's cmap (formats 4 and 12) from a ttf or a woff2
// (the woff2 container is unpacked with node:zlib brotli; the font file itself is never changed). Used characters come from:
// string and template literals in src/**/*.ts (comments, *.test.ts and __fixtures__ left out), strings in src/**/*.json and in
// public/data/constellations.v1.json, and `content:` strings in src/**/*.css. A missing character is shown in the system font:
// it is reported, not a failure. Usage: node tools/check-font-coverage.mjs [font file] (default public/fonts/Galmuri11.woff2)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_FONT = 'public/fonts/Galmuri11.woff2';

// ---------- font ----------
// woff2 의 표준 태그 표(인덱스 0~62). 표 위치를 풀 때 변환 여부를 알기 위해 필요하다.
const WOFF2_TAGS = [
  'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx',
  'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix',
  'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak',
  'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill',
];

function cmapFromWoff2(buf) {
  const numTables = buf.readUInt16BE(12);
  const compLen = buf.readUInt32BE(20);
  let p = 48;
  const base128 = () => {
    let v = 0;
    for (let i = 0; i < 5; i += 1) {
      const b = buf[p++];
      v = v * 128 + (b & 0x7f);
      if (!(b & 0x80)) return v;
    }
    throw new Error('bad UIntBase128');
  };
  let streamPos = 0;
  let found = null;
  for (let i = 0; i < numTables; i += 1) {
    const flags = buf[p++];
    const idx = flags & 0x3f;
    let tag;
    if (idx === 63) {
      tag = buf.toString('latin1', p, p + 4);
      p += 4;
    } else tag = WOFF2_TAGS[idx];
    const version = (flags >> 6) & 3;
    const orig = base128();
    const transformed = tag === 'glyf' || tag === 'loca' ? version === 0 : version !== 0;
    const stored = transformed ? base128() : orig;
    if (tag === 'cmap') {
      if (transformed) throw new Error('cmap is transformed');
      found = { offset: streamPos, length: orig };
    }
    streamPos += stored;
  }
  if (!found) throw new Error('no cmap table');
  const data = zlib.brotliDecompressSync(buf.subarray(p, p + compLen));
  return data.subarray(found.offset, found.offset + found.length);
}

function cmapFromSfnt(buf) {
  const n = buf.readUInt16BE(4);
  for (let i = 0; i < n; i += 1) {
    const e = 12 + i * 16;
    if (buf.toString('latin1', e, e + 4) === 'cmap') {
      const off = buf.readUInt32BE(e + 8);
      return buf.subarray(off, off + buf.readUInt32BE(e + 12));
    }
  }
  throw new Error('no cmap table');
}

function readFormat4(t, set) {
  const segX2 = t.readUInt16BE(6);
  const n = segX2 / 2;
  const endAt = 14;
  const startAt = endAt + segX2 + 2;
  const deltaAt = startAt + segX2;
  const roAt = deltaAt + segX2;
  for (let i = 0; i < n; i += 1) {
    const end = t.readUInt16BE(endAt + i * 2);
    const start = t.readUInt16BE(startAt + i * 2);
    const delta = t.readUInt16BE(deltaAt + i * 2);
    const ro = t.readUInt16BE(roAt + i * 2);
    for (let c = start; c <= end; c += 1) {
      let g;
      if (ro === 0) g = (c + delta) & 0xffff;
      else {
        const at = roAt + i * 2 + ro + (c - start) * 2;
        if (at + 2 > t.length) continue;
        g = t.readUInt16BE(at);
        if (g !== 0) g = (g + delta) & 0xffff;
      }
      if (g !== 0) set.add(c);
    }
  }
}

function readFormat12(t, set) {
  const groups = t.readUInt32BE(12);
  for (let i = 0; i < groups; i += 1) {
    const at = 16 + i * 12;
    const start = t.readUInt32BE(at);
    const end = t.readUInt32BE(at + 4);
    const glyph = t.readUInt32BE(at + 8);
    for (let c = start; c <= end; c += 1) if (glyph + (c - start) !== 0) set.add(c);
  }
}

/** The set of code points a ttf or woff2 maps to a glyph other than .notdef (cmap formats 4 and 12). */
export function readCmap(buf) {
  const sig = buf.length >= 4 ? buf.toString('latin1', 0, 4) : '';
  let cmap;
  if (sig === 'wOF2') cmap = cmapFromWoff2(buf);
  else if (buf.length >= 12 && (buf.readUInt32BE(0) === 0x00010000 || sig === 'true' || sig === 'OTTO')) cmap = cmapFromSfnt(buf);
  else throw new Error('not a ttf or woff2 font');
  const set = new Set();
  const num = cmap.readUInt16BE(2);
  for (let i = 0; i < num; i += 1) {
    const off = cmap.readUInt32BE(4 + i * 8 + 4);
    const fmt = cmap.readUInt16BE(off);
    const t = cmap.subarray(off);
    if (fmt === 4) readFormat4(t, set);
    else if (fmt === 12) readFormat12(t, set);
  }
  return set;
}

export const countHangulSyllables = (set) => [...set].filter((c) => c >= 0xac00 && c <= 0xd7a3).length;

// ---------- used characters ----------
// 공백과 제어 문자(예: 문자열을 잇는 \u0001)는 화면에 그려지지 않으므로 세지 않는다.
const isWs = (ch) => /[\s\u0000-\u001f\u007f-\u009f]/u.test(ch);

function decodeEscape(s, i) {
  // s[i] 는 역슬래시 다음 글자. [글자 또는 '', 건너뛸 길이]를 돌려준다.
  const c = s[i];
  if (c === 'u') {
    if (s[i + 1] === '{') {
      const close = s.indexOf('}', i);
      return [String.fromCodePoint(parseInt(s.slice(i + 2, close), 16)), close - i + 1];
    }
    return [String.fromCharCode(parseInt(s.slice(i + 1, i + 5), 16)), 5];
  }
  if (c === 'x') return [String.fromCharCode(parseInt(s.slice(i + 1, i + 3), 16)), 3];
  if ('nrtbfv0\n'.includes(c)) return ['', 1];
  return [c, 1];
}

/** Characters inside string and template literals of TypeScript source (comments skipped). Returns a Set of characters. */
export function extractStringChars(src, kind = 'ts') {
  const out = new Set();
  if (kind === 'css') {
    for (const m of src.matchAll(/content:\s*(["'])((?:\\.|(?!\1).)*)\1/g)) for (const ch of m[2]) out.add(ch);
    return out;
  }
  let i = 0;
  const scanTemplate = () => {
    // src[i] 는 여는 ` 다음. 닫는 ` 까지 읽고 i 를 그 뒤로 옮긴다.
    while (i < src.length && src[i] !== '`') {
      if (src[i] === '\\') {
        const [ch, len] = decodeEscape(src, i + 1);
        if (ch && !isWs(ch)) out.add(ch);
        i += 1 + len;
      } else if (src[i] === '$' && src[i + 1] === '{') {
        i += 2;
        scanCode(true);
      } else {
        const cp = String.fromCodePoint(src.codePointAt(i));
        if (!isWs(cp)) out.add(cp);
        i += cp.length;
      }
    }
    i += 1;
  };
  const scanString = (q) => {
    while (i < src.length && src[i] !== q && src[i] !== '\n') {
      if (src[i] === '\\') {
        const [ch, len] = decodeEscape(src, i + 1);
        if (ch && !isWs(ch)) out.add(ch);
        i += 1 + len;
      } else {
        const cp = String.fromCodePoint(src.codePointAt(i));
        if (!isWs(cp)) out.add(cp);
        i += cp.length;
      }
    }
    i += 1;
  };
  function scanCode(inTemplate) {
    let depth = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === '/' && src[i + 1] === '/') {
        while (i < src.length && src[i] !== '\n') i += 1;
      } else if (c === '/' && src[i + 1] === '*') {
        const end = src.indexOf('*/', i + 2);
        i = end < 0 ? src.length : end + 2;
      } else if (c === "'" || c === '"') {
        i += 1;
        scanString(c);
      } else if (c === '`') {
        i += 1;
        scanTemplate();
      } else if (c === '{') {
        depth += 1;
        i += 1;
      } else if (c === '}') {
        i += 1;
        if (inTemplate && depth === 0) return;
        depth -= 1;
      } else i += 1;
    }
  }
  scanCode(false);
  return out;
}

function walkJsonStrings(v, add) {
  if (typeof v === 'string') for (const ch of v) add(ch);
  else if (Array.isArray(v)) for (const x of v) walkJsonStrings(x, add);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) walkJsonStrings(x, add);
}

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === '__fixtures__' || e.name === 'node_modules') continue;
      out.push(...walk(p));
    } else if (e.isFile()) out.push(p);
  }
  return out.sort();
}

/** Map of code point -> first file that uses it, for every non-space character of the app's own text. */
export function usedChars(root = ROOT) {
  const used = new Map();
  const rel = (p) => path.relative(root, p).split(path.sep).join('/');
  const addAll = (chars, file) => {
    for (const ch of chars) {
      if (isWs(ch)) continue;
      const cp = ch.codePointAt(0);
      if (!used.has(cp)) used.set(cp, file);
    }
  };
  for (const p of walk(path.join(root, 'src'))) {
    const r = rel(p);
    if (r.endsWith('.test.ts')) continue;
    if (r.endsWith('.ts')) addAll(extractStringChars(fs.readFileSync(p, 'utf8'), 'ts'), r);
    else if (r.endsWith('.css')) addAll(extractStringChars(fs.readFileSync(p, 'utf8'), 'css'), r);
    else if (r.endsWith('.json')) walkJsonStrings(JSON.parse(fs.readFileSync(p, 'utf8')), (ch) => addAll([ch], r));
  }
  const names = path.join(root, 'public/data/constellations.v1.json');
  if (fs.existsSync(names)) walkJsonStrings(JSON.parse(fs.readFileSync(names, 'utf8')), (ch) => addAll([ch], rel(names)));
  return used;
}

/** Code points of `used` (a Map or Set) that the font set lacks, ascending. */
export function missingChars(fontSet, used) {
  return [...used.keys?.() ?? used].filter((c) => !fontSet.has(c)).sort((a, b) => a - b);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const file = path.resolve(ROOT, process.argv[2] ?? DEFAULT_FONT);
  let cmap;
  try {
    cmap = readCmap(fs.readFileSync(file));
  } catch (e) {
    console.error(`${path.basename(file)}: ${e.message}`);
    process.exit(1);
  }
  const used = usedChars();
  const missing = missingChars(cmap, used);
  console.log(`${path.basename(file)}: ${cmap.size} code points, ${countHangulSyllables(cmap)} Hangul syllables`);
  console.log(`app uses ${used.size} distinct characters; ${missing.length} missing (shown in the system font)`);
  for (const c of missing) console.log(`  U+${c.toString(16).toUpperCase().padStart(4, '0')} ${String.fromCodePoint(c)}  (${used.get(c)})`);
}
