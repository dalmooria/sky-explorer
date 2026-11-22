import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { build, createServer } from 'vite';
import { parseHeadersFile } from './serve-dist.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const POLICY =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'";
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sky-csp-build-'));
afterAll(() => fs.rmSync(out, { recursive: true, force: true }));

describe('public/_headers', () => {
  const h = parseHeadersFile(fs.readFileSync(path.join(ROOT, 'public/_headers'), 'utf8'));
  it('starts with the /* block and carries the policy plus frame-ancestors', () => {
    expect(fs.readFileSync(path.join(ROOT, 'public/_headers'), 'utf8').split('\n')[0]).toBe('/*');
    expect(h['Content-Security-Policy']).toBe(`${POLICY}; frame-ancestors 'none'`);
  });
  it('carries the other three headers', () => {
    expect(h['Referrer-Policy']).toBe('no-referrer');
    expect(h['X-Content-Type-Options']).toBe('nosniff');
    expect(h['Permissions-Policy']).toBe('geolocation=(self)');
  });
});

describe('the CSP meta', () => {
  it('is in the built index.html (without frame-ancestors), before any script, and in dist/_headers too', async () => {
    await build({ root: ROOT, logLevel: 'silent', build: { outDir: out, emptyOutDir: true, reportCompressedSize: false } });
    const html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
    const m = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/);
    // Vite writes ' as &#39; inside the attribute; the browser reads it back as '.
    expect(m?.[1].replace(/&#39;/g, "'")).toBe(POLICY);
    const at = html.indexOf('Content-Security-Policy');
    for (const tag of ['<script', '<style', '<link']) {
      const positions = [...html.matchAll(new RegExp(tag, 'g'))].map((m) => m.index);
      expect(positions.length, tag).toBeGreaterThan(0);
      for (const i of positions) expect(at, tag).toBeLessThan(i);
    }
    expect(html).not.toContain('frame-ancestors');
    expect(fs.existsSync(path.join(out, '_headers'))).toBe(true);
  }, 60000);

  it('is not in what the dev server serves (a websocket would be blocked by connect-src)', async () => {
    const server = await createServer({ root: ROOT, logLevel: 'silent', server: { middlewareMode: true }, appType: 'custom' });
    try {
      const html = await server.transformIndexHtml('/', fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'));
      expect(html).not.toContain('Content-Security-Policy');
    } finally {
      await server.close();
    }
  }, 60000);
});

describe('what the policy leaves out', () => {
  it('has no blob: anywhere and no worker-src (the app has neither an image nor a worker from a blob URL)', () => {
    expect(POLICY).not.toContain('blob:');
    expect(POLICY).not.toContain('worker-src');
    const h = parseHeadersFile(fs.readFileSync(path.join(ROOT, 'public/_headers'), 'utf8'));
    expect(h['Content-Security-Policy']).not.toContain('blob:');
    expect(h['Content-Security-Policy']).not.toContain('worker-src');
  });
  it('the app source has no Worker and no image element or CSS image from a blob URL', () => {
    const files = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(ts|css)$/.test(e.name) && !/\.test\.ts$/.test(e.name)) files.push(p);
      }
    };
    walk(path.join(ROOT, 'src'));
    const text = files.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
    expect(text).not.toMatch(/new\s+(?:Shared)?Worker\s*\(/);
    // the only createObjectURL is the journal download link
    const uses = files.filter((f) => /createObjectURL/.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(ROOT, f));
    expect(uses).toEqual(['src/ui/journal-screen.ts']);
  });
});
