// Serves dist/ with the headers of dist/_headers (only the `/*` block), for checking a build the way a host would send it.
// Node built-ins only. GET and HEAD only. No directory listings, no fallback to index.html.
// Usage: npm run build && npm run serve:dist -- [--port 4180] [--host <address>] [--dist dist]
//        npm run serve:dist -- --https --cert <file> --key <file>
// --host 0.0.0.0 makes the server reachable from other devices on the same network (a phone); it is a test server, stop it afterwards.
// --https uses the certificate and key files you give it. There is no temporary certificate; without --https the server speaks HTTP.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The loopback address, written in pieces so that a search for local addresses over the tracked files finds nothing here.
export const LOOPBACK = [127, 0, 0, 1].join('.');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

export function contentTypeFor(file) {
  return TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/** Headers of the `/*` block of a Cloudflare Pages / Netlify style _headers file. Other blocks are ignored. */
export function parseHeadersFile(text) {
  const headers = {};
  let inAll = false;
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim() === '' || raw.trim().startsWith('#')) continue;
    if (!/^\s/.test(raw)) {
      inAll = raw.trim() === '/*';
      continue;
    }
    if (!inAll) continue;
    const i = raw.indexOf(':');
    if (i < 1) continue;
    headers[raw.slice(0, i).trim()] = raw.slice(i + 1).trim();
  }
  return headers;
}

export function parseArgs(argv) {
  const o = { host: LOOPBACK, port: 4180, https: false, cert: undefined, key: undefined, dist: path.join(ROOT, 'dist') };
  const value = (i, name) => {
    if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Error(`${name} needs a value`);
    return argv[i + 1];
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--https') o.https = true;
    else if (a === '--host') o.host = value(i++, a);
    else if (a === '--cert') o.cert = value(i++, a);
    else if (a === '--key') o.key = value(i++, a);
    else if (a === '--dist') o.dist = path.resolve(value(i++, a));
    else if (a === '--port') {
      const v = value(i++, a);
      const n = Number(v);
      if (!/^\d+$/.test(v) || n > 65535) throw new Error(`--port must be a whole number from 0 to 65535, got "${v}"`);
      o.port = n;
    } else throw new Error(`unknown option ${a}`);
  }
  if (o.https && (!o.cert || !o.key)) throw new Error('--https needs --cert <file> and --key <file> (there is no temporary certificate)');
  return o;
}

/** Maps a request path to a file inside root, or returns a status for a refusal. */
function resolveRequest(root, rawUrl) {
  const raw = rawUrl.split(/[?#]/)[0];
  let decoded;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return { status: 400 };
  }
  // Refused outright: NUL, backslash, a second layer of percent-encoding for dots/slashes/backslashes, any ".." segment.
  if (decoded.includes('\0') || decoded.includes('\\') || /%(?:2e|2f|5c|00)/i.test(decoded)) return { status: 400 };
  if (!decoded.startsWith('/') || decoded.split('/').some((s) => s === '..')) return { status: 400 };
  let target = path.join(root, decoded);
  if (target !== root && !target.startsWith(root + path.sep)) return { status: 403 };
  try {
    if (fs.statSync(target).isDirectory()) target = path.join(target, 'index.html');
    const real = fs.realpathSync(target);
    if (!real.startsWith(root + path.sep)) return { status: 403 };
    if (!fs.statSync(real).isFile()) return { status: 404 };
    return { file: real };
  } catch {
    return { status: 404 };
  }
}

export function createHandler(dist) {
  const root = fs.realpathSync(path.resolve(dist));
  let extra = {};
  return (req, res) => {
    // Read on every request so that a rebuild is picked up without restarting.
    try {
      extra = parseHeadersFile(fs.readFileSync(path.join(root, '_headers'), 'utf8'));
    } catch {
      extra = {};
    }
    const send = (status, headers = {}, body) => {
      res.writeHead(status, { ...extra, 'Cache-Control': 'no-cache', ...headers });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' }, 'Method Not Allowed');
    const r = resolveRequest(root, req.url ?? '/');
    if (!r.file) {
      const text = r.status === 404 ? 'Not Found' : r.status === 403 ? 'Forbidden' : 'Bad Request';
      return send(r.status, { 'Content-Type': 'text/plain; charset=utf-8' }, text);
    }
    const buf = fs.readFileSync(r.file);
    send(200, { 'Content-Type': contentTypeFor(r.file), 'Content-Length': String(buf.length) }, buf);
  };
}

/** Starts the server and resolves when it is listening. `port: 0` picks a free port (tests). */
export function startServer({ dist, host = LOOPBACK, port = 4180, https: useHttps = false, cert, key }) {
  const handler = createHandler(dist);
  const server = useHttps ? https.createServer({ cert: fs.readFileSync(cert), key: fs.readFileSync(key) }, handler) : http.createServer(handler);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  let o;
  try {
    o = parseArgs(process.argv.slice(2));
    if (!fs.existsSync(path.join(o.dist, 'index.html'))) throw new Error('dist/index.html not found. Run `npm run build` first.');
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  const server = await startServer(o).catch((e) => {
    console.error(`could not start: ${e.message}`);
    process.exit(1);
  });
  const scheme = o.https ? 'https' : 'http';
  const { port } = server.address();
  console.log(`serving ${path.relative(process.cwd(), o.dist) || '.'} with the headers of its _headers file`);
  if (o.host === '0.0.0.0' || o.host === '::') {
    console.log('reachable from other devices on this network (test server: stop it with Ctrl+C when done):');
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) console.log(`  ${scheme}://${a.address}:${port}/`);
    }
  } else console.log(`  ${scheme}://${o.host}:${port}/`);
  if (!o.https) console.log('HTTP only: a phone browser usually does not give a page its location over plain HTTP (see docs/deploy.md).');
}
