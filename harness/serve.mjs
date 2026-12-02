#!/usr/bin/env node
/**
 * Step 1 local static server serving the test harness and WASM modules
 * with required COOP/COEP headers (needed for SharedArrayBuffer and WASM pthreads).
 *
 * Usage:
 *   node harness/serve.mjs [--port 8080]
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.dat': 'application/octet-stream',
  '.mem': 'application/octet-stream',
  '.map': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mpg': 'video/mpeg',
  '.wav': 'audio/wav',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
};

const ALLOWED_PREFIXES = ['/harness/', '/runtime/', '/build/web/'];

function parseArgs(argv) {
  let port = Number(process.env.PORT || 8080);
  for (let i = 0; i < argv.length; i++) {
    if ((argv[i] === '--port' || argv[i] === '-p') && argv[i + 1]) {
      port = Number(argv[++i]);
    }
  }
  return { port };
}

function coopCoepHeaders(extra = {}) {
  return {
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Embedder-Policy': 'require-corp',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Cache-Control': 'no-cache',
    ...extra,
  };
}

function loadEnvConfig(rootDir) {
  const vars = {};
  for (const name of ['.env', '.env.local']) {
    const p = path.join(rootDir, name);
    if (!fs.existsSync(p)) continue;
    for (const raw of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      vars[key] = val;
    }
  }
  return {
    cdnBaseUrl: process.env.BT3_CDN_URL || vars.BT3_CDN_URL || '',
    netServiceUrl: process.env.BT3_NET_URL || vars.BT3_NET_URL || '',
  };
}

export function createHarnessServer(rootDir = ROOT) {
  const webDistDir = path.join(rootDir, 'web', 'dist');
  const webIndex = path.join(webDistDir, 'index.html');

  const serveFile = (fullPath, req, res) => {
    fs.stat(fullPath, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404, coopCoepHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
        res.end('404 Not Found\n');
        return;
      }

      const ext = path.extname(fullPath).toLowerCase();
      const mime = MIME_TYPES[ext] || 'application/octet-stream';
      const headers = coopCoepHeaders({
        'Content-Type': mime,
        'Content-Length': String(st.size),
      });

      res.writeHead(200, headers);
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(fullPath).pipe(res);
    });
  };

  return http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = decodeURIComponent(reqUrl.pathname);

    if (pathname === '/harness') {
      res.writeHead(302, coopCoepHeaders({ Location: '/harness/index.html' }));
      res.end();
      return;
    }

    if (pathname === '/') {
      if (fs.existsSync(webIndex)) {
        serveFile(webIndex, req, res);
        return;
      }
      res.writeHead(302, coopCoepHeaders({ Location: '/harness/index.html' }));
      res.end();
      return;
    }

    if (pathname === '/config.json' || pathname === '/harness/config.json') {
      const payload = Buffer.from(JSON.stringify(loadEnvConfig(rootDir)));
      res.writeHead(200, coopCoepHeaders({
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': String(payload.length),
        'Cache-Control': 'no-store',
      }));
      res.end(req.method === 'HEAD' ? undefined : payload);
      return;
    }

    if (!ALLOWED_PREFIXES.some((p) => pathname.startsWith(p))) {
      // Check built frontend assets under web/dist/, falling back to index.html for clean SPA routes
      if (fs.existsSync(webIndex)) {
        const distRel = path.posix.normalize(pathname).replace(/^\/+/, '');
        const distFull = path.resolve(webDistDir, distRel);
        if (distFull.startsWith(webDistDir + path.sep) && fs.existsSync(distFull) && fs.statSync(distFull).isFile()) {
          serveFile(distFull, req, res);
          return;
        }
        if (!path.extname(pathname)) {
          serveFile(webIndex, req, res);
          return;
        }
      }
      res.writeHead(403, coopCoepHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
      res.end('403 Forbidden\n');
      return;
    }

    const safeRel = path.posix.normalize(pathname).replace(/^\/+/, '');
    const fullPath = path.resolve(rootDir, safeRel);
    if (!fullPath.startsWith(rootDir + path.sep)) {
      res.writeHead(403, coopCoepHeaders({ 'Content-Type': 'text/plain; charset=utf-8' }));
      res.end('403 Forbidden\n');
      return;
    }

    serveFile(fullPath, req, res);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const { port } = parseArgs(process.argv.slice(2));
  const server = createHarnessServer(ROOT);
  server.listen(port, '0.0.0.0', () => {
    console.log(`[harness] COOP/COEP server listening on http://localhost:${port}/harness/index.html`);
  });
}
