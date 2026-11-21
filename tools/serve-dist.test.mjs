import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOOPBACK, contentTypeFor, parseHeadersFile, parseArgs, startServer } from './serve-dist.mjs';

let parent;
let server;
let port;

const HEADERS = `# comment
/*
  Content-Security-Policy: default-src 'self'; frame-ancestors 'none'
  Referrer-Policy: no-referrer
  X-Content-Type-Options: nosniff
  Permissions-Policy: geolocation=(self)

/other/*
  X-Only-Other: yes
`;

beforeAll(async () => {
  parent = fs.mkdtempSync(path.join(os.tmpdir(), 'serve-dist-test-'));
  const dist = path.join(parent, 'dist');
  fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(dist, 'data/art'), { recursive: true });
  fs.writeFileSync(path.join(parent, 'secret.txt'), 'SECRET');
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>t</title>');
  fs.writeFileSync(path.join(dist, 'assets/a.js'), 'export{}');
  fs.writeFileSync(path.join(dist, 'assets/a.css'), 'body{}');
  fs.writeFileSync(path.join(dist, 'data/x.json'), '{}');
  fs.writeFileSync(path.join(dist, 'data/art/a.webp'), 'w');
  fs.writeFileSync(path.join(dist, 'p.png'), 'p');
  fs.writeFileSync(path.join(dist, 'i.svg'), '<svg/>');
  fs.writeFileSync(path.join(dist, 'f.woff2'), 'f');
  fs.writeFileSync(path.join(dist, 'f.ttf'), 'f');
  fs.writeFileSync(path.join(dist, 'm.wasm'), 'm');
  fs.writeFileSync(path.join(dist, 'n.txt'), 'n');
  fs.writeFileSync(path.join(dist, 'unknown.xyz'), 'u');
  fs.writeFileSync(path.join(dist, '_headers'), HEADERS);
  fs.symlinkSync(path.join(parent, 'secret.txt'), path.join(dist, 'link.txt'));
  server = await startServer({ dist, port: 0 });
  port = server.address().port;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  fs.rmSync(parent, { recursive: true, force: true });
});

/** Raw request so that the path is sent exactly as written (fetch would normalise it). */
function req(rawPath, method = 'GET') {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: LOOPBACK, port, path: rawPath, method }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    r.on('error', reject);
    r.end();
  });
}

describe('parseHeadersFile', () => {
  it('reads only the /* block', () => {
    expect(parseHeadersFile(HEADERS)).toEqual({
      'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Permissions-Policy': 'geolocation=(self)',
    });
  });
  it('returns nothing when there is no /* block', () => {
    expect(parseHeadersFile('/a/*\n  X: 1\n')).toEqual({});
  });
});

describe('contentTypeFor', () => {
  it.each([
    ['a.html', 'text/html'], ['a.js', 'text/javascript'], ['a.css', 'text/css'], ['a.json', 'application/json'],
    ['a.webp', 'image/webp'], ['a.png', 'image/png'], ['a.svg', 'image/svg+xml'], ['a.woff2', 'font/woff2'],
    ['a.ttf', 'font/ttf'], ['a.wasm', 'application/wasm'], ['a.txt', 'text/plain'], ['a.jpg', 'image/jpeg'],
  ])('%s -> %s', (f, t) => {
    expect(contentTypeFor(f)).toMatch(new RegExp(`^${t.replace('+', '\\+')}`));
  });
  it('falls back to octet-stream', () => {
    expect(contentTypeFor('a.xyz')).toBe('application/octet-stream');
  });
});

describe('serving', () => {
  it('serves index.html at / with the headers from _headers', async () => {
    const r = await req('/');
    expect(r.status).toBe(200);
    expect(r.body).toContain('<title>t</title>');
    expect(r.headers['content-type']).toMatch(/^text\/html/);
    expect(r.headers['content-security-policy']).toBe("default-src 'self'; frame-ancestors 'none'");
    expect(r.headers['referrer-policy']).toBe('no-referrer');
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['permissions-policy']).toBe('geolocation=(self)');
    expect(r.headers['x-only-other']).toBeUndefined();
  });
  it('puts the headers on an asset and on a 404 too, with the right content type', async () => {
    const a = await req('/assets/a.js');
    expect(a.status).toBe(200);
    expect(a.headers['content-type']).toMatch(/^text\/javascript/);
    expect(a.headers['x-content-type-options']).toBe('nosniff');
    const m = await req('/nope.js');
    expect(m.status).toBe(404);
    expect(m.headers['x-content-type-options']).toBe('nosniff');
  });
  it('serves nested files and ignores the query string', async () => {
    expect((await req('/data/art/a.webp?x=1')).headers['content-type']).toBe('image/webp');
  });
  it('HEAD has the headers and no body', async () => {
    const r = await req('/assets/a.css', 'HEAD');
    expect(r.status).toBe(200);
    expect(r.body).toBe('');
    expect(r.headers['content-length']).toBe('6');
  });
  it.each(['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'])('refuses %s', async (m) => {
    const r = await req('/', m);
    expect(r.status).toBe(405);
    expect(r.headers.allow).toBe('GET, HEAD');
  });
  it.each([
    '/..%2fsecret.txt',
    '/..%2Fsecret.txt',
    '/%2e%2e%2fsecret.txt',
    '/%2e%2e/secret.txt',
    '/%252e%252e%252fsecret.txt',
    '/..%252fsecret.txt',
    '/assets/..%2f..%2fsecret.txt',
    '/..%5csecret.txt',
    '/%2e%2e%5csecret.txt',
    '/%00',
    '/assets/%00.js',
    '/%',
    '/link.txt',
  ])('refuses %s and never returns the file outside dist', async (p) => {
    const r = await req(p);
    expect([400, 403, 404]).toContain(r.status);
    expect(r.body).not.toContain('SECRET');
  });
  it('a directory without index.html is 404, not a listing', async () => {
    expect((await req('/assets/')).status).toBe(404);
  });
});

describe('parseArgs', () => {
  it('has safe defaults', () => {
    expect(parseArgs([])).toMatchObject({ host: LOOPBACK, port: 4180, https: false });
  });
  it('reads host, port and https options', () => {
    expect(parseArgs(['--host', '0.0.0.0', '--port', '4175', '--https', '--cert', 'c.pem', '--key', 'k.pem'])).toMatchObject({
      host: '0.0.0.0', port: 4175, https: true, cert: 'c.pem', key: 'k.pem',
    });
  });
  it('rejects a bad port, an unknown option, and --https without cert and key', () => {
    expect(() => parseArgs(['--port', 'abc'])).toThrow();
    expect(() => parseArgs(['--port', '70000'])).toThrow();
    expect(() => parseArgs(['--nope'])).toThrow();
    expect(() => parseArgs(['--https'])).toThrow(/--cert/);
  });
});
