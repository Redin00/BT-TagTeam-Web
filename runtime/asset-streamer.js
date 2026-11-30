/**
 * AssetStreamer — Streaming progressivo on-demand via HTTP Range Requests (RFC 7233)
 * con cache a 3 livelli:
 *   1. RAM LRU (accesso O(1) ai blocchi recenti)
 *   2. IndexedDB ('BT3AssetCache') per persistenza zero-egress fra sessioni
 *   3. CDN HTTP Range (206 Partial Content) su archivi .AFS o file sciolti
 */
export class AssetStreamer {
  /**
   * @param {object} opts
   * @param {string} opts.cdnBaseUrl Base URL della CDN (es. Cloudflare R2 o dev-cdn-server)
   * @param {string} [opts.cacheName='BT3AssetCache']
   * @param {number} [opts.ramLimitBytes=67108864] Limite cache RAM LRU (default 64 MB)
   * @param {number} [opts.chunkSizeBytes=262144] Dimensione blocco Range (default 256 KB)
   * @param {(info: object) => void} [opts.onProgress]
   */
  constructor(opts = {}) {
    this.cdnBaseUrl = (opts.cdnBaseUrl || '').replace(/\/+$/, '');
    this.cacheName = opts.cacheName || 'BT3AssetCache';
    this.ramLimitBytes = opts.ramLimitBytes ?? 64 * 1024 * 1024;
    this.chunkSizeBytes = opts.chunkSizeBytes ?? 256 * 1024;
    this.onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};

    this.manifest = null;
    this.fileIndex = new Map(); // normalized relPath -> manifest entry
    this.afsTocs = new Map();   // partLower (es. 'pzs3us0') -> { url, count, entries: Uint32Array }
    this.ramCache = new Map();  // cacheKey -> Uint8Array
    this.ramBytes = 0;
    this.inflight = new Map();  // cacheKey -> Promise<Uint8Array>
    this.db = null;

    this.stats = {
      bytesFromCdn: 0,
      bytesFromIdb: 0,
      bytesFromRam: 0,
      rangeRequests: 0,
      idbHits: 0,
      ramHits: 0,
    };
  }

  async init() {
    this.db = await this.#openDb();
    const manifestUrl = `${this.cdnBaseUrl}/manifest.json`;
    const res = await fetch(manifestUrl, { mode: 'cors', cache: 'no-cache' });
    if (!res.ok) {
      throw new Error(`Impossibile scaricare manifest.json (${res.status}) da ${manifestUrl}`);
    }
    this.manifest = await res.json();
    const version = String(this.manifest.version || '1');

    // Invalida cache IndexedDB se la versione del manifest è cambiata
    const savedVersion = await this.#idbGet('meta', 'manifestVersion');
    if (savedVersion && savedVersion !== version) {
      await this.clearCache();
    }
    await this.#idbPut('meta', 'manifestVersion', version);

    this.fileIndex.clear();
    for (const f of this.manifest.files || []) {
      this.fileIndex.set(this.#normPath(f.rel), f);
    }

    // Precarica solo le intestazioni TOC degli archivi AFS (pochi KB via Range)
    for (const afs of this.manifest.afs || []) {
      await this.#loadAfsToc(afs);
    }

    this.#emitProgress('ready', 0, 'manifest');
    return this.manifest;
  }

  async prefetchBootAssets() {
    if (!this.manifest) {
      throw new Error('AssetStreamer.init() non eseguito');
    }
    const bootRelPaths = [];
    for (const candidate of [
      'disc/SLUS_216.78',
      'disc/BIN/DBZP.BIN',
      'native-tables0.bin',
      'native-tables1.bin',
    ]) {
      if (this.fileIndex.has(candidate)) {
        bootRelPaths.push(candidate);
      }
    }

    const totalBytes = bootRelPaths.reduce((acc, rel) => acc + Math.max(0, this.getFileSize(rel)), 0);
    let doneBytes = 0;

    for (const rel of bootRelPaths) {
      const sz = this.getFileSize(rel);
      if (sz <= 0) continue;
      // Legge a blocchi così la cache IndexedDB li salva per i caricamenti successivi
      let off = 0;
      while (off < sz) {
        const len = Math.min(this.chunkSizeBytes, sz - off);
        await this.readRange(rel, off, len);
        off += len;
        doneBytes += len;
        this.#emitProgress('boot', totalBytes > 0 ? doneBytes / totalBytes : 1, 'cdn', rel, doneBytes, totalBytes);
      }
    }
    return { bootFiles: bootRelPaths, totalBytes };
  }

  /**
   * Restituisce la dimensione in byte di `relPath` o -1 se assente.
   * @param {string} relPath
   * @returns {number}
   */
  getFileSize(relPath) {
    const resolved = this.resolvePath(relPath);
    return resolved ? resolved.size : -1;
  }

  /**
   * Risolve un percorso relativo di gioco (file sciolto o `<part>/<index>.bin`)
   * in `{ url, baseOffset, size }`.
   */
  resolvePath(relPath) {
    const norm = this.#normPath(relPath);
    const direct = this.fileIndex.get(norm);
    if (direct) {
      return {
        key: `file:${norm}`,
        url: `${this.cdnBaseUrl}/${direct.urlPath || norm}`,
        baseOffset: 0,
        size: direct.size,
      };
    }

    // Controlla se è `<part>/<index>.bin` dentro un AFS montato
    const m = /^([a-z0-9_]+)\/(\d+)\.bin$/i.exec(norm);
    if (m) {
      const part = m[1].toLowerCase();
      const idx = Number.parseInt(m[2], 10);
      const toc = this.afsTocs.get(part);
      if (toc && idx >= 0 && idx < toc.count) {
        const baseOffset = toc.entries[idx * 2];
        const size = toc.entries[idx * 2 + 1];
        if (size > 0) {
          return {
            key: `afs:${part}`,
            url: toc.url,
            baseOffset,
            size,
          };
        }
      }
    }
    return null;
  }

  /**
   * Legge `length` byte a partire da `offset` in `relPath` usando RAM -> IDB -> Range CDN.
   * @param {string} relPath
   * @param {number} offset
   * @param {number} length
   * @returns {Promise<Uint8Array>}
   */
  async readRange(relPath, offset, length) {
    const resolved = this.resolvePath(relPath);
    if (!resolved) {
      throw new Error(`Asset non trovato nel manifest/AFS: ${relPath}`);
    }
    if (offset < 0 || offset >= resolved.size || length <= 0) {
      return new Uint8Array(0);
    }

    const clampedLen = Math.min(length, resolved.size - offset);
    const out = new Uint8Array(clampedLen);
    const absStart = resolved.baseOffset + offset;
    const absEnd = absStart + clampedLen;

    let written = 0;
    let cursor = absStart;
    while (cursor < absEnd) {
      const chunkIndex = Math.floor(cursor / this.chunkSizeBytes);
      const chunkStart = chunkIndex * this.chunkSizeBytes;
      const chunkEnd = chunkStart + this.chunkSizeBytes - 1;
      const chunkBuf = await this.#fetchChunk(resolved.key, resolved.url, chunkIndex, chunkStart, chunkEnd, relPath);

      const inChunkOffset = cursor - chunkStart;
      const take = Math.min(absEnd - cursor, chunkBuf.byteLength - inChunkOffset);
      if (take <= 0) break;
      out.set(chunkBuf.subarray(inChunkOffset, inChunkOffset + take), written);
      written += take;
      cursor += take;
    }

    return written === clampedLen ? out : out.subarray(0, written);
  }

  getStats() {
    return {
      ...this.stats,
      ramUsedBytes: this.ramBytes,
      ramLimitBytes: this.ramLimitBytes,
      afsArchives: this.afsTocs.size,
      looseFiles: this.fileIndex.size,
    };
  }

  async clearCache() {
    this.ramCache.clear();
    this.ramBytes = 0;
    if (!this.db) return;
    await Promise.all([
      this.#idbClear('chunks'),
      this.#idbClear('files'),
      this.#idbClear('meta'),
    ]);
  }

  async #loadAfsToc(afs) {
    const part = String(afs.part).toLowerCase();
    const url = `${this.cdnBaseUrl}/${afs.urlPath}`;
    const cacheKey = `toc:${part}`;

    let headerBytes = await this.#idbGet('files', cacheKey);
    let source = 'idb';
    if (!headerBytes) {
      source = 'cdn';
      // Legge intestazione iniziale (8 byte + fino a 65536 voci = max 512 KB, o tocBytes dichiarato)
      const firstProbe = afs.tocBytes ? afs.tocBytes - 1 : 8 + 16384 * 8 - 1;
      const head = await this.#fetchHttpRange(url, 0, firstProbe);
      if (head.byteLength < 8 || head[0] !== 0x41 || head[1] !== 0x46 || head[2] !== 0x53) {
        throw new Error(`Intestazione AFS non valida per ${afs.urlPath}`);
      }
      const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
      const count = dv.getUint32(4, true);
      const needBytes = 8 + count * 8;
      if (head.byteLength < needBytes) {
        const rest = await this.#fetchHttpRange(url, head.byteLength, needBytes - 1);
        const full = new Uint8Array(needBytes);
        full.set(head, 0);
        full.set(rest, head.byteLength);
        headerBytes = full;
      } else {
        headerBytes = head.subarray(0, needBytes);
      }
      await this.#idbPut('files', cacheKey, headerBytes);
    }

    const dv = new DataView(headerBytes.buffer, headerBytes.byteOffset, headerBytes.byteLength);
    const count = dv.getUint32(4, true);
    const entries = new Uint32Array(count * 2);
    for (let i = 0; i < count * 2; i++) {
      entries[i] = dv.getUint32(8 + i * 4, true);
    }
    this.afsTocs.set(part, { url, count, entries });
    this.#emitProgress('toc', 1, source, afs.urlPath, headerBytes.byteLength, headerBytes.byteLength);
  }

  async #fetchChunk(keyPrefix, url, chunkIndex, start, end, relPath) {
    const cacheKey = `${keyPrefix}#${chunkIndex}`;

    // 1. RAM LRU
    const inRam = this.ramCache.get(cacheKey);
    if (inRam) {
      this.ramCache.delete(cacheKey);
      this.ramCache.set(cacheKey, inRam);
      this.stats.ramHits++;
      this.stats.bytesFromRam += inRam.byteLength;
      return inRam;
    }

    // Deduplicazione richieste concorrenti sullo stesso chunk
    if (this.inflight.has(cacheKey)) {
      return this.inflight.get(cacheKey);
    }

    const job = (async () => {
      // 2. IndexedDB
      const inDb = await this.#idbGet('chunks', cacheKey);
      if (inDb) {
        const arr = inDb instanceof Uint8Array ? inDb : new Uint8Array(inDb);
        this.#putRam(cacheKey, arr);
        this.stats.idbHits++;
        this.stats.bytesFromIdb += arr.byteLength;
        this.#emitProgress('stream', 1, 'idb', relPath, arr.byteLength, arr.byteLength);
        return arr;
      }

      // 3. HTTP Range Request dalla CDN
      const arr = await this.#fetchHttpRange(url, start, end);
      this.stats.rangeRequests++;
      this.stats.bytesFromCdn += arr.byteLength;
      this.#putRam(cacheKey, arr);
      // Salva in IndexedDB in background senza rallentare il ritorno al worker
      this.#idbPut('chunks', cacheKey, arr).catch(() => {});
      this.#emitProgress('stream', 1, 'cdn', relPath, arr.byteLength, arr.byteLength);
      return arr;
    })();

    this.inflight.set(cacheKey, job);
    try {
      return await job;
    } finally {
      this.inflight.delete(cacheKey);
    }
  }

  async #fetchHttpRange(url, start, end) {
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(url, {
          mode: 'cors',
          headers: { Range: `bytes=${start}-${end}` },
        });
        if (res.status !== 206 && res.status !== 200) {
          throw new Error(`HTTP ${res.status} per Range ${start}-${end}`);
        }
        const buf = new Uint8Array(await res.arrayBuffer());
        if (res.status === 200 && start > 0) {
          // Server non-range fallback: estrae lo slice richiesto
          return buf.slice(start, end + 1);
        }
        return buf;
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 150 * (2 ** attempt)));
      }
    }
    throw lastErr;
  }

  #putRam(key, arr) {
    if (this.ramCache.has(key)) {
      this.ramBytes -= this.ramCache.get(key).byteLength;
      this.ramCache.delete(key);
    }
    this.ramCache.set(key, arr);
    this.ramBytes += arr.byteLength;

    while (this.ramBytes > this.ramLimitBytes && this.ramCache.size > 1) {
      const oldestKey = this.ramCache.keys().next().value;
      const oldest = this.ramCache.get(oldestKey);
      this.ramCache.delete(oldestKey);
      this.ramBytes -= oldest.byteLength;
    }
  }

  #normPath(p) {
    return String(p || '').replace(/\\/g, '/').replace(/^\/+/, '');
  }

  #emitProgress(phase, progress, source, file = '', loaded = 0, total = 0) {
    this.onProgress({
      phase,
      progress,
      source,
      file,
      loaded,
      total,
      stats: this.getStats(),
    });
  }

  #openDb() {
    if (typeof indexedDB === 'undefined') {
      return Promise.resolve(null);
    }
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(this.cacheName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
        if (!db.objectStoreNames.contains('chunks')) db.createObjectStore('chunks');
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  #idbGet(store, key) {
    if (!this.db) return Promise.resolve(null);
    return new Promise((resolve) => {
      const tx = this.db.transaction(store, 'readonly');
      const req = tx.objectStore(store).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    });
  }

  #idbPut(store, key, val) {
    if (!this.db) return Promise.resolve();
    return new Promise((resolve) => {
      const tx = this.db.transaction(store, 'readwrite');
      tx.objectStore(store).put(val, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  #idbClear(store) {
    if (!this.db) return Promise.resolve();
    return new Promise((resolve) => {
      const tx = this.db.transaction(store, 'readwrite');
      tx.objectStore(store).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }
}
