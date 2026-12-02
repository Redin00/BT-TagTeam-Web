import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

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
  '.svg': 'image/svg+xml',
  '.mpg': 'video/mpeg',
  '.wav': 'audio/wav',
  '.ttf': 'font/ttf',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
};

function loadRootEnvConfig() {
  const envPath = path.join(REPO_ROOT, '.env');
  const fileVars = {};
  try {
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      fileVars[key] = val;
    }
  } catch {
    // Optional .env file
  }
  return {
    cdnBaseUrl: process.env.BT3_CDN_URL ?? fileVars.BT3_CDN_URL ?? '',
    netServiceUrl: process.env.BT3_NET_URL ?? fileVars.BT3_NET_URL ?? 'http://localhost:8787',
  };
}

function bt3StaticAndIsolationPlugin() {
  const staticPrefixes = ['/build/web/', '/runtime/', '/harness/'];
  return {
    name: 'bt3-static-and-isolation',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

        const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
        if (urlPath === '/config.json' || urlPath === '/harness/config.json') {
          const payload = Buffer.from(JSON.stringify(loadRootEnvConfig()));
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Content-Length', String(payload.length));
          res.setHeader('Cache-Control', 'no-store');
          res.end(req.method === 'HEAD' ? undefined : payload);
          return;
        }

        if (staticPrefixes.some((p) => urlPath.startsWith(p))) {
          const full = path.resolve(REPO_ROOT, urlPath.slice(1));
          if (full.startsWith(REPO_ROOT + path.sep) && fs.existsSync(full) && fs.statSync(full).isFile()) {
            const ext = path.extname(full).toLowerCase();
            res.statusCode = 200;
            res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
            if (ext === '.wasm' || ext === '.dat' || ext === '.mem') {
              res.setHeader('Cache-Control', 'no-cache');
            }
            if (req.method === 'HEAD') {
              res.setHeader('Content-Length', String(fs.statSync(full).size));
              res.end();
              return;
            }
            fs.createReadStream(full).pipe(res);
            return;
          }
        }
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), bt3StaticAndIsolationPlugin()],
  resolve: {
    alias: {
      '@runtime': path.resolve(REPO_ROOT, 'runtime'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    fs: {
      allow: [REPO_ROOT],
    },
  },
});
