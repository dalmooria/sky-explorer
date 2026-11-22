import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { loadPins, PINS_FILE } from './third-party-license-pins.mjs';
import { collectNotices, headerLine, missingMitParts, OUTPUT_NAME, writeLicenses } from './third-party-licenses.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const made = [];
afterAll(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'third-party-licenses-test-'));
  made.push(d);
  return d;
};
const sha = (b) => createHash('sha256').update(b).digest('hex');
const RULE = '-'.repeat(72);

/** The text under the header of `name` in a generated licences file, cut by this test (not by the tool). */
function sectionOf(fileText, name, version) {
  const head = `\n${RULE}\n${name} ${version}\n`;
  const at = fileText.indexOf(head);
  expect(at, `${name} ${version} is named in the generated file`).toBeGreaterThanOrEqual(0);
  const afterHead = fileText.indexOf(`\n${RULE}\n`, at + head.length);
  const start = afterHead + RULE.length + 2;
  const next = fileText.indexOf(`\n${RULE}\n`, start);
  return fileText.slice(start, next < 0 ? fileText.length : next);
}

describe('the real installed notices, pinned independently of the extractor', () => {
  // The pins (version, SHA-256, and the file they were computed from) are in tools/third-party-license-pins.json, shared with the release check.
  // A version bump must make these fail: the notice is then re-verified by reading the installed file, and the pin is recomputed.
  const PINS = loadPins(ROOT);
  const installed = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', name, 'package.json'), 'utf8')).version;
  const generated = () => fs.readFileSync(writeLicenses(tmp(), ROOT), 'utf8');

  it('the installed versions are the ones the pins were computed from', () => {
    expect(Object.keys(PINS).sort()).toEqual(['astronomy-engine', 'three']);
    for (const [name, pin] of Object.entries(PINS)) {
      expect(installed(name), `${name} is no longer ${pin.version}: re-verify its licence notice in node_modules and update its pin in ${PINS_FILE}`).toBe(pin.version);
    }
  });

  it('three: the section in the generated file is byte for byte node_modules/three/LICENSE', () => {
    const want = fs.readFileSync(path.join(ROOT, 'node_modules/three/LICENSE'));
    expect(PINS.three.computedFrom).toMatch(/^node_modules\/three\/LICENSE \(the whole file\)/);
    expect(sha(want), `node_modules/three/LICENSE changed: re-verify the notice and update its pin in ${PINS_FILE}`).toBe(PINS.three.sha256);
    const got = Buffer.from(sectionOf(generated(), 'three', installed('three')), 'utf8');
    expect(got.equals(want)).toBe(true);
  });

  it('astronomy-engine: the section equals lines 7–27 of the installed esm/astronomy.js (from "MIT License" to "SOFTWARE.")', () => {
    const lines = fs.readFileSync(path.join(ROOT, 'node_modules/astronomy-engine/esm/astronomy.js'), 'utf8').split('\n');
    // The markers and the range are written here, not taken from the tool.
    expect(lines[0]).toBe('/**');
    expect(lines[6]).toBe('    MIT License');
    expect(lines[26]).toBe('    SOFTWARE.');
    expect(lines[27]).toBe('*/');
    const want = lines.slice(6, 27).join('\n') + '\n';
    expect(PINS['astronomy-engine'].computedFrom).toMatch(/esm\/astronomy\.js .*lines 7-27/);
    expect(sha(want), `the astronomy-engine header changed: re-verify the notice and update its pin in ${PINS_FILE}`).toBe(PINS['astronomy-engine'].sha256);
    expect(sectionOf(generated(), 'astronomy-engine', installed('astronomy-engine'))).toBe(want);
  });

  it('every real notice has the four MIT parts', () => {
    for (const n of collectNotices(ROOT)) expect(missingMitParts(n.text), headerLine(n)).toEqual([]);
  });
});

describe('missingMitParts', () => {
  // Stand-in text with only the four phrases the guard looks for (not a licence).
  const FULL = 'Copyright (c) test\n\nPermission is hereby granted, test.\n\nThe above copyright notice and this\n    permission notice shall be included, test.\n\nTHE SOFTWARE IS PROVIDED "AS IS", test.\n';
  it('passes a text with all four parts, also when a phrase is wrapped and indented', () => {
    expect(missingMitParts(FULL)).toEqual([]);
  });
  it('names each missing part', () => {
    expect(missingMitParts(FULL.replace('Copyright (c) test', 'by test'))).toEqual(['a "Copyright" line']);
    expect(missingMitParts(FULL.replace('Permission is hereby granted', 'Permission granted'))).toEqual(['"Permission is hereby granted"']);
    expect(missingMitParts(FULL.replace('shall be included', 'is included'))).toEqual(['"The above copyright notice and this permission notice shall be included"']);
    expect(missingMitParts(FULL.replace('THE SOFTWARE IS PROVIDED', 'IT IS PROVIDED'))).toEqual(['"THE SOFTWARE IS PROVIDED"']);
    expect(missingMitParts('')).toHaveLength(4);
  });
  it('a "Copyright" word inside a sentence is not a Copyright line', () => {
    expect(missingMitParts(FULL.replace('Copyright (c) test', 'see the Copyright file'))).toEqual(['a "Copyright" line']);
  });
});

describe('malformed source headers fail the build tool', () => {
  // Stand-in header lines in the shape of a source licence comment (not a licence).
  const BODY = [
    '    MIT License',
    '',
    '    Copyright (c) test <someone@example.com>',
    '',
    '    Permission is hereby granted, free of charge, test.',
    '',
    '    The above copyright notice and this permission notice shall be included, test.',
    '',
    '    THE SOFTWARE IS PROVIDED "AS IS", test. IN NO EVENT, test, THE',
    '    SOFTWARE.',
  ];
  /** A fake root whose only dependency is astronomy-engine with the given esm/astronomy.js. */
  function rootWith(source) {
    const root = tmp();
    const put = (f, c) => {
      fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
      fs.writeFileSync(path.join(root, f), c);
    };
    put('package.json', JSON.stringify({ dependencies: { 'astronomy-engine': '2.0.0' } }));
    put('node_modules/astronomy-engine/package.json', JSON.stringify({ name: 'astronomy-engine', version: '2.0.0', license: 'MIT' }));
    put('node_modules/astronomy-engine/esm/astronomy.js', source);
    return root;
  }
  const fails = (source, message) => {
    const root = rootWith(source);
    expect(() => collectNotices(root)).toThrow(message);
    const dist = tmp();
    expect(() => writeLicenses(dist, root)).toThrow(message);
    expect(fs.existsSync(path.join(dist, OUTPUT_NAME))).toBe(false);
  };

  it('a well-formed header is taken from the initial comment (control)', () => {
    const root = rootWith(['/**', '    @preserve', '', ...BODY, '*/', 'export const x = 1;', ''].join('\n'));
    expect(collectNotices(root)[0].text).toBe(BODY.join('\n') + '\n');
  });
  it('a source with no licence header', () => {
    fails('export const x = 1;\n', /astronomy-engine: .*esm\/astronomy\.js.*comment/);
  });
  it('an initial comment with no licence in it', () => {
    fails('/** just a file comment */\nexport const x = 1;\n', /astronomy-engine: .*"MIT License"/);
  });
  it('a header truncated before its closing line', () => {
    fails(['/**', ...BODY.slice(0, 5), '*/', 'export const x = 1;', ''].join('\n'), /astronomy-engine: .*"SOFTWARE\."/);
  });
  it('a header truncated in the middle that still ends with "SOFTWARE."', () => {
    fails(['/**', ...BODY.slice(0, 6), BODY.at(-1), '*/', 'export const x = 1;', ''].join('\n'), /astronomy-engine: .*not a complete MIT notice.*The above copyright notice.*THE SOFTWARE IS PROVIDED/);
  });
  it('the licence words only later in the file, not in the initial comment', () => {
    fails(['/** a file comment */', 'export const x = 1;', '/*', ...BODY, '*/', ''].join('\n'), /astronomy-engine: .*"MIT License"/);
  });
  it('the licence words later in the file, with no comment at the top', () => {
    fails(['export const x = 1;', '/*', ...BODY, '*/', ''].join('\n'), /astronomy-engine: .*comment/);
  });
});
