// Writes dist/THIRD-PARTY-LICENSES.txt: for each runtime dependency of package.json, its name, the installed version and its licence text,
// copied unchanged from the installed package (nothing is typed here). Run after `vite build` (npm run build does).
// A dependency without a rule below, or a notice that does not look like an MIT notice, fails the build, so a new dependency or an upstream
// change cannot ship without its notice.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const OUTPUT_NAME = 'THIRD-PARTY-LICENSES.txt';

/**
 * Where each dependency's notice comes from, inside node_modules/<name>/.
 * 'file': the whole file. 'header': the licence lines of the comment at the top of a source file, from the line "MIT License" to the line "SOFTWARE.", lines unchanged.
 */
export const RULES = {
  three: { kind: 'file', file: 'LICENSE' },
  'astronomy-engine': { kind: 'header', file: 'esm/astronomy.js' },
};

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

function extractHeader(text, where) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => /^\s*MIT License\s*$/.test(l));
  if (start < 0) throw new Error(`${where}: no "MIT License" line`);
  const end = lines.findIndex((l, i) => i > start && /^\s*SOFTWARE\.\s*$/.test(l));
  if (end < 0) throw new Error(`${where}: no closing "SOFTWARE." line`);
  return lines.slice(start, end + 1).join('\n') + '\n';
}

/** [{ name, version, license, source, text }] for every entry of `dependencies` in root/package.json. Throws when a notice cannot be taken. */
export function collectNotices(root = ROOT) {
  const deps = Object.keys(readJson(path.join(root, 'package.json')).dependencies ?? {});
  return deps.map((name) => {
    const rule = RULES[name];
    if (!rule) throw new Error(`${name}: no rule says where its licence notice comes from (add one to tools/third-party-licenses.mjs)`);
    const dir = path.join(root, 'node_modules', name);
    const pkg = readJson(path.join(dir, 'package.json'));
    const source = `node_modules/${name}/${rule.file}`;
    let raw;
    try {
      raw = fs.readFileSync(path.join(dir, rule.file), 'utf8');
    } catch (e) {
      throw new Error(`${name}: cannot read ${source} (${e.message})`);
    }
    const text = rule.kind === 'header' ? extractHeader(raw, source) : raw;
    if (!text.includes('Permission is hereby granted') || !/Copyright/.test(text)) throw new Error(`${name}: ${source} has no "Permission is hereby granted" and "Copyright" text`);
    return { name, version: pkg.version, license: pkg.license, source, text };
  });
}

export const headerLine = (n) => `${n.name} ${n.version}`;
export const LICENSES_INTRO = 'Licences of the third-party software that this app contains.\nEach text below is copied unchanged from the installed package named under it.\n';

/** The block of one dependency: a header (name, installed version, licence, source file) and then its text unchanged. */
export function renderNotice(n) {
  const rule = '-'.repeat(72);
  return `\n${rule}\n${headerLine(n)}\nLicence: ${n.license}\nText copied from: ${n.source}\n${rule}\n${n.text}`;
}

export const renderLicenses = (notices) => LICENSES_INTRO + notices.map(renderNotice).join('');

export function writeLicenses(dist, root = ROOT) {
  const out = path.join(dist, OUTPUT_NAME);
  fs.writeFileSync(out, renderLicenses(collectNotices(root)));
  return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    console.log(`wrote ${path.relative(ROOT, writeLicenses(path.join(ROOT, 'dist')))}`);
  } catch (e) {
    console.error(`third-party licences: ${e.message}`);
    process.exit(1);
  }
}
