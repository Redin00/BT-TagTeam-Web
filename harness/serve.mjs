#!/usr/bin/env node
/**
 * Server statico locale Step 1 per servire l'harness di test e i moduli WASM
 * con header obbligatori COOP/COEP (richiesti da SharedArrayBuffer e pthreads WASM).
 *
 * Uso:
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
  '.mpg': 'video/mpeg',
  '.wav': 'audio/wav',
  '.ttf': 'font/ttf',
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

export function createHarnessServer(rootDir = ROOT) {
  return http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    let pathname = decodeURIComponent(reqUrl.pathname);

    if (pathname === '/' || pathname === '/harness') {
      res.writeHead(302, coopCoepHeaders({ Location: '/harness/index.html' }));
      res.end();
      return;
    }

    if (!ALLOWED_PREFIXES.some((p) => pathname.startsWith(p))) {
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
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const { port } = parseArgs(process.argv.slice(2));
  const server = createHarnessServer(ROOT);
  server.listen(port, '0.0.0.0', () => {
    console.log(`[harness] COOP/COEP server attivo su http://localhost:${port}/harness/index.html`);
  });
}
