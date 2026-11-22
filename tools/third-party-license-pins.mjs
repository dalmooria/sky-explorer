// SHA-256 pins of the licence notices that ship in dist/THIRD-PARTY-LICENSES.txt, one per runtime dependency and for one installed version.
// The pins live in tools/third-party-license-pins.json. Each was computed from the installed file named in its `computedFrom` (the file, and for a
// source header the line range and its first and last lines), never from typed licence text. The release check (check-release.mjs) and the tests
// (third-party-licenses.test.mjs) both read them from here, so the release check alone catches a notice that the extractor cut short or that
// changed upstream. On a version bump: open the installed file, re-verify the notice, recompute the hash from it and update the entry.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const PINS_FILE = 'tools/third-party-license-pins.json';

/** { [name]: { version, sha256, computedFrom } } from root/tools/third-party-license-pins.json. */
export const loadPins = (root) => JSON.parse(fs.readFileSync(path.join(root, PINS_FILE), 'utf8'));

export const noticeSha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

/** Problems of one notice section against its pin: no pin, a different installed version, or a different hash. [] when it matches. */
export function pinProblems(name, version, text, pins) {
  const pin = pins[name];
  const verify = `re-verify the upstream notice in node_modules/${name}, then recompute its pin in ${PINS_FILE}`;
  if (!pin) return [`${name}: no pinned SHA-256 for its licence notice: ${verify}`];
  if (pin.version !== version) return [`${name} ${version} is installed but the pin is for ${pin.version}: ${verify}`];
  if (noticeSha256(text) !== pin.sha256) return [`${name} ${version}: the notice differs from the pinned SHA-256 (${pin.computedFrom}): ${verify}`];
  return [];
}
