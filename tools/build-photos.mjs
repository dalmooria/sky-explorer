// Puts the real photographs of the "실제 사진 보기" screen into public/data/photos/ and writes their list:
//   public/data/photos/<target id>.webp   resized (long side at most 1280 px) and converted with cwebp
//   public/data/photos/epsilon-lyrae.jpg  the downloaded bytes, unchanged (CC BY-SA 4.0: nothing is adapted)
//   public/data/photos/LICENSE.md         source, credit and licence of each file; only what the source records say
//   src/photos/photos.generated.json      the list the app imports (pixels, description, credit, licence, addresses)
//   ATTRIBUTION.md                        the rows between the "photos:start" and "photos:end" markers
// Inputs kept in data-src/ (not committed; see data-src/README.md):
//   nasa-photos/SOURCES.md, nasa-photos/downloaded.json and the 7 NASA originals,
//   other-photos/SOURCES.md, other-photos/downloaded-other.json and the 8 other originals used here.
// Credits are read from the tables of the two SOURCES.md files, cell for cell (never retyped here).
// Every original must have the size and SHA-256 recorded in downloaded*.json and pinned in tools/photo-hashes.json.
// The SHA-256 of every output file is pinned in tools/photo-hashes.json too: an output that differs (for example after a cwebp
// upgrade) stops the build unless --pin is given.
// Needs cwebp (libwebp) on PATH. No npm dependency.
// Usage:
//   node tools/build-photos.mjs          build from data-src, verifying the originals and the pinned outputs
//   node tools/build-photos.mjs --pin    build and rewrite tools/photo-hashes.json (only after looking at the new files)
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseWebpSize } from './build-constellation-art.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'data-src');
const OUT_DIR = path.join(ROOT, 'public/data/photos');
const OUT_JSON = path.join(ROOT, 'src/photos/photos.generated.json');
const HASHES_FILE = path.join(ROOT, 'tools/photo-hashes.json');
const ATTRIBUTION_FILE = path.join(ROOT, 'ATTRIBUTION.md');

export const FETCHED = '2026-11-28';
export const MAX_SIDE = 1280;
export const QUALITY = 80;
export const START_MARK = '<!-- photos:start (tools/build-photos.mjs 가 이 표시 사이를 다시 쓴다) -->';
export const END_MARK = '<!-- photos:end -->';

/** The terms pages named in the two SOURCES.md files (the build checks that each address is written there). */
export const NASA_GUIDELINES = 'https://www.nasa.gov/nasa-brand-center/images-and-media/';
export const NASA_GUIDELINES_NAME = 'NASA Images and Media Usage Guidelines';
export const NOIRLAB_TERMS = 'https://noirlab.edu/public/copyright/';

/** One photo per target. descKo: the line shown under the photo (from the feature brief, 2026-11-28). copy: ship the original bytes. */
export const PHOTOS = [
  { targetId: 'orion-nebula', folder: 'nasa-photos', file: 'orion-nebula.jpg', descKo: '우주 망원경 스피처(적외선)와 허블이 찍은 것을 합친 사진이야.' },
  { targetId: 'ring-nebula', folder: 'nasa-photos', file: 'ring-nebula.jpg', descKo: '허블 우주 망원경과 땅 위 망원경(적외선)의 사진을 합친 거야.' },
  { targetId: 'lagoon-nebula', folder: 'nasa-photos', file: 'lagoon-nebula.jpg', descKo: '허블 우주 망원경이 찍은 성운의 가운데 부분이야.' },
  { targetId: 'carina-nebula', folder: 'nasa-photos', file: 'carina-nebula.jpg', descKo: '제임스 웹 우주 망원경이 적외선으로 찍은 성운의 한쪽 끝이야.' },
  { targetId: 'pleiades', folder: 'nasa-photos', file: 'pleiades.jpg', descKo: '우주 망원경 스피처가 적외선으로 찍었어. 눈으로 보는 색과 달라.' },
  { targetId: 'omega-centauri', folder: 'nasa-photos', file: 'omega-centauri.jpg', descKo: '우주 망원경 WISE가 적외선으로 찍었어. 눈으로 보는 색과 달라.' },
  { targetId: '47-tucanae', folder: 'nasa-photos', file: '47-tucanae.jpg', descKo: '허블 우주 망원경이 찍은 성단의 가운데 부분이야.' },
  { targetId: 'm13', folder: 'other-photos', file: 'm13.jpg', descKo: '천문대의 큰 망원경으로 찍은 사진이야.' },
  { targetId: 'hyades', folder: 'other-photos', file: 'hyades.jpg', descKo: '하늘 전체를 찍어 둔 사진(Digitized Sky Survey 2)으로 만든 거야.' },
  { targetId: 'beehive', folder: 'other-photos', file: 'beehive.jpg', descKo: '천문대에서 찍은 사진이야.' },
  { targetId: 'double-cluster', folder: 'other-photos', file: 'double-cluster.jpg', descKo: '천문대에서 찍은 사진이야.' },
  { targetId: 'jewel-box', folder: 'other-photos', file: 'jewel-box.jpg', descKo: '천문대에서 찍은 사진이야.' },
  { targetId: 'albireo', folder: 'other-photos', file: 'albireo.jpg', descKo: '지름 0.4m 망원경으로 찍은 사진이야.' },
  { targetId: 'mizar', folder: 'other-photos', file: 'mizar.png', descKo: '별지기가 망원경으로 찍은 사진이야.' },
  { targetId: 'epsilon-lyrae', folder: 'other-photos', file: 'epsilon-lyrae.jpg', descKo: '별지기가 망원경으로 찍은 사진이야.', copy: true },
];

/** The three values of "바꾼 것". */
export const CHANGE = { resized: '크기를 줄이고 WebP로 바꿈', converted: 'WebP로 바꿈', none: '바꾸지 않음' };

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// ---------- reading the source records ----------

/** The markdown tables of a text: [{ header: string[], rows: string[][] }]. Cells are trimmed; nothing else is changed. */
export function parseTables(md) {
  const tables = [];
  let cur = null;
  for (const line of md.split('\n')) {
    if (!line.startsWith('|')) {
      cur = null;
      continue;
    }
    const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    if (!cur) {
      cur = { header: cells, rows: [] };
      tables.push(cur);
    } else if (cells.every((c) => /^:?-+:?$/.test(c))) {
      continue;
    } else {
      cur.rows.push(cells);
    }
  }
  return tables;
}

/** The row of `file` in the table that has the columns 파일 and 크레딧, as { column name: cell }. Throws unless exactly one. */
export function sourceRow(md, file) {
  const found = [];
  for (const t of parseTables(md)) {
    const iFile = t.header.indexOf('파일');
    if (iFile < 0 || !t.header.some((h) => h.startsWith('크레딧'))) continue;
    for (const r of t.rows) if (r[iFile] === file) found.push(Object.fromEntries(t.header.map((h, i) => [h, r[i]])));
  }
  if (found.length !== 1) throw new Error(`SOURCES.md: expected one row for ${file}, found ${found.length}`);
  return found[0];
}

const cellStarting = (row, prefix) => {
  const key = Object.keys(row).find((k) => k.startsWith(prefix));
  if (key === undefined || !row[key]) throw new Error(`SOURCES.md: no ${prefix} cell`);
  return row[key];
};

/** Quoted statements of the terms, from the SOURCES.md texts: NASA's bullet quotes and the NOIRLab quote. */
export function termQuotes(nasaMd, otherMd) {
  const nasa = [...nasaMd.matchAll(/^- "(.+)"$/gm)].map((m) => m[1]);
  const noirLine = otherMd.split('\n').find((l) => l.startsWith('**NOIRLab**'));
  const noirlab = noirLine ? [...noirLine.matchAll(/"([^"]+)"/g)].map((m) => m[1]) : [];
  if (nasa.length === 0) throw new Error('nasa-photos/SOURCES.md: no quoted statement of the NASA guidelines');
  if (noirlab.length === 0) throw new Error('other-photos/SOURCES.md: no quoted statement of the NOIRLab terms');
  return { nasa, noirlab };
}

// ---------- pixels ----------

/** [width, height] of a JPEG from its first SOF marker. */
export function parseJpegSize(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('Not a JPEG file');
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) throw new Error('JPEG: marker expected');
    const marker = buf[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    const len = buf.readUInt16BE(i + 2);
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) return [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)];
    i += 2 + len;
  }
  throw new Error('JPEG: no SOF marker');
}

/** [width, height] of a PNG from its IHDR chunk. */
export function parsePngSize(buf) {
  if (buf.length < 24 || buf[0] !== 0x89 || buf.toString('latin1', 1, 4) !== 'PNG' || buf.toString('latin1', 12, 16) !== 'IHDR') throw new Error('Not a PNG file');
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

export function imageSize(name, buf) {
  const ext = path.extname(name).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return parseJpegSize(buf);
  if (ext === '.png') return parsePngSize(buf);
  if (ext === '.webp') return parseWebpSize(buf);
  throw new Error(`Unknown image type ${name}`);
}

/** cwebp arguments that make the long side MAX_SIDE; none when it is already that or smaller. */
export function resizeArgs(width, height, max = MAX_SIDE) {
  if (Math.max(width, height) <= max) return [];
  return width >= height ? ['-resize', String(max), '0'] : ['-resize', '0', String(max)];
}

export function changeOf(photo, width, height, max = MAX_SIDE) {
  if (photo.copy) return CHANGE.none;
  return Math.max(width, height) > max ? CHANGE.resized : CHANGE.converted;
}

/** The output file name: <target id>.webp, or the original extension for a file shipped unchanged. */
export const outName = (photo) => (photo.copy ? `${photo.targetId}${path.extname(photo.file).toLowerCase()}` : `${photo.targetId}.webp`);

// ---------- one item of the list ----------

/**
 * Pure: the source facts of one photo, from its SOURCES.md text, its downloaded*.json entry and the other entries of that json
 * (the address of a Creative Commons licence comes from a record that states it, never typed here).
 */
export function sourceFacts(photo, md, meta, otherMetas = []) {
  const row = sourceRow(md, photo.file);
  const credit = cellStarting(row, '크레딧');
  if (meta.file !== photo.file) throw new Error(`${photo.targetId}: downloaded json names ${meta.file}, expected ${photo.file}`);
  if (photo.folder === 'nasa-photos') {
    if (!md.includes(NASA_GUIDELINES) || !md.includes('Images and Media Usage Guidelines')) throw new Error('nasa-photos/SOURCES.md does not name the NASA guidelines page');
    return { credit, licence: NASA_GUIDELINES_NAME, licenceUrl: NASA_GUIDELINES, termsUrl: null, sourceName: 'NASA Image and Video Library', sourceId: meta.nasa_id, pageUrl: meta.page };
  }
  const licence = cellStarting(row, '조건');
  if (meta.source === 'noirlab') {
    if (!md.includes(NOIRLAB_TERMS)) throw new Error('other-photos/SOURCES.md does not name the NOIRLab terms page');
    const cc = otherMetas.find((m) => m.license === licence && typeof m.license_url === 'string');
    if (!cc) throw new Error(`${photo.targetId}: no record states the address of ${licence}`);
    return { credit, licence, licenceUrl: cc.license_url, termsUrl: NOIRLAB_TERMS, sourceName: 'NOIRLab', sourceId: meta.id, pageUrl: meta.page };
  }
  if (meta.source === 'wikimedia-commons') {
    if (meta.license !== licence) throw new Error(`${photo.targetId}: SOURCES.md says ${licence}, the file page says ${meta.license}`);
    return { credit, licence, licenceUrl: meta.license_url, termsUrl: null, sourceName: 'Wikimedia Commons', sourceId: meta.title, pageUrl: meta.page };
  }
  throw new Error(`${photo.targetId}: unknown source ${meta.source}`);
}

/** Pure: the item of the list from the facts and the pixel sizes. */
export function photoItem(photo, facts, { original, output, bytes }) {
  return {
    targetId: photo.targetId,
    file: outName(photo),
    width: output[0],
    height: output[1],
    bytes,
    descKo: photo.descKo,
    credit: facts.credit,
    licence: facts.licence,
    licenceUrl: facts.licenceUrl,
    termsUrl: facts.termsUrl,
    sourceName: facts.sourceName,
    sourceId: facts.sourceId,
    pageUrl: facts.pageUrl,
    fetched: FETCHED,
    changeKo: changeOf(photo, original[0], original[1]),
    originalFile: photo.file,
    originalWidth: original[0],
    originalHeight: original[1],
  };
}

export function manifest(items, cwebpVersion) {
  return {
    v: 1,
    checked: FETCHED,
    source: {
      tool: 'tools/build-photos.mjs',
      originals: 'data-src/nasa-photos and data-src/other-photos (SOURCES.md, downloaded.json, downloaded-other.json)',
      converter: `cwebp ${cwebpVersion}, -q ${QUALITY}, long side at most ${MAX_SIDE} px`,
      fetched: FETCHED,
    },
    items,
  };
}

// ---------- texts ----------

const num = (n) => n.toLocaleString('en-US');

/** "바꾼 것" with the details, for ATTRIBUTION.md. A file shipped unchanged starts with "없음" (as the other rows do). */
export function changeDetail(item, cwebpVersion) {
  const orig = `원본 \`${item.originalFile}\` ${num(item.originalWidth)} × ${num(item.originalHeight)}`;
  if (item.changeKo === CHANGE.none) return `없음. ${CHANGE.none}(받은 파일을 바이트 그대로 복사)`;
  if (item.changeKo === CHANGE.resized) return `${item.changeKo} (${orig}, 긴 변을 ${num(MAX_SIDE)}픽셀로 줄임, cwebp ${cwebpVersion} 품질 ${QUALITY})`;
  return `${item.changeKo} (${orig}, 크기는 그대로, cwebp ${cwebpVersion} 품질 ${QUALITY})`;
}

/** The licence cell: name and address. The app's sources screen shows the same text (src/attribution/sources.ts). */
export const licenceCell = (item) => `${item.licence} (${item.licenceUrl})`;

/** The source cell: where it was downloaded, its id there and the page address (and the site's terms page). */
export function sourceCell(item) {
  const terms = item.termsUrl ? ` (사이트의 사용 조건: ${item.termsUrl})` : '';
  return `${item.sourceName} \`${item.sourceId}\`: ${item.pageUrl}${terms}`;
}

/** The ATTRIBUTION.md section between the markers (markers included). nameOf: target id -> Korean name. */
export function attributionSection(m, quotes, nameOf, cwebpVersion) {
  const q = (list) => list.map((t) => `"${t}"`).join(' / ');
  const rows = m.items.map((it) =>
    [
      `<!-- id: photo-${it.targetId} --> 실제 사진: ${nameOf(it.targetId)} (\`public/data/photos/${it.file}\`, ${num(it.width)} × ${num(it.height)}, ${num(it.bytes)}바이트)`,
      it.credit,
      licenceCell(it),
      sourceCell(it),
      changeDetail(it, cwebpVersion),
      it.fetched,
    ].join(' | '),
  );
  return [
    START_MARK,
    '',
    `"실제 사진 보기" 화면의 사진 ${m.items.length}장(\`public/data/photos/\`, 사용 조건 정리는 \`public/data/photos/LICENSE.md\`). ${FETCHED}에 받았다. 크레딧은 받을 때 자료 페이지에서 옮겨 적어 둔 기록(\`SOURCES.md\`)의 글자 그대로 옮겼다(줄이거나 고치거나 번역하지 않았다). NASA, ESA, NOIRLab의 로고는 쓰지 않는다. 이 사진들을 실은 것은 이 기관들이나 찍은 사람이 이 앱을 보증한다는 뜻이 아니다. 파일의 SHA-256은 \`tools/photo-hashes.json\`에 있다.`,
    '',
    '사용 조건의 요지(받은 날에 조건 페이지에서 읽고 따옴표로 옮겨 둔 원문만 인용한다):',
    '',
    `- ${NASA_GUIDELINES_NAME} (${NASA_GUIDELINES}): ${q(quotes.nasa)}`,
    `- NOIRLab (${NOIRLAB_TERMS}): ${q(quotes.noirlab)}`,
    '- 위키미디어 공용: 파일마다 조건이 다르다. 아래 표의 조건과 주소는 각 파일 페이지의 기계 판독 정보에서 읽은 것이다. 저작자의 "Own work"는 올린 사람이 스스로 밝힌 것이다.',
    '',
    '| 자료 | 저작자 | 사용 조건 | 원본 위치 | 수정 내용 | 확인일 |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows.map((r) => `| ${r} |`),
    '',
    END_MARK,
  ].join('\n');
}

/** Replace the section between the markers in the ATTRIBUTION.md text. Throws when the markers are missing. */
export function replaceSection(text, section) {
  const a = text.indexOf(START_MARK);
  const b = text.indexOf(END_MARK);
  if (a < 0 || b < a) throw new Error('ATTRIBUTION.md has no photos:start / photos:end markers');
  return text.slice(0, a) + section + text.slice(b + END_MARK.length);
}

/** The text of public/data/photos/LICENSE.md. Only facts from the source records and this repository. */
export function licenceText(m, quotes, cwebpVersion) {
  const out = [
    '# Real photographs: sources and licences',
    '',
    `- Downloaded on ${FETCHED}. Credits are copied character for character from the download notes (\`SOURCES.md\`), which recorded the credit of each source page when the file was downloaded.`,
    `- ${m.items.filter((i) => i.changeKo !== CHANGE.none).length} files were converted to WebP with cwebp ${cwebpVersion} (quality ${QUALITY}); those with a long side over ${MAX_SIDE} px were resized to ${MAX_SIDE} px. ${m.items.filter((i) => i.changeKo === CHANGE.none).length} file is the downloaded file, byte for byte. The SHA-256 of every file here is in \`tools/photo-hashes.json\`.`,
    '- No logo of NASA, ESA or NOIRLab is used. Showing these photographs does not mean that these organisations or the photographers endorse this app.',
    '- The licence texts are not copied here. Each licence is named with its address.',
    `- ${NASA_GUIDELINES_NAME}, ${NASA_GUIDELINES} (quoted): ${quotes.nasa.map((t) => `"${t}"`).join(' / ')}`,
    `- NOIRLab terms, ${NOIRLAB_TERMS} (quoted): ${quotes.noirlab.map((t) => `"${t}"`).join(' / ')}`,
    '- Wikimedia Commons: each file has its own licence, read from the file page.',
    '',
  ];
  for (const it of m.items) {
    const change = it.changeKo === CHANGE.resized ? `resized from ${it.originalWidth} × ${it.originalHeight} and converted to WebP` : it.changeKo === CHANGE.converted ? `converted to WebP (size unchanged, ${it.originalWidth} × ${it.originalHeight})` : 'none (the downloaded file, byte for byte)';
    out.push(
      `## ${it.file}`,
      '',
      `- Target: \`${it.targetId}\``,
      `- Source: ${it.sourceName}, \`${it.sourceId}\`, ${it.pageUrl}`,
      `- Credit: ${it.credit}`,
      `- Licence: ${it.licence}, ${it.licenceUrl}${it.termsUrl ? ` (site terms: ${it.termsUrl})` : ''}`,
      `- Changes: ${change} (Korean: ${it.changeKo})`,
      `- Pixels: ${it.width} × ${it.height}, ${it.bytes} bytes`,
      '',
    );
  }
  return out.join('\n');
}

// ---------- pins ----------

/** What would change in the pins: [line] (empty when nothing changes). */
export function pinChanges(old, next) {
  if (!old) return [];
  const out = [];
  for (const key of ['originals', 'files']) {
    const a = old[key] ?? {};
    const b = next[key];
    for (const n of Object.keys(b)) if (!(n in a)) out.push(`${key}: added ${n}`);
      else if (a[n] !== b[n]) out.push(`${key}: changed ${n}`);
    for (const n of Object.keys(a)) if (!(n in b)) out.push(`${key}: removed ${n}`);
  }
  if (old.tool?.cwebp !== next.tool.cwebp) out.push(`cwebp: ${old.tool?.cwebp} -> ${next.tool.cwebp}`);
  return out;
}

// ---------- the build ----------

/** The cwebp version on PATH. Stops with an instruction when cwebp is missing. */
export function cwebpVersion(run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' })) {
  let out;
  try {
    out = run('cwebp', ['-version']);
  } catch {
    throw new Error('cwebp was not found on PATH. Install libwebp (for example `brew install webp` or `apt install webp`) and run this again.');
  }
  return String(out).split('\n')[0].trim();
}

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function build(pin) {
  const version = cwebpVersion();
  const mds = { 'nasa-photos': fs.readFileSync(path.join(SRC_DIR, 'nasa-photos/SOURCES.md'), 'utf8'), 'other-photos': fs.readFileSync(path.join(SRC_DIR, 'other-photos/SOURCES.md'), 'utf8') };
  const metas = { 'nasa-photos': readJson(path.join(SRC_DIR, 'nasa-photos/downloaded.json')), 'other-photos': readJson(path.join(SRC_DIR, 'other-photos/downloaded-other.json')) };
  const quotes = termQuotes(mds['nasa-photos'], mds['other-photos']);
  const old = fs.existsSync(HASHES_FILE) ? readJson(HASHES_FILE) : null;

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'build-photos-'));
  try {
    const items = [];
    const originals = {};
    const files = {};
    for (const photo of PHOTOS) {
      const meta = metas[photo.folder][photo.targetId];
      if (!meta) throw new Error(`${photo.targetId}: not in the downloaded json of ${photo.folder}`);
      const src = path.join(SRC_DIR, photo.folder, photo.file);
      const buf = fs.readFileSync(src);
      const h = sha256(buf);
      if (buf.length !== meta.bytes || h !== meta.sha256) throw new Error(`${photo.folder}/${photo.file}: size or SHA-256 differs from the downloaded json`);
      if (old?.originals?.[photo.file] && old.originals[photo.file] !== h) throw new Error(`${photo.folder}/${photo.file}: SHA-256 differs from tools/photo-hashes.json`);
      originals[photo.file] = h;
      const facts = sourceFacts(photo, mds[photo.folder], meta, Object.values(metas[photo.folder]));
      const original = imageSize(photo.file, buf);
      const out = path.join(tmp, outName(photo));
      if (photo.copy) fs.copyFileSync(src, out);
      else execFileSync('cwebp', ['-quiet', '-q', String(QUALITY), '-metadata', 'none', ...resizeArgs(original[0], original[1]), src, '-o', out]);
      const ob = fs.readFileSync(out);
      files[outName(photo)] = sha256(ob);
      items.push(photoItem(photo, facts, { original, output: imageSize(out, ob), bytes: ob.length }));
    }
    const next = { tool: { cwebp: version, quality: QUALITY, maxSide: MAX_SIDE }, originals, files };
    const changes = pinChanges(old, next);
    for (const c of changes) console.log(`  ${c}`);
    if (changes.length && !pin) throw new Error(`${changes.length} pin change(s); nothing written. Look at the new files, then run again with --pin.`);

    const m = manifest(items, version);
    const names = Object.fromEntries(readJson(path.join(ROOT, 'src/targets/targets.generated.json')).targets.map((t) => [t.id, t.nameKo]));
    const nameOf = (id) => {
      if (!names[id]) throw new Error(`unknown target ${id}`);
      return names[id];
    };
    fs.mkdirSync(OUT_DIR, { recursive: true });
    for (const n of fs.readdirSync(OUT_DIR)) fs.rmSync(path.join(OUT_DIR, n), { recursive: true, force: true });
    for (const n of Object.keys(files)) fs.copyFileSync(path.join(tmp, n), path.join(OUT_DIR, n));
    fs.writeFileSync(path.join(OUT_DIR, 'LICENSE.md'), licenceText(m, quotes, version));
    fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
    fs.writeFileSync(OUT_JSON, JSON.stringify(m, null, 1) + '\n');
    if (!old || pin) fs.writeFileSync(HASHES_FILE, JSON.stringify(next, null, 1) + '\n');
    const attribution = fs.readFileSync(ATTRIBUTION_FILE, 'utf8');
    if (attribution.includes(START_MARK)) fs.writeFileSync(ATTRIBUTION_FILE, replaceSection(attribution, attributionSection(m, quotes, nameOf, version)));
    else console.log('ATTRIBUTION.md has no photos markers; its section was not written');
    const total = items.reduce((a, i) => a + i.bytes, 0);
    console.log(`${items.length} photos, ${total} bytes -> ${path.relative(ROOT, OUT_DIR)}, ${path.relative(ROOT, OUT_JSON)}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    build(process.argv.includes('--pin'));
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
