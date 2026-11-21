// Builds src/targets/targets.generated.json: the observation targets of the telescope phase.
//   - clusters, nebulae, galaxies: OpenNGC (NGC.csv, addendum.csv), pinned commit
//   - double stars: Washington Double Star Catalog summary file (wdsweb_summ2.txt) for separation,
//     position angle, magnitudes and last observation year; HYG v4.4 for the primary star (with proper motion)
//   - field stars (6.5 < mag <= 8.0) around every target: HYG v4.4
// Sources are kept in data-src/ (not committed; see data-src/README.md).
// Usage: node tools/build-targets.mjs [--fetch]
//
// WDS position angles are the unprecessed values for the mean date of the observation (see wdsweb_format.txt),
// not J2000-precessed angles. Component positions are therefore "primary + (separation, angle)" as measured
// at the last observation; they are not propagated with proper motion.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { HYG_COMMIT, HYG_PATH, HYG_SHA256, MAG_LIMIT, parseCsv } from './build-stars.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'data-src');
const HYG_FILE = path.join(SRC_DIR, 'hyg_v44.csv.gz');
const OUT_FILE = path.join(ROOT, 'src/targets/targets.generated.json');

export const OPENNGC_COMMIT = 'be3cd6c5498806a2fbb2f7e0452ef802dbb02be0';
export const OPENNGC_COMMIT_DATE = '2026-10-18';
export const OPENNGC_REPO = 'https://github.com/mattiaverga/OpenNGC';
export const CHECKED = '2026-11-21';
const USER_AGENT = 'sky-explorer-data-fetch/1.0 (static web app data build)';

export const SOURCES = {
  'openngc-NGC.csv': {
    url: `https://raw.githubusercontent.com/mattiaverga/OpenNGC/${OPENNGC_COMMIT}/database_files/NGC.csv`,
    sha256: '54abea0b57b0a103831bfc7a8e3a99a23acfbf4bb581fcf3d8af539cbb826c84',
  },
  'openngc-addendum.csv': {
    url: `https://raw.githubusercontent.com/mattiaverga/OpenNGC/${OPENNGC_COMMIT}/database_files/addendum.csv`,
    sha256: 'c93f983dda6780b76b7b2e9271a856a892627710148a982ee98101a54c642fdd',
  },
  // The WDS summary file is rewritten by the USNO from time to time; this is the copy fetched on CHECKED.
  'wdsweb_summ2.txt': {
    url: 'https://www.astro.gsu.edu/wds/Webtextfiles/wdsweb_summ2.txt',
    sha256: '937e5ffaba92e4bcee791b92c6b321f698dc7d048a5e44c96ce9684470aa544f',
  },
  'wdsweb_format.txt': {
    url: 'https://www.astro.gsu.edu/wds/Webtextfiles/wdsweb_format.txt',
    sha256: '2a68bcc1ffea255c446e5d2806ca5f0360d57a37cb505e17fa531028cb6894b4',
  },
};

export const FIELD_MAG_MIN = MAG_LIMIT; // exclusive: 6.5 and brighter are the sky's own stars
export const FIELD_MAG_MAX = 8.0; // inclusive
export const FIELD_MIN_RADIUS_DEG = 3.3;
export const FIELD_EXCLUDE_ARCSEC = 60;
export const STAR_FIELDS = ['id', 'hip', 'raHours', 'decDeg', 'mag', 'ci', 'pmRaMasYr', 'pmDecMasYr'];

const RAD = Math.PI / 180;

// ---------------------------------------------------------------- generic helpers

/** Empty / blank / non-numeric cell -> null (never 0). */
export function optNumber(cell) {
  if (cell === undefined || cell === null) return null;
  const s = String(cell).trim();
  if (s === '') return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

function round(value, digits) {
  const r = Number(value.toFixed(digits));
  return r === 0 ? 0 : r; // no negative zero
}
const roundOpt = (v, d) => (v === null ? null : round(v, d));

/** 'hh:mm:ss.s' -> hours. */
export function parseOpenNgcRa(text) {
  const [h, m, s] = text.trim().split(':').map(Number);
  if (![h, m, s].every(Number.isFinite)) throw new Error(`Bad RA "${text}"`);
  return h + m / 60 + s / 3600;
}

/** '+dd:mm:ss.s' -> degrees; the sign is taken from the text so '-00:30:00' stays negative. */
export function parseOpenNgcDec(text) {
  const t = text.trim();
  const neg = t.startsWith('-');
  const [d, m, s] = t.replace(/^[+-]/, '').split(':').map(Number);
  if (![d, m, s].every(Number.isFinite)) throw new Error(`Bad Dec "${text}"`);
  const v = d + m / 60 + s / 3600;
  return neg ? -v : v;
}

/** Semicolon-separated text with a header row -> array of {header: cell} objects (cells stay strings). */
export function parseOpenNgcCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l !== '');
  const header = lines[0].split(';');
  return lines.slice(1).map((line) => {
    const cells = line.split(';');
    return Object.fromEntries(header.map((h, i) => [h, cells[i] ?? '']));
  });
}

/** Angular separation in arcsec (haversine). RA in hours, Dec in degrees. */
export function separationArcsec(ra1Hours, dec1Deg, ra2Hours, dec2Deg) {
  const p1 = dec1Deg * RAD;
  const p2 = dec2Deg * RAD;
  const dl = (ra2Hours - ra1Hours) * 15 * RAD;
  const a = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return (2 * Math.asin(Math.min(1, Math.sqrt(a))) / RAD) * 3600;
}

/** Position angle of point 2 seen from point 1, degrees from north through east, 0 <= pa < 360. */
export function positionAngleDeg(ra1Hours, dec1Deg, ra2Hours, dec2Deg) {
  const p1 = dec1Deg * RAD;
  const p2 = dec2Deg * RAD;
  const dl = (ra2Hours - ra1Hours) * 15 * RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) / RAD) + 360) % 360;
}

/** The point at (separation, position angle) from a start point. */
export function offsetPosition(raHours, decDeg, sepArcsec, paDeg) {
  const p1 = decDeg * RAD;
  const d = (sepArcsec / 3600) * RAD;
  const pa = paDeg * RAD;
  const sinP2 = Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(pa);
  const p2 = Math.asin(sinP2);
  const dl = Math.atan2(Math.sin(pa) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * sinP2);
  return { raHours: (((raHours * 15 * RAD + dl) / RAD / 15) % 24 + 24) % 24, decDeg: p2 / RAD };
}

/**
 * Field stars: inside radiusDeg of the centre, FIELD_MAG_MIN < mag <= FIELD_MAG_MAX (raw catalogue magnitude),
 * and (when exclude points are given) farther than excludeArcsec from every one of them.
 */
export function selectFieldStars(stars, center, radiusDeg, exclude = [], excludeArcsec = FIELD_EXCLUDE_ARCSEC) {
  const radiusArcsec = radiusDeg * 3600;
  return stars.filter((s) => {
    if (!(s.mag > FIELD_MAG_MIN) || !(s.mag <= FIELD_MAG_MAX)) return false;
    if (separationArcsec(center.raHours, center.decDeg, s.raHours, s.decDeg) > radiusArcsec) return false;
    return !exclude.some((p) => separationArcsec(p.raHours, p.decDeg, s.raHours, s.decDeg) <= excludeArcsec);
  });
}

// ---------------------------------------------------------------- WDS

function wdsNumber(text) {
  const s = text.trim();
  if (s === '' || s === '.') return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

/**
 * One line of the WDS summary file (fixed columns, see wdsweb_format.txt). The -1 placeholders, a separation
 * of 999.9 or 0.0, and blank / "." magnitudes are returned as null.
 */
export function parseWdsLine(line) {
  const discoverer = line.slice(10, 17).trim();
  const components = line.slice(17, 22).trim();
  const year = wdsNumber(line.slice(28, 32));
  const pa = wdsNumber(line.slice(42, 45));
  const sep = wdsNumber(line.slice(52, 57));
  return {
    coord: line.slice(0, 10),
    discoverer,
    components,
    wdsId: components === '' ? discoverer : `${discoverer} ${components}`,
    firstYear: wdsNumber(line.slice(23, 27)) !== null && wdsNumber(line.slice(23, 27)) > 0 ? wdsNumber(line.slice(23, 27)) : null,
    lastYear: year !== null && year > 0 ? year : null,
    paDeg: pa !== null && pa >= 0 && pa <= 360 ? pa : null,
    sepArcsec: sep !== null && sep > 0 && sep < 999 ? sep : null,
    mag1: wdsNumber(line.slice(58, 63)),
    mag2: wdsNumber(line.slice(64, 69)),
    notes: line.slice(107, 111).trim(),
    preciseRaHours: preciseRa(line.slice(112, 130)),
    preciseDecDeg: preciseDec(line.slice(112, 130)),
  };
}

function preciseRa(text) {
  const m = /^\s*(\d\d)(\d\d)(\d\d(?:\.\d+)?)/.exec(text);
  return m ? Number(m[1]) + Number(m[2]) / 60 + Number(m[3]) / 3600 : null;
}
function preciseDec(text) {
  const m = /([+-])(\d\d)(\d\d)(\d\d(?:\.\d+)?)\s*$/.exec(text);
  if (!m) return null;
  const v = Number(m[2]) + Number(m[3]) / 60 + Number(m[4]) / 3600;
  return m[1] === '-' ? -v : v;
}

/** All data lines of the summary file whose arcminute coordinate is one of `coords`, keyed by wdsId. */
export function indexWds(text, coords) {
  const want = new Set(coords);
  const byId = new Map();
  for (const line of text.split('\n')) {
    if (line.length < 100 || !want.has(line.slice(0, 10))) continue;
    const w = parseWdsLine(line);
    if (!byId.has(w.wdsId)) byId.set(w.wdsId, []);
    byId.get(w.wdsId).push(w);
  }
  return byId;
}

// ---------------------------------------------------------------- HYG

function hygNum(cell, what, id) {
  const v = Number(cell);
  if (cell.trim() === '' || !Number.isFinite(v)) throw new Error(`Bad ${what} "${cell}" for HYG id ${id}`);
  return v;
}

/** Every HYG star (except the Sun) as a CatalogStar with unrounded raw values. */
export function parseHyg(csvText) {
  const [header, ...body] = parseCsv(csvText);
  const col = Object.fromEntries(header.map((h, i) => [h, i]));
  const stars = [];
  for (const r of body) {
    if (r.length === 1 && r[0] === '') continue;
    const id = hygNum(r[col.id], 'id', r[col.id]);
    if (id === 0) continue; // the Sun
    stars.push({
      id,
      hip: r[col.hip] === '' ? null : hygNum(r[col.hip], 'hip', id),
      raHours: hygNum(r[col.ra], 'ra', id),
      decDeg: hygNum(r[col.dec], 'dec', id),
      mag: hygNum(r[col.mag], 'mag', id),
      ci: r[col.ci] === '' ? null : hygNum(r[col.ci], 'ci', id),
      pmRaMasYr: r[col.pmra] === '' ? 0 : hygNum(r[col.pmra], 'pmra', id),
      pmDecMasYr: r[col.pmdec] === '' ? 0 : hygNum(r[col.pmdec], 'pmdec', id),
    });
  }
  return stars;
}

function catalogStar(s) {
  return {
    id: s.id,
    hip: s.hip,
    raHours: round(s.raHours, 5),
    decDeg: round(s.decDeg, 4),
    mag: round(s.mag, 2),
    ci: roundOpt(s.ci, 3),
    pmRaMasYr: round(s.pmRaMasYr, 1),
    pmDecMasYr: round(s.pmDecMasYr, 1),
  };
}
const starRow = (s) => STAR_FIELDS.map((f) => s[f]);

// ---------------------------------------------------------------- target tables

const SOLAR = [
  ['moon', '달', 'moon', 'moon'],
  ['saturn', '토성', 'planet', 'saturn'],
  ['mercury', '수성', 'planet', 'mercury'],
  ['venus', '금성', 'planet', 'venus'],
  ['mars', '화성', 'planet', 'mars'],
  ['jupiter', '목성', 'planet', 'jupiter'],
  ['uranus', '천왕성', 'planet', 'uranus'],
  ['neptune', '해왕성', 'planet', 'neptune'],
];

// Components: label, measured-from, WDS arcminute coordinate, WDS identifier (discoverer + components).
// Optional `hip`: the companion is that HYG star (colour index taken from its row; positional matching is the fallback).
// 'from' is 'primary' or the label of another component of the same system.
export const DOUBLES = [
  {
    id: 'albireo', nameKo: '알비레오', hip: 95947, coord: '19307+2758', primaryFrom: 'STFA 43 AB',
    components: [{ label: 'B', from: 'primary', wdsId: 'STFA 43 AB', hip: 95951 }],
  },
  {
    id: 'mizar', nameKo: '미자르와 알코르', hip: 65378, coord: '13239+5456', primaryFrom: 'STF1744 AB',
    components: [
      { label: 'B', from: 'primary', wdsId: 'STF1744 AB' },
      { label: 'Alcor', from: 'primary', wdsId: 'STF1744 AC', hip: 65477 },
    ],
  },
  {
    // HIP 91919 is epsilon-1 Lyrae (A+B unresolved in HYG). C and D are epsilon-2. WDS has no A-C line,
    // so C is placed from B with the B-C line and D from C with the C-D line.
    id: 'epsilon-lyrae', nameKo: '거문고자리 엡실론', hip: 91919, coord: '18443+3940', primaryFrom: 'STF2382 AB',
    components: [
      { label: 'ε¹ B', from: 'primary', wdsId: 'STF2382 AB' },
      { label: 'ε² C', from: 'ε¹ B', wdsId: 'STFA 37 BC' },
      { label: 'ε² D', from: 'ε² C', wdsId: 'STF2383 CD' },
    ],
  },
  {
    id: 'almach', nameKo: '알마크', hip: 9640, coord: '02039+4220', primaryFrom: 'STF 205 A,BC',
    components: [{ label: 'BC', from: 'primary', wdsId: 'STF 205 A,BC' }],
  },
  {
    id: 'acrux', nameKo: '남십자자리 알파', hip: 60718, coord: '12266-6306', primaryFrom: 'DUN 252 AB',
    components: [{ label: 'B', from: 'primary', wdsId: 'DUN 252 AB' }],
  },
];

const FAST_ORBIT = '두 별이 서로 빨리 돌아 간격을 고정값으로 둘 수 없다.';
export const OMITTED = [
  { nameKo: '센타우루스자리 알파', reason: `${FAST_ORBIT} (WDS RHD 1 AB 는 해마다 간격과 방향이 크게 바뀐다)` },
  { nameKo: '카스토르', reason: `${FAST_ORBIT} (WDS STF1110 AB)` },
];

// id, 한국어 이름, kind, OpenNGC names (one name = one object; two = the Double Cluster)
export const DEEP_SKY = [
  ['pleiades', '플레이아데스', 'openCluster', ['Mel022'], ['OCl']],
  ['hyades', '히아데스', 'openCluster', ['C041'], ['OCl']],
  ['beehive', '벌집성단', 'openCluster', ['NGC2632'], ['OCl']],
  ['double-cluster', '이중성단', 'openCluster', ['NGC0869', 'NGC0884'], ['OCl']],
  ['jewel-box', '보석상자성단', 'openCluster', ['NGC4755'], ['OCl']],
  ['m13', 'M13', 'globular', ['NGC6205'], ['GCl']],
  ['omega-centauri', '오메가 센타우리', 'globular', ['NGC5139'], ['GCl']],
  ['47-tucanae', '큰부리새자리 47', 'globular', ['NGC0104'], ['GCl']],
  ['orion-nebula', '오리온 대성운', 'nebula', ['NGC1976'], ['Cl+N']],
  ['ring-nebula', '고리성운', 'nebula', ['NGC6720'], ['PN']],
  ['lagoon-nebula', '석호성운', 'nebula', ['NGC6523'], ['Neb']],
  ['carina-nebula', '용골자리 성운', 'nebula', ['NGC3372'], ['HII']],
  ['andromeda', '안드로메다 은하', 'galaxy', ['NGC0224'], ['G']],
  ['lmc', '대마젤란은하', 'galaxy', ['ESO056-115'], ['G']],
  ['m81', 'M81', 'galaxy', ['NGC3031'], ['G']],
  ['m82', 'M82', 'galaxy', ['NGC3034'], ['G']],
];

// ---------------------------------------------------------------- builders

const HYG_NOTE = `field stars and double-star primaries: HYG v4.4 (${HYG_PATH}, commit ${HYG_COMMIT}), CC BY-SA 4.0`;

function fieldBlock(hyg, center, radiusDeg, exclude) {
  const stars = selectFieldStars(hyg, center, radiusDeg, exclude, FIELD_EXCLUDE_ARCSEC);
  return { radiusDeg: round(radiusDeg, 2), completeToMag: FIELD_MAG_MAX, stars: stars.map((s) => starRow(catalogStar(s))) };
}

function solarTargets() {
  return SOLAR.map(([id, nameKo, kind, body], i) => ({
    id, nameKo, kind, body,
    mag: null, magBand: null, sizeArcmin: null,
    firstFour: id === 'moon' || id === 'saturn',
    source: 'astronomy-engine 2.1.19 (positions, magnitudes and sizes are computed at run time)',
    sourceUrl: 'https://github.com/cosinekitty/astronomy',
    licence: 'MIT',
    checked: CHECKED,
    _order: i,
  }));
}

/** Build one double-star target. Throws when a WDS line is missing, ambiguous or not at the primary. */
export function buildDouble(def, hyg, wdsText) {
  const primary = hyg.find((s) => s.hip === def.hip);
  if (!primary) throw new Error(`HIP ${def.hip} not in HYG`);
  const index = indexWds(wdsText, [def.coord]);
  const lines = new Map();
  for (const c of def.components) {
    const found = index.get(c.wdsId) ?? [];
    if (found.length !== 1) throw new Error(`WDS ${c.wdsId} (${def.coord}): ${found.length} lines`);
    const w = found[0];
    if (w.sepArcsec === null || w.paDeg === null || w.lastYear === null || w.mag1 === null || w.mag2 === null) {
      throw new Error(`WDS ${c.wdsId}: missing value`);
    }
    lines.set(c.label, w);
  }
  const first = lines.get(def.components[0].label);
  const placed = new Map([['primary', { raHours: primary.raHours, decDeg: primary.decDeg }]]);
  const draft = [];
  for (const c of def.components) {
    const w = lines.get(c.label);
    const base = placed.get(c.from);
    if (!base) throw new Error(`${def.id}: ${c.label} is measured from unknown "${c.from}" (list order matters)`);
    // The line's precise coordinate is the first component of that pair, which is the point it is measured from.
    if (w.preciseRaHours === null || separationArcsec(w.preciseRaHours, w.preciseDecDeg, base.raHours, base.decDeg) > 60) {
      throw new Error(`WDS ${c.wdsId}: coordinate is not within 1 arcmin of its reference star (${c.from})`);
    }
    const pos = offsetPosition(base.raHours, base.decDeg, w.sepArcsec, w.paDeg);
    placed.set(c.label, pos);
    draft.push({ c, w, pos, totalArcsec: separationArcsec(primary.raHours, primary.decDeg, pos.raHours, pos.decDeg) });
  }
  // Colour index only when the companion is itself a separate HYG star: nearest HYG star (not the primary)
  // within 5" + 1.5 % of its distance from the primary; none when two components claim the same star.
  const matches = draft.map((d) => {
    if (d.c.hip !== undefined) {
      const named = hyg.find((s) => s.hip === d.c.hip);
      if (!named) throw new Error(`${def.id}: HIP ${d.c.hip} not in HYG`);
      return named;
    }
    const tol = 5 + 0.015 * d.totalArcsec;
    let best = null;
    let bestSep = Infinity;
    for (const s of hyg) {
      if (s.id === primary.id) continue;
      if (Math.abs(s.decDeg - d.pos.decDeg) > 0.1) continue;
      const sep = separationArcsec(d.pos.raHours, d.pos.decDeg, s.raHours, s.decDeg);
      if (sep < bestSep) { best = s; bestSep = sep; }
    }
    return best !== null && bestSep <= tol ? best : null;
  });
  const components = draft.map((d, i) => {
    const m = matches[i];
    const shared = m !== null && matches.filter((x) => x !== null && x.id === m.id).length > 1;
    return {
      label: d.c.label,
      from: d.c.from,
      sepArcsec: d.w.sepArcsec,
      paDeg: d.w.paDeg,
      mag: d.w.mag2,
      ci: m !== null && !shared ? roundOpt(m.ci, 3) : null,
      epochYear: d.w.lastYear,
      wdsId: d.w.wdsId,
      _hygMatch: m !== null && !shared ? m.id : null,
    };
  });
  const field = fieldBlock(hyg, primary, FIELD_MIN_RADIUS_DEG, [primary, ...draft.map((d) => d.pos)]);
  return {
    id: def.id,
    nameKo: def.nameKo,
    kind: 'double',
    star: catalogStar(primary),
    mag: first.mag1,
    magBand: 'V',
    sizeArcmin: null,
    double: { primaryMag: first.mag1, primaryCi: roundOpt(primary.ci, 3), components: components.map(({ _hygMatch, ...c }) => c) },
    field,
    firstFour: def.id === 'albireo',
    source: `Washington Double Star Catalog summary file wdsweb_summ2.txt (fetched ${CHECKED}), separation, position angle, magnitudes and last observation year; ${HYG_NOTE}`,
    sourceUrl: 'https://www.astro.gsu.edu/wds/',
    licence: 'WDS (US Naval Observatory): no licence text found, acknowledgement requested (ATTRIBUTION.md); HYG: CC BY-SA 4.0',
    checked: CHECKED,
  };
}

function midpoint(a, b) {
  const v = (p) => {
    const ra = p.raHours * 15 * RAD;
    const de = p.decDeg * RAD;
    return [Math.cos(de) * Math.cos(ra), Math.cos(de) * Math.sin(ra), Math.sin(de)];
  };
  const [x1, y1, z1] = v(a);
  const [x2, y2, z2] = v(b);
  const x = x1 + x2, y = y1 + y2, z = z1 + z2;
  return {
    raHours: ((Math.atan2(y, x) / RAD / 15) + 24) % 24,
    decDeg: Math.atan2(z, Math.hypot(x, y)) / RAD,
  };
}

function openNgcSource(names, files) {
  return `OpenNGC ${names.join(' + ')} (database_files/${files}, commit ${OPENNGC_COMMIT} of ${OPENNGC_COMMIT_DATE}); ${HYG_NOTE}`;
}

/** Build one OpenNGC target (or the Double Cluster from two objects). */
export function buildDeepSky([id, nameKo, kind, names, types], rowsByName, fileByName, hyg) {
  const rows = names.map((n) => {
    const r = rowsByName.get(n);
    if (!r) throw new Error(`OpenNGC ${n} not found`);
    if (!types.includes(r.Type)) throw new Error(`OpenNGC ${n} has type ${r.Type}, expected ${types.join('/')}`);
    return r;
  });
  const pos = rows.map((r) => ({ raHours: parseOpenNgcRa(r.RA), decDeg: parseOpenNgcDec(r.Dec) }));
  let position;
  let mag;
  let magBand;
  let sizeArcmin;
  if (rows.length === 1) {
    const r = rows[0];
    position = pos[0];
    const v = optNumber(r['V-Mag']);
    const b = optNumber(r['B-Mag']);
    mag = v ?? b;
    magBand = v !== null ? 'V' : b !== null ? 'B' : null;
    const major = optNumber(r.MajAx);
    if (major === null || major <= 0) throw new Error(`OpenNGC ${names[0]} has no MajAx`);
    sizeArcmin = { major, minor: optNumber(r.MinAx), paDeg: optNumber(r.PosAng), basis: 'cited' };
  } else {
    // Double Cluster: the midpoint, and an extent = centre separation + both radii (derived, not in the source).
    position = midpoint(pos[0], pos[1]);
    const sep = separationArcsec(pos[0].raHours, pos[0].decDeg, pos[1].raHours, pos[1].decDeg) / 60;
    const [d1, d2] = rows.map((r) => optNumber(r.MajAx));
    if (d1 === null || d2 === null) throw new Error('Double Cluster: missing MajAx');
    mag = null;
    magBand = null;
    sizeArcmin = {
      major: round(sep + d1 / 2 + d2 / 2, 1),
      minor: null,
      paDeg: round(positionAngleDeg(pos[0].raHours, pos[0].decDeg, pos[1].raHours, pos[1].decDeg), 0),
      basis: 'derived',
    };
  }
  const radiusDeg = Math.max(FIELD_MIN_RADIUS_DEG, (1.5 * sizeArcmin.major) / 60 / 2);
  const files = [...new Set(names.map((n) => fileByName.get(n)))].join(', ');
  return {
    id, nameKo, kind,
    position: { raHours: round(position.raHours, 5), decDeg: round(position.decDeg, 4) },
    mag: roundOpt(mag, 2),
    magBand,
    sizeArcmin,
    field: fieldBlock(hyg, position, radiusDeg, []),
    firstFour: id === 'pleiades',
    source: openNgcSource(names, files) + (rows.length > 1 ? '; centre = midpoint of the two objects, extent = centre separation + both radii (derived)' : ''),
    sourceUrl: `${OPENNGC_REPO}/blob/${OPENNGC_COMMIT}/database_files/${files.split(', ')[0]}`,
    licence: 'CC BY-SA 4.0 (OpenNGC); HYG: CC BY-SA 4.0',
    checked: CHECKED,
  };
}

// ---------------------------------------------------------------- main

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function fetchSources() {
  fs.mkdirSync(SRC_DIR, { recursive: true });
  for (const [name, { url }] of Object.entries(SOURCES)) {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } });
    if (!res.ok) throw new Error(`${res.status} ${url}`);
    fs.writeFileSync(path.join(SRC_DIR, name), Buffer.from(await res.arrayBuffer()));
  }
}

function readPinned(name) {
  const buf = fs.readFileSync(path.join(SRC_DIR, name));
  const digest = sha256(buf);
  if (digest !== SOURCES[name].sha256) throw new Error(`${name} sha256 ${digest} != pinned ${SOURCES[name].sha256}`);
  return buf.toString('utf8');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes('--fetch')) await fetchSources();
  readPinned('wdsweb_format.txt');
  const wdsText = readPinned('wdsweb_summ2.txt');
  const gz = fs.readFileSync(HYG_FILE);
  if (sha256(gz) !== HYG_SHA256) throw new Error(`hyg_v44.csv.gz sha256 != pinned ${HYG_SHA256}`);
  const hyg = parseHyg(zlib.gunzipSync(gz).toString('utf8'));

  const rowsByName = new Map();
  const fileByName = new Map();
  for (const [file, name] of [['NGC.csv', 'openngc-NGC.csv'], ['addendum.csv', 'openngc-addendum.csv']]) {
    for (const r of parseOpenNgcCsv(readPinned(name))) {
      if (!rowsByName.has(r.Name)) {
        rowsByName.set(r.Name, r);
        fileByName.set(r.Name, file);
      }
    }
  }

  const solar = solarTargets().map(({ _order, ...t }) => t);
  const doubles = DOUBLES.map((d) => buildDouble(d, hyg, wdsText));
  const deep = DEEP_SKY.map((d) => buildDeepSky(d, rowsByName, fileByName, hyg));
  const byId = new Map([...solar, ...doubles, ...deep].map((t) => [t.id, t]));
  // R1: the first four are moon, saturn, albireo, pleiades; then the rest in a fixed order.
  const firstFour = ['moon', 'saturn', 'albireo', 'pleiades'];
  const targets = [...firstFour.map((id) => byId.get(id)), ...[...byId.values()].filter((t) => !firstFour.includes(t.id))];

  const out = {
    version: 1,
    checked: CHECKED,
    epoch: 'J2000',
    hasWds: true,
    sources: {
      openngc: { repository: OPENNGC_REPO, commit: OPENNGC_COMMIT, commitDate: OPENNGC_COMMIT_DATE, licence: 'CC BY-SA 4.0', sha256: { 'NGC.csv': SOURCES['openngc-NGC.csv'].sha256, 'addendum.csv': SOURCES['openngc-addendum.csv'].sha256 } },
      wds: { file: SOURCES['wdsweb_summ2.txt'].url, fetched: CHECKED, sha256: SOURCES['wdsweb_summ2.txt'].sha256, note: 'US Naval Observatory; position angles are for the mean date of observation, not precessed to J2000' },
      hyg: { path: HYG_PATH, commit: HYG_COMMIT, sha256: HYG_SHA256, licence: 'CC BY-SA 4.0' },
    },
    fieldRule: `stars of HYG with ${FIELD_MAG_MIN} < mag <= ${FIELD_MAG_MAX} within max(${FIELD_MIN_RADIUS_DEG} deg, 1.5 x major axis / 2); doubles: stars within ${FIELD_EXCLUDE_ARCSEC} arcsec of any component are dropped`,
    starFields: STAR_FIELDS,
    omitted: OMITTED,
    targets,
  };
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, JSON.stringify(out) + '\n');
  const total = targets.reduce((n, t) => n + (t.field?.stars.length ?? 0), 0);
  console.log(`${targets.length} targets (${total} field stars) -> ${path.relative(ROOT, OUT_FILE)}`);
}
