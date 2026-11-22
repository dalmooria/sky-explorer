// Puts the Stellarium constellation illustrations (original files, never edited) and their
// alignment data into public/data/:
//   public/data/art/<name>.webp        byte-identical copies of the illustrations that passed the review
//   public/data/art/LICENSE.md         what the source files say, nothing more
//   public/data/constellation-art.v1.json
// Inputs kept in data-src/ (not committed; see data-src/README.md):
//   stellarium-western-index.json, stellarium-western-description.md, hyg_v44.csv.gz,
//   stellarium-illustrations/*.webp (85 files)
// The review (which pictures ship) is tools/constellation-art-review.json.
// The SHA-256 of all 85 originals is pinned in tools/constellation-art-hashes.json.
// Usage:
//   node tools/build-constellation-art.mjs           build from data-src, verifying the pinned hashes
//   node tools/build-constellation-art.mjs --fetch   download the originals from the pinned commit first
//   node tools/build-constellation-art.mjs --hash    prints what would change (hashes, files, pinned commit): nothing changes -> writes nothing, exit 0; something changes -> writes nothing, exit 1
//   node tools/build-constellation-art.mjs --hash --i-verified-upstream   rewrite the pins (only after checking the files against the pinned upstream commit)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { officialIau, STELLARIUM_SHA } from './build-constellations.mjs';
import { HYG_COMMIT, HYG_SHA256, parseCsv } from './build-stars.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'data-src');
const ART_SRC_DIR = path.join(SRC_DIR, 'stellarium-illustrations');
const OUT_DIR = path.join(ROOT, 'public/data/art');
const OUT_JSON = path.join(ROOT, 'public/data/constellation-art.v1.json');
const REVIEW_FILE = path.join(ROOT, 'tools/constellation-art-review.json');
const HASHES_FILE = path.join(ROOT, 'tools/constellation-art-hashes.json');

export const CHECKED = '2026-11-22';
/** Provenance written into tools/constellation-art-hashes.json (statements quoted from western/description.md of the pinned commit). */
export const ART_SOURCE = {
  repo: 'https://github.com/Stellarium/stellarium-skycultures',
  commit: STELLARIUM_SHA,
  path: 'western/illustrations',
  statements: ['Illustrations by Johan Meuris.', 'Illustrations: Free Art License'],
  checked: CHECKED,
};
export const REPO = 'https://github.com/Stellarium/stellarium-skycultures';
const USER_AGENT = 'sky-explorer-data-fetch/1.0 (static web app data build)';
const ILLUSTRATIONS_URL = `https://raw.githubusercontent.com/Stellarium/stellarium-skycultures/${STELLARIUM_SHA}/western/illustrations`;
const FILE_NAME = /^[a-z0-9_-]+\.webp$/;

// Files at the repository root and in western/ at the pinned commit, listed through the
// GitHub API on 2026-11-22. None of them states a version of the Free Art License.
export const ROOT_FILES = [
  '.gitignore',
  'LICENSE-AGPL-3.0.txt',
  'README.md',
  'common_names.tab',
  'common_names_refs.tab',
  'translate_po.py',
  'update_po.py',
  'utils.py',
];
export const WESTERN_FILES = ['description.md', 'illustrations', 'index.json', 'po'];

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
export const sha256File = (file) => sha256(fs.readFileSync(file));

/** [width, height] in pixels from a WebP header (VP8 lossy, VP8L lossless, VP8X extended). */
export function parseWebpSize(buf) {
  if (buf.length < 16 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
    throw new Error('Not a WebP file (no RIFF/WEBP header)');
  }
  const kind = buf.toString('ascii', 12, 16);
  if (kind === 'VP8 ') {
    if (buf.length < 30) throw new Error('WebP VP8: truncated header');
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) throw new Error('WebP VP8: start code not found');
    return [buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff];
  }
  if (kind === 'VP8L') {
    if (buf.length < 25) throw new Error('WebP VP8L: truncated header');
    if (buf[20] !== 0x2f) throw new Error('WebP VP8L: signature not found');
    const bits = buf.readUInt32LE(21);
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  }
  if (kind === 'VP8X') {
    if (buf.length < 30) throw new Error('WebP VP8X: truncated header');
    return [buf.readUIntLE(24, 3) + 1, buf.readUIntLE(27, 3) + 1];
  }
  throw new Error(`WebP: unknown chunk ${JSON.stringify(kind)}`);
}

/** Map hip -> { raHours, decDeg } from the HYG csv text (columns `hip`, `ra` in hours, `dec` in degrees). */
export function hygPositions(csvText, wantedHips) {
  const [header, ...body] = parseCsv(csvText);
  const iHip = header.indexOf('hip');
  const iRa = header.indexOf('ra');
  const iDec = header.indexOf('dec');
  if (iHip < 0 || iRa < 0 || iDec < 0) throw new Error('HYG csv lacks hip, ra or dec column');
  const out = new Map();
  for (const row of body) {
    const hip = Number(row[iHip]);
    if (!Number.isInteger(hip) || !wantedHips.has(hip)) continue;
    out.set(hip, { raHours: Number(row[iRa]), decDeg: Number(row[iDec]) });
  }
  return out;
}

const round7 = (x) => Math.round(x * 1e7) / 1e7;

/**
 * Pure: index + review + HYG positions -> the alignment data.
 * @param opts.total expected number of constellations (88)
 * @param opts.pixelOf (file) => [w, h] real pixel size of the original file
 */
export function buildArt(index, review, positions, opts) {
  const { pixelOf, checked = CHECKED, total = 88 } = opts;
  const cons = index.constellations.map((c) => ({ c, iau: officialIau(c) }));
  const iaus = new Set(cons.map((x) => x.iau));
  if (cons.length !== total || iaus.size !== total) {
    throw new Error(`Expected ${total} distinct constellations, got ${cons.length}/${iaus.size}`);
  }

  const reviewByFile = new Map();
  for (const r of review.items) {
    if (!iaus.has(r.iau)) throw new Error(`Review abbreviation ${r.iau} is not one of the ${total} constellations`);
    if (reviewByFile.has(r.file)) throw new Error(`Review lists ${r.file} twice`);
    reviewByFile.set(r.file, r);
  }

  const items = [];
  const excluded = [];
  const noImage = [];
  const seenFiles = new Set();
  for (const { c, iau } of cons) {
    if (!c.image) {
      noImage.push(iau);
      continue;
    }
    const file = c.image.file.replace(/^illustrations\//, '');
    if (!FILE_NAME.test(file)) throw new Error(`Unsafe file name ${JSON.stringify(file)} for ${iau}`);
    const r = reviewByFile.get(file);
    if (!r) throw new Error(`Illustration ${file} (${iau}) is not in the review`);
    if (r.iau !== iau) throw new Error(`Review says ${file} belongs to ${r.iau}, the index says ${iau}`);
    seenFiles.add(file);
    if (!r.include) {
      if (typeof r.reason !== 'string' || !r.reason.trim()) throw new Error(`Excluded ${iau} has no reason`);
      if (r.basis !== 'criterion' && r.basis !== 'other') throw new Error(`Excluded ${iau} needs basis "criterion" or "other" in the review`);
      excluded.push({ iau, reason: r.reason });
      continue;
    }
    const { size, anchors } = c.image;
    if (!Array.isArray(anchors) || anchors.length !== 3) throw new Error(`${iau}: expected 3 anchors, got ${anchors?.length}`);
    if (!Array.isArray(size) || !(size[0] > 0) || !(size[1] > 0)) throw new Error(`${iau}: bad size ${JSON.stringify(size)}`);
    items.push({
      iau,
      file,
      pixel: pixelOf(file),
      anchors: anchors.map((a) => {
        const p = positions.get(a.hip);
        if (!p) throw new Error(`${iau}: HIP ${a.hip} is not in the HYG data`);
        return { u: a.pos[0] / size[0], v: a.pos[1] / size[1], hip: a.hip, raDeg: round7(p.raHours * 15), decDeg: p.decDeg };
      }),
    });
  }
  for (const file of reviewByFile.keys()) {
    if (!seenFiles.has(file)) throw new Error(`Review lists ${file}, which the index does not have`);
  }

  return {
    v: 1,
    source: {
      repo: REPO,
      commit: STELLARIUM_SHA,
      path: 'western/illustrations',
      illustrations: {
        author: 'Johan Meuris',
        statement: ['Illustrations by Johan Meuris.', 'Illustrations: Free Art License'],
        licence: 'Free Art License (version not stated by the source)',
      },
      alignment: {
        author: "Stellarium's team",
        statement: ['Text and data: CC BY-SA'],
        licence: 'CC BY-SA (version not stated by the source)',
      },
      anchorPositions: `HYG database v4.4, commit ${HYG_COMMIT}, CC BY-SA 4.0`,
      checked,
    },
    items,
    excluded,
    noImage,
  };
}

/** The text of public/data/art/LICENSE.md. Only facts from the source files and this repository. */
export function licenceText(art, review) {
  const s = art.source;
  const criterion = review.criterion;
  const out = review.items.filter((i) => !i.include);
  const byCriterion = out.filter((i) => i.basis === 'criterion').length;
  const other = out.filter((i) => i.basis === 'other').length;
  return [
    '# Constellation illustrations: source and licence',
    '',
    `- Original: the files in \`${s.path}/\` of ${s.repo} (Stellarium sky cultures), commit \`${s.commit}\`.`,
    '- What the source says (`western/description.md`, quoted):',
    ...s.illustrations.statement.map((t) => `  - "${t}"`),
    ...s.alignment.statement.map((t) => `  - "${t}"`),
    `- Files at the root of the repository at that commit (listed through the GitHub API on ${s.checked}): ${ROOT_FILES.map((f) => `\`${f}\``).join(', ')}. In \`western/\`: ${WESTERN_FILES.map((f) => `\`${f}\``).join(', ')}.`,
    '- No file in that list states a version of the Free Art License.',
    `- The ${art.items.length} illustration files in this folder are copies of the originals, byte for byte. Nothing was edited, cropped, recoloured or recompressed (SHA-256 of each original: \`tools/constellation-art-hashes.json\`).`,
    `- ${art.excluded.length} of the ${art.items.length + art.excluded.length} illustrations are not included. ${byCriterion} were left out under this criterion (Korean): ${criterion} ${other} were left out for other reasons recorded in the review file (\`tools/constellation-art-review.json\`), pending a decision by the project owner.`,
    '- The alignment data (`../constellation-art.v1.json`) uses the picture positions of the three anchor stars from the source `index.json` and the J2000 positions of those stars from HYG v4.4 (CC BY-SA 4.0).',
    '',
  ].join('\n');
}

/** Make outDir hold exactly `files` (copied byte for byte from srcDir) and LICENSE.md. */
export function writeArtDir({ srcDir, outDir, files, licence }) {
  fs.mkdirSync(outDir, { recursive: true });
  for (const name of fs.readdirSync(outDir)) fs.rmSync(path.join(outDir, name), { recursive: true, force: true });
  for (const f of files) fs.copyFileSync(path.join(srcDir, f), path.join(outDir, f));
  fs.writeFileSync(path.join(outDir, 'LICENSE.md'), licence);
}

/**
 * Throw unless every file listed in hashes.files exists in dir with that SHA-256, and every file in
 * `toCopy` (the files about to be copied) has a pinned hash. Files in dir that are not listed are not checked.
 */
export function verifyHashes(dir, hashes, toCopy = []) {
  const bad = [];
  for (const name of toCopy) if (!(name in hashes.files)) bad.push(`${name}: no pinned hash`);
  for (const [name, want] of Object.entries(hashes.files)) {
    const p = path.join(dir, name);
    if (!fs.existsSync(p)) bad.push(`${name}: missing`);
    else if (sha256File(p) !== want) bad.push(`${name}: sha256 differs`);
  }
  if (bad.length) throw new Error(`Original illustrations do not match ${path.basename(HASHES_FILE)}:\n${bad.join('\n')}`);
}

/** Pins that would change: files whose hash differs, files that are new, files that are gone. */
export function hashChanges(oldFiles, newFiles) {
  const changed = Object.keys(newFiles).filter((n) => n in oldFiles && oldFiles[n] !== newFiles[n]);
  const added = Object.keys(newFiles).filter((n) => !(n in oldFiles));
  const removed = Object.keys(oldFiles).filter((n) => !(n in newFiles));
  return { changed, added, removed };
}

function hashLocalOriginals(dir, index) {
  const files = {};
  for (const c of index.constellations) {
    if (!c.image) continue;
    const name = c.image.file.replace(/^illustrations\//, '');
    if (!FILE_NAME.test(name)) throw new Error(`Unsafe file name ${name}`);
    files[name] = sha256File(path.join(dir, name));
  }
  return Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/**
 * The gate of --hash. `old` is the existing pins ({ commit, files }) or null, `next` the pins that would be written.
 * - nothing would change: nothing is written, ok (exit 0), with or without `confirmed`;
 * - a changed hash, a new or removed file, or a changed commit: reported; written and ok only with `confirmed`, otherwise not written and not ok (exit 1);
 * - no existing pins (the first pin): written.
 */
export function planHashWrite(old, next, confirmed) {
  if (!old) return { write: true, ok: true, report: [] };
  const report = [];
  if (old.commit !== next.commit) report.push(`commit: ${old.commit} -> ${next.commit}`);
  const { changed, added, removed } = hashChanges(old.files, next.files);
  for (const [label, list] of [['changed', changed], ['added', added], ['removed', removed]]) for (const f of list) report.push(`${label}: ${f}`);
  if (report.length === 0) return { write: false, ok: true, report };
  return { write: confirmed, ok: confirmed, report };
}

/** Regenerating the pins is not validation: it would bless whatever is in data-src (see planHashWrite). Returns true when ok. */
function writeHashes(dir, index, confirmed) {
  const files = hashLocalOriginals(dir, index);
  const old = fs.existsSync(HASHES_FILE) ? JSON.parse(fs.readFileSync(HASHES_FILE, 'utf8')) : null;
  const plan = planHashWrite(old, { commit: STELLARIUM_SHA, files }, confirmed);
  for (const line of plan.report) console.log(`  ${line}`);
  if (plan.report.length === 0 && old) console.log('no pinned hash or commit would change; nothing written');
  if (!plan.ok) {
    console.error(`${plan.report.length} pin change(s). Refusing to rewrite ${path.relative(ROOT, HASHES_FILE)}. Compare the files with the pinned upstream commit first, then add --i-verified-upstream.`);
    return false;
  }
  if (plan.write) {
    fs.writeFileSync(HASHES_FILE, JSON.stringify({ source: ART_SOURCE, commit: STELLARIUM_SHA, files }, null, 1) + '\n');
    console.log(`${Object.keys(files).length} hashes -> ${path.relative(ROOT, HASHES_FILE)}`);
  }
  return true;
}

async function fetchIllustrations(index) {
  fs.mkdirSync(ART_SRC_DIR, { recursive: true });
  for (const c of index.constellations) {
    if (!c.image) continue;
    const name = c.image.file.replace(/^illustrations\//, '');
    if (!FILE_NAME.test(name)) throw new Error(`Unsafe file name ${name}`);
    const res = await fetch(`${ILLUSTRATIONS_URL}/${name}`, { headers: { 'User-Agent': USER_AGENT } });
    if (!res.ok) throw new Error(`${res.status} ${ILLUSTRATIONS_URL}/${name}`);
    fs.writeFileSync(path.join(ART_SRC_DIR, name), Buffer.from(await res.arrayBuffer()));
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const index = JSON.parse(fs.readFileSync(path.join(SRC_DIR, 'stellarium-western-index.json'), 'utf8'));
  if (process.argv.includes('--fetch')) {
    await fetchIllustrations(index);
    console.log('downloaded the originals');
    // A first fetch pins the hashes; a later one must reproduce them.
    if (!fs.existsSync(HASHES_FILE)) writeHashes(ART_SRC_DIR, index, true);
  }
  if (process.argv.includes('--hash')) {
    // Regeneration only; ordinary validation (below) never writes the pins.
    process.exit(writeHashes(ART_SRC_DIR, index, process.argv.includes('--i-verified-upstream')) ? 0 : 1);
  }
  const gz = fs.readFileSync(path.join(SRC_DIR, 'hyg_v44.csv.gz'));
  const digest = sha256(gz);
  if (digest !== HYG_SHA256) throw new Error(`hyg_v44.csv.gz sha256 ${digest} != pinned ${HYG_SHA256}`);
  const review = JSON.parse(fs.readFileSync(REVIEW_FILE, 'utf8'));
  const wanted = new Set(index.constellations.flatMap((c) => (c.image?.anchors ?? []).map((a) => a.hip)));
  const positions = hygPositions(zlib.gunzipSync(gz).toString('utf8'), wanted);
  const art = buildArt(index, review, positions, {
    pixelOf: (f) => parseWebpSize(fs.readFileSync(path.join(ART_SRC_DIR, f))),
  });
  verifyHashes(ART_SRC_DIR, JSON.parse(fs.readFileSync(HASHES_FILE, 'utf8')), art.items.map((i) => i.file));
  writeArtDir({ srcDir: ART_SRC_DIR, outDir: OUT_DIR, files: art.items.map((i) => i.file), licence: licenceText(art, review) });
  fs.writeFileSync(OUT_JSON, JSON.stringify(art) + '\n');
  console.log(`${art.items.length} illustrations, ${art.excluded.length} excluded, ${art.noImage.length} without image -> ${path.relative(ROOT, OUT_DIR)}, ${path.relative(ROOT, OUT_JSON)}`);
}
