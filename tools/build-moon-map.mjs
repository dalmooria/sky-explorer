// Builds src/observe/moon-map.v1.json: a 180 x 90 brightness grid of the Moon's surface from the NASA SVS
// "CGI Moon Kit" colour map lroc_color_poles_1k.jpg (the smallest colour map on the page; 1024 x 512,
// equirectangular, centred on 0 deg longitude, east positive to the right). The source image is kept in
// data-src/ (not committed; see data-src/README.md).
//
// Usage: node tools/build-moon-map.mjs [--fetch]
//
// Grid: column 0 starts at longitude -180, the middle columns are the near side (0 deg), row 0 starts at
// latitude +90. Cell value = area-weighted mean of 0.2126 R + 0.7152 G + 0.0722 B over the pixels it covers,
// computed on the file's own (sRGB-encoded) values, rounded to 0-255.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_FILE = path.join(ROOT, 'data-src/lroc_color_poles_1k.jpg');
const OUT_FILE = path.join(ROOT, 'src/observe/moon-map.v1.json');

export const PAGE_URL = 'https://svs.gsfc.nasa.gov/4720';
export const FILE_URL = 'https://svs.gsfc.nasa.gov/vis/a000000/a004700/a004720/lroc_color_poles_1k.jpg';
export const SRC_SHA256 = 'b246064f217f8d479df78c49c7c8595a8f5fbda008a72fd539978d2e121e0109';
export const CHECKED = '2026-11-21';
export const COLS = 180;
export const ROWS = 90;
const USER_AGENT = 'sky-explorer-data-fetch/1.0 (static web app data build)';

export const luminance = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** img: { width, height, data: RGBA bytes }. Returns Uint8Array(cols * rows), row 0 = top. */
export function reduceToGrid(img, cols, rows) {
  const { width, height, data } = img;
  const out = new Uint8Array(cols * rows);
  const cellW = width / cols;
  const cellH = height / rows;
  for (let cy = 0; cy < rows; cy++) {
    const y0 = cy * cellH;
    const y1 = y0 + cellH;
    for (let cx = 0; cx < cols; cx++) {
      const x0 = cx * cellW;
      const x1 = x0 + cellW;
      let sum = 0;
      let weight = 0;
      for (let y = Math.floor(y0); y < Math.min(height, Math.ceil(y1)); y++) {
        const wy = Math.min(y + 1, y1) - Math.max(y, y0);
        for (let x = Math.floor(x0); x < Math.min(width, Math.ceil(x1)); x++) {
          const w = wy * (Math.min(x + 1, x1) - Math.max(x, x0));
          const i = (y * width + x) * 4;
          sum += w * luminance(data[i], data[i + 1], data[i + 2]);
          weight += w;
        }
      }
      out[cy * cols + cx] = Math.round(sum / weight);
    }
  }
  return out;
}

export function gridToHex(grid, cols, rows) {
  const lines = [];
  for (let r = 0; r < rows; r++) {
    let s = '';
    for (let c = 0; c < cols; c++) s += grid[r * cols + c].toString(16).padStart(2, '0');
    lines.push(s);
  }
  return lines;
}

export function hexToGrid(lines, cols, rows) {
  if (lines.length !== rows) throw new Error(`Expected ${rows} rows, got ${lines.length}`);
  const out = new Uint8Array(cols * rows);
  lines.forEach((line, r) => {
    if (!new RegExp(`^[0-9a-f]{${cols * 2}}$`).test(line)) throw new Error(`Row ${r}: need ${cols * 2} hex digits`);
    for (let c = 0; c < cols; c++) out[r * cols + c] = parseInt(line.slice(c * 2, c * 2 + 2), 16);
  });
  return out;
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function fetchSource() {
  const res = await fetch(FILE_URL, { headers: { 'User-Agent': USER_AGENT } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${FILE_URL}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (sha256(buf) !== SRC_SHA256) throw new Error('Downloaded file does not match the pinned sha256');
  fs.mkdirSync(path.dirname(SRC_FILE), { recursive: true });
  fs.writeFileSync(SRC_FILE, buf);
  console.log(`fetched ${path.relative(ROOT, SRC_FILE)}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--fetch')) await fetchSource();
  const buf = fs.readFileSync(SRC_FILE);
  if (sha256(buf) !== SRC_SHA256) throw new Error('data-src file does not match the pinned sha256');
  const img = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true });
  if (img.width !== 1024 || img.height !== 512) throw new Error(`Unexpected size ${img.width}x${img.height}`);
  const grid = reduceToGrid(img, COLS, ROWS);
  const out = {
    source: `NASA Scientific Visualization Studio, CGI Moon Kit (${PAGE_URL}), file lroc_color_poles_1k.jpg, ${img.width}x${img.height}, equirectangular, centred on 0 deg longitude (east positive); LROC WAC mosaic, poles filled from LOLA albedo`,
    licence: "Public domain (NASA SVS: \"All of our content is in the public domain (unless otherwise noted)\"; no other terms on page 4720). Credit requested on the page: \"Please give credit for this item to: NASA's Scientific Visualization Studio\"",
    checked: CHECKED,
    sourceSha256: SRC_SHA256,
    cols: COLS,
    rows: ROWS,
    lonStartDeg: -180,
    latStartDeg: 90,
    cellDeg: 2,
    brightness: 'area mean of 0.2126R+0.7152G+0.0722B on sRGB-encoded 8-bit values, 0-255',
    data: gridToHex(grid, COLS, ROWS),
  };
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 1) + '\n');
  console.log(`${COLS}x${ROWS} grid -> ${path.relative(ROOT, OUT_FILE)}`);
}
