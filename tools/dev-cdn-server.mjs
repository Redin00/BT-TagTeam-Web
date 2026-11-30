#!/usr/bin/env node
/**
 * Server CDN locale con pieno supporto RFC 7233 HTTP Range Requests (206 Partial Content),
 * header CORS + Cross-Origin-Resource-Policy: cross-origin per browser COEP/COOP, e modalità
 * `--synthetic` per testare lo streaming AFS + manifest senza ISO protette da copyright.
 *
 * Uso:
 *   node tools/dev-cdn-server.mjs --dir ./cdn-assets --port 8788
 *   node tools/dev-cdn-server.mjs --synthetic --port 8788
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

export function buildSyntheticCdnData() {
  // Crea un archivio AFS sintetico valido con 3 voci di test (header + TOC + payload allineati a 2048 byte)
  const count = 3;
  const headerSize = 2048;
  const entry0 = Buffer.alloc(4096, 0xA5);
  const entry1 = Buffer.from('BT3_SYNTHETIC_ARENA_CHUNK_' + 'Z'.repeat(3000));
  const entry2 = Buffer.from('BT3_SYNTHETIC_CHAR_CHUNK_' + 'G'.repeat(5000));

  const off0 = headerSize;
  const off1 = off0 + Math.ceil(entry0.length / 2048) * 2048;
  const off2 = off1 + Math.ceil(entry1.length / 2048) * 2048;
  const totalSize = off2 + Math.ceil(entry2.length / 2048) * 2048;

  const afsBuf = Buffer.alloc(totalSize);
  afsBuf.write('AFS\0', 0, 'ascii');
  afsBuf.writeUInt32LE(count, 4);
  afsBuf.writeUInt32LE(off0, 8);
  afsBuf.writeUInt32LE(entry0.length, 12);
  afsBuf.writeUInt32LE(off1, 16);
  afsBuf.writeUInt32LE(entry1.length, 20);
  afsBuf.writeUInt32LE(off2, 24);
  afsBuf.writeUInt32LE(entry2.length, 28);

  entry0.copy(afsBuf, off0);
  entry1.copy(afsBuf, off1);
  entry2.copy(afsBuf, off2);

  const syntheticBoot = Buffer.from('SYNTHETIC_BOOT_TABLES_V1_' + '0123456789ABCDEF'.repeat(128));
  const manifest = {
    version: 'synthetic-1',
    synthetic: true,
    afs: [
      {
        part: 'pzs3us0',
        urlPath: 'disc/DATA/PZS3US0.AFS',
        size: afsBuf.length,
        count,
        tocBytes: 8 + count * 8,
      },
    ],
    files: [
      {
        rel: 'synthetic-boot.bin',
        urlPath: 'synthetic-boot.bin',
        size: syntheticBoot.length,
        sha256: crypto.createHash('sha256').update(syntheticBoot).digest('hex'),
      },
    ],
  };

  return new Map([
    ['manifest.json', Buffer.from(JSON.stringify(manifest, null, 2))],
    ['disc/DATA/PZS3US0.AFS', afsBuf],
    ['synthetic-boot.bin', syntheticBoot],
  ]);
}

function applyCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, If-None-Match, Content-Type');
  res.setHeader('Access-Control-Expose-Headers', 'Accept-Ranges, Content-Range, Content-Length, ETag');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Accept-Ranges', 'bytes');
}

export function createCdnServer({ dir = null, synthetic = false } = {}) {
  const synthMap = synthetic ? buildSyntheticCdnData() : null;
  const rootDir = dir ? path.resolve(dir) : null;

  return http.createServer((req, res) => {
    applyCorsHeaders(res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      res.end('Method Not Allowed');
      return;
    }

    const reqUrl = new URL(req.url, 'http://localhost');
    const rel = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, '');
    if (!rel || rel.includes('..')) {
      res.writeHead(400);
      res.end('Bad Path');
      return;
    }

    let size = 0;
    let getSlice = null;

    if (synthMap && synthMap.has(rel)) {
      const buf = synthMap.get(rel);
      size = buf.length;
      getSlice = (start, end) => buf.subarray(start, end + 1);
    } else if (rootDir) {
      const full = path.resolve(rootDir, rel);
      if (!full.startsWith(rootDir) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      size = fs.statSync(full).size;
      getSlice = (start, end) => {
        const len = end - start + 1;
        const out = Buffer.allocUnsafe(len);
        const fd = fs.openSync(full, 'r');
        try {
          fs.readSync(fd, out, 0, len, start);
        } finally {
          fs.closeSync(fd);
        }
        return out;
      };
    } else {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    const mime = rel.endsWith('.json') ? 'application/json' : 'application/octet-stream';
    const rangeHeader = req.headers.range;

    if (rangeHeader) {
      const m = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
      if (!m) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` });
        res.end();
        return;
      }
      const start = Number.parseInt(m[1], 10);
      const end = m[2] ? Math.min(Number.parseInt(m[2], 10), size - 1) : size - 1;
      if (start >= size || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` });
        res.end();
        return;
      }
      const chunkLen = end - start + 1;
      res.writeHead(206, {
        'Content-Type': mime,
        'Content-Length': chunkLen,
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Cache-Control': rel.endsWith('.json') ? 'no-cache' : 'public, max-age=86400',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(getSlice(start, end));
      return;
    }

    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': size,
      'Cache-Control': rel.endsWith('.json') ? 'no-cache' : 'public, max-age=86400',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(getSlice(0, size - 1));
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let dir = null;
  let port = 8788;
  let synthetic = false;
  for (let i = 2; i < process.argv.length; i++) {
    if (process.argv[i] === '--dir' && process.argv[i + 1]) dir = process.argv[++i];
    else if (process.argv[i] === '--port' && process.argv[i + 1]) port = Number.parseInt(process.argv[++i], 10);
    else if (process.argv[i] === '--synthetic') synthetic = true;
  }
  if (!dir && !synthetic) synthetic = true;
  const server = createCdnServer({ dir, synthetic });
  server.listen(port, '127.0.0.1', () => {
    console.log(`[dev-cdn] Listening on http://127.0.0.1:${port} (${synthetic ? 'synthetic AFS mode' : dir})`);
  });
}
