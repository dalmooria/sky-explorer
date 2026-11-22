// Writes dist/THIRD-PARTY-LICENSES.txt: for each runtime dependency of package.json, its name, the installed version and its licence text,
// copied unchanged from the installed package (nothing is typed here). Run after `vite build` (npm run build does).
// A dependency without a rule below, or a notice without all four parts of an MIT notice (missingMitParts), fails the build, so a new dependency or an
// upstream change cannot ship without its notice.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const OUTPUT_NAME = 'THIRD-PARTY-LICENSES.txt';

/**
 * Where each dependency's notice comes from, inside node_modules/<name>/.
 * 'file': the whole file. 'header': the licence lines of the comment the source file starts with (only that comment), from the line "MIT License" to the
 * line "SOFTWARE.", lines unchanged. A file that does not start with a comment holding both lines fails.
 */
export const RULES = {
  three: { kind: 'file', file: 'LICENSE' },
  'astronomy-engine': { kind: 'header', file: 'esm/astronomy.js' },
};

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

/**
 * The four parts every MIT notice has, checked on the text itself (not on how it was cut out): a line starting with "Copyright", and three phrases,
 * compared with runs of white space made one space (the notices wrap and indent their lines). Returns the names of the missing parts.
 */
export const MIT_PARTS = [
  { name: 'a "Copyright" line', present: (text) => /^[ \t]*Copyright\b/m.test(text) },
  ...['Permission is hereby granted', 'The above copyright notice and this permission notice shall be included', 'THE SOFTWARE IS PROVIDED'].map((phrase) => ({
    name: `"${phrase}"`,
    present: (text) => text.replace(/\s+/g, ' ').includes(phrase),
  })),
];
export const missingMitParts = (text) => MIT_PARTS.filter((p) => !p.present(text)).map((p) => p.name);

/** The licence lines of the comment the file starts with (leading white space allowed). Anything after that comment is never read. */
function extractHeader(text, where) {
  const body = text.replace(/^\uFEFF/, '');
  const open = body.match(/^\s*\/\*/);
  if (!open) throw new Error(`${where} does not start with a comment, so it has no licence header`);
  const close = body.indexOf('*/', open[0].length);
  if (close < 0) throw new Error(`${where}: the comment at the top is not closed`);
  const lines = body.slice(open[0].length, close).split('\n');
  const start = lines.findIndex((l) => /^\s*MIT License\s*$/.test(l));
  if (start < 0) throw new Error(`${where}: the comment at the top has no "MIT License" line`);
  const end = lines.findIndex((l, i) => i > start && /^\s*SOFTWARE\.\s*$/.test(l));
  if (end < 0) throw new Error(`${where}: the comment at the top has no closing "SOFTWARE." line`);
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
    const text = rule.kind === 'header' ? extractHeader(raw, `${name}: ${source}`) : raw;
    const missing = missingMitParts(text);
    if (missing.length > 0) throw new Error(`${name}: the notice from ${source} is not a complete MIT notice: it has no ${missing.join(', no ')}`);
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
