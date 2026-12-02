#!/usr/bin/env node
/**
 * Indexes a legally extracted `gamedata` folder (Budokai Tenkaichi / BT4 ISO),
 * generating `manifest.json` (for HTTP Range streaming & SHA-256 checks) and `r2-cors.json`
 * for Cloudflare R2.
 *
 * Usage:
 *   node tools/package-assets.mjs --input ./gamedata --output ./cdn-assets [--copy]
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const args = { input: '', output: '', copy: false, version: '' };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--input' && argv[i + 1]) args.input = argv[++i];
    else if (a === '--output' && argv[i + 1]) args.output = argv[++i];
    else if (a === '--version' && argv[i + 1]) args.version = argv[++i];
    else if (a === '--copy') args.copy = true;
  }
  if (!args.input || !args.output) {
    console.error('Usage: node tools/package-assets.mjs --input <gamedata> --output <cdn-assets> [--copy] [--version <v>]');
    process.exit(1);
  }
  return args;
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function walkFiles(dir, base = dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      out.push(...walkFiles(full, base));
    } else if (ent.isFile()) {
      const rel = path.relative(base, full).replace(/\\/g, '/');
      out.push({ full, rel, size: fs.statSync(full).size });
    }
  }
  return out;
}

function readAfsInfo(filePath) {
  const fd = fs.openSync(filePath, 'r');
  const head = Buffer.alloc(8);
  try {
    const n = fs.readSync(fd, head, 0, 8, 0);
    if (n < 8 || head.subarray(0, 3).toString('ascii') !== 'AFS') return null;
    const count = head.readUInt32LE(4);
    return { count, tocBytes: 8 + count * 8 };
  } finally {
    fs.closeSync(fd);
  }
}

export function packageAssets({ input, output, copy = false, version = '' }) {
  const srcRoot = path.resolve(input);
  const dstRoot = path.resolve(output);
  if (!fs.existsSync(srcRoot)) {
    throw new Error(`Source directory does not exist: ${srcRoot}`);
  }
  fs.mkdirSync(dstRoot, { recursive: true });

  const all = walkFiles(srcRoot);
  const files = [];
  const afs = [];

  for (const item of all) {
    if (copy) {
      const dstFile = path.join(dstRoot, item.rel);
      fs.mkdirSync(path.dirname(dstFile), { recursive: true });
      fs.copyFileSync(item.full, dstFile);
    }

    if (/^disc\/DATA\/[^/]+\.AFS$/i.test(item.rel)) {
      const info = readAfsInfo(item.full);
      if (info) {
        const part = path.basename(item.rel, path.extname(item.rel)).toLowerCase();
        afs.push({
          part,
          urlPath: item.rel,
          size: item.size,
          count: info.count,
          tocBytes: info.tocBytes,
        });
        continue;
      }
    }

    files.push({
      rel: item.rel,
      urlPath: item.rel,
      size: item.size,
      sha256: sha256File(item.full),
    });
  }

  const manifest = {
    version: version || new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-'),
    generatedAt: new Date().toISOString(),
    afs,
    files,
  };

  fs.writeFileSync(path.join(dstRoot, 'manifest.json'), JSON.stringify(manifest, null, 2));

  const r2Cors = [
    {
      AllowedOrigins: ['*'],
      AllowedMethods: ['GET', 'HEAD'],
      AllowedHeaders: ['Range', 'If-None-Match', 'Content-Type'],
      ExposeHeaders: ['Accept-Ranges', 'Content-Range', 'Content-Length', 'ETag'],
      MaxAgeSeconds: 86400,
    },
  ];
  fs.writeFileSync(path.join(dstRoot, 'r2-cors.json'), JSON.stringify(r2Cors, null, 2));

  return { manifestPath: path.join(dstRoot, 'manifest.json'), afsCount: afs.length, fileCount: files.length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs(process.argv);
  const res = packageAssets(args);
  console.log(`[package-assets] Wrote ${res.manifestPath} (${res.afsCount} AFS archives, ${res.fileCount} files)`);
}
