import { AssetStreamer } from './asset-streamer.js';
import { NetBridge } from './net-bridge.js';

/** Bitmask PS2 DualShock 2 coerente con `gs_input.c` / `pad.h`. */
export const PS2_PAD = Object.freeze({
  SELECT: 0x0001,
  L3: 0x0002,
  R3: 0x0004,
  START: 0x0008,
  UP: 0x0010,
  RIGHT: 0x0020,
  DOWN: 0x0040,
  LEFT: 0x0080,
  L2: 0x0100,
  R2: 0x0200,
  L1: 0x0400,
  R1: 0x0800,
  TRIANGLE: 0x1000,
  CIRCLE: 0x2000,
  CROSS: 0x4000,
  SQUARE: 0x8000,
});

const WEB_VFS_OP_STAT = 1;
const WEB_VFS_OP_READ = 2;
const WEB_VFS_DATA_CAP = 1024 * 1024;
const WEB_NET_HTTP_RESP_CAP = 32768;
const WEB_NET_RING_CAP = 256 * 1024;
const WEB_NET_RX_OFFSET = 544 + WEB_NET_RING_CAP; // sizeof(WebNetRelayChannel) fino a .rx (262688)

const UTF8_ENC = new TextEncoder();

function align4(n) {
  return (n + 3) & ~3;
}

/**
 * Orchestratore client-side Step 1:
 *  - istanzia `bt3.wasm` con pthreads/WebGL2 (`OffscreenCanvas`)
 *  - monta IDBFS su `/saves` e carica `bt3.wasm.dat` / `bt3.wasm.mem` in MEMFS
 *  - serve richieste VFS/HTTP/Relay su SharedArrayBuffer senza bloccare il main thread
 *  - mappa HTML5 Gamepad API + tastiera verso `WebBT3_SetInputState`.
 */
export class BT3Runtime extends EventTarget {
  /**
   * @param {object} opts
   * @param {HTMLCanvasElement|null} [opts.canvas]
   * @param {string} [opts.wasmJsUrl='/build/web/bt3.js']
   * @param {string} [opts.datUrl='/build/web/bt3.wasm.dat']
   * @param {string} [opts.memUrl='/build/web/bt3.wasm.mem']
   * @param {string} [opts.cdnBaseUrl='http://localhost:8788']
   * @param {string} [opts.netServiceUrl='http://localhost:8787']
   * @param {string} [opts.playerName='WebWarrior']
   * @param {boolean} [opts.touchOverlay=false]
   */
  constructor(opts = {}) {
    super();
    this.canvas = opts.canvas || null;
    this.wasmJsUrl = opts.wasmJsUrl || '/build/web/bt3.js';
    this.datUrl = opts.datUrl || '/build/web/bt3.wasm.dat';
    this.memUrl = opts.memUrl || '/build/web/bt3.wasm.mem';
    this.cdnBaseUrl = (opts.cdnBaseUrl || 'http://localhost:8788').replace(/\/+$/, '');
    this.netServiceUrl = (opts.netServiceUrl || 'http://localhost:8787').replace(/\/+$/, '');
    this.playerName = opts.playerName || 'WebWarrior';
    this.touchOverlay = !!opts.touchOverlay;

    this.streamer = new AssetStreamer({
      cdnBaseUrl: this.cdnBaseUrl,
      onProgress: (info) => this.#emit('bt3:asset-progress', info),
    });

    this.netBridge = new NetBridge({
      serviceUrl: this.netServiceUrl,
      onStatus: (st) => this.#emit('bt3:net-status', st),
      onPacket: (bytes) => this.#pushRxPacket(bytes),
    });

    this.module = null;
    this.vfsPtr = 0;
    this.httpPtr = 0;
    this.relayPtr = 0;
    this._readyPromise = null;
    this._ready = false;
    this._started = false;
    this._padRaf = 0;
    this._keyMask = 0;
    this._keyHandlersBound = false;
    this._lastTelemetry = null;
  }

  /**
   * Inizializza WASM + IDBFS + manifest CDN (se `skipAssets` è false).
   * @param {{ skipAssets?: boolean }} [opts]
   */
  async init(opts = {}) {
    if (typeof globalThis.crossOriginIsolated !== 'undefined' && !globalThis.crossOriginIsolated) {
      throw new Error(
        'crossOriginIsolated non attivo: SharedArrayBuffer e pthreads WASM richiedono header COOP/COEP.'
      );
    }

    const baseHref = typeof window !== 'undefined' ? window.location.href : import.meta.url;
    const wasmDirUrl = new URL('.', new URL(this.wasmJsUrl, baseHref)).href;

    const [{ default: createBT3Module }, datBuf, memBuf] = await Promise.all([
      import(this.wasmJsUrl),
      fetchBuffer(this.datUrl),
      fetchBuffer(this.memUrl),
    ]);

    if (!opts.skipAssets && this.cdnBaseUrl) {
      await this.streamer.init();
    }

    let resolveReady;
    this._readyPromise = new Promise((res) => {
      resolveReady = res;
    });

    const runtime = this;
    const mod = await createBT3Module({
      canvas: this.canvas || undefined,
      locateFile(path) {
        return wasmDirUrl + path;
      },
      print(text) {
        runtime.#emit('bt3:log', { level: 'info', text: String(text) });
      },
      printErr(text) {
        runtime.#emit('bt3:log', { level: 'warn', text: String(text) });
      },
      preRun: [
        (m) => {
          m.addRunDependency('bt3-fs-init');
          try {
            m.FS.mkdir('/saves');
          } catch {}
          try {
            m.FS.mount(m.IDBFS, {}, '/saves');
          } catch {}
          m.FS.writeFile('/bt3.wasm.dat', new Uint8Array(datBuf));
          m.FS.writeFile('/bt3.wasm.mem', new Uint8Array(memBuf));
          m.FS.syncfs(true, (err) => {
            if (err) {
              runtime.#emit('bt3:log', { level: 'warn', text: `IDBFS syncfs init warning: ${err}` });
            }
            m.removeRunDependency('bt3-fs-init');
          });
        },
      ],
      onRuntimeInitialized() {
        runtime.#wireCallbacks(this, () => {
          runtime._ready = true;
          resolveReady();
          runtime.#emit('bt3:ready', {
            vfsPtr: runtime.vfsPtr,
            httpPtr: runtime.httpPtr,
            relayPtr: runtime.relayPtr,
          });
        });
      },
    });

    this.module = mod;
    // Garanzia nel caso onRuntimeInitialized sia già scattato prima dell'assegnazione
    if (!this.vfsPtr) {
      this.#wireCallbacks(mod, () => {
        if (!runtime._ready) {
          runtime._ready = true;
          resolveReady();
          runtime.#emit('bt3:ready', {
            vfsPtr: runtime.vfsPtr,
            httpPtr: runtime.httpPtr,
            relayPtr: runtime.relayPtr,
          });
        }
      });
    }

    this.#bindKeyboard();
    this.startGamepadPolling();
    await this._readyPromise;
    return this;
  }

  async initAssets(cdnBaseUrl) {
    if (cdnBaseUrl) {
      this.cdnBaseUrl = cdnBaseUrl.replace(/\/+$/, '');
      this.streamer.cdnBaseUrl = this.cdnBaseUrl;
    }
    return this.streamer.init();
  }

  async prefetchBoot() {
    return this.streamer.prefetchBootAssets();
  }

  /** Test diagnostico Step 1 su Range HTTP + cache IndexedDB + RAM LRU. */
  async testAssetStreaming() {
    if (!this.streamer.manifest) {
      await this.streamer.init();
    }
    const boot = await this.streamer.prefetchBootAssets();
    let sampleReadBytes = 0;
    const afsList = this.streamer.manifest?.afs || [];
    if (afsList.length > 0) {
      const part = String(afsList[0].part || 'pzs3us0').replace(/\.afs$/i, '').toLowerCase();
      const firstProbe = `${part}/0.bin`;
      if (this.streamer.getFileSize(firstProbe) > 0) {
        const chunk = await this.streamer.readRange(firstProbe, 0, 1024);
        sampleReadBytes = chunk.byteLength;
      }
    }
    return {
      ...boot,
      sampleReadBytes,
      stats: this.streamer.getStats(),
    };
  }

  configure({ netServiceUrl, playerName, touchOverlay } = {}) {
    if (netServiceUrl !== undefined) {
      this.netServiceUrl = String(netServiceUrl || '').replace(/\/+$/, '');
      this.netBridge.setServiceUrl(this.netServiceUrl);
    }
    if (playerName !== undefined) {
      this.playerName = playerName || 'WebWarrior';
    }
    if (touchOverlay !== undefined) {
      this.touchOverlay = !!touchOverlay;
    }
    if (!this.module) return;
    this.module.ccall(
      'WebBT3_Configure',
      null,
      ['string', 'string', 'number'],
      [this.netServiceUrl, this.playerName, this.touchOverlay ? 1 : 0]
    );
  }

  async startSolo() {
    await this.#ensureBootReady();
    this._started = true;
    this.module.ccall('WebBT3_Start', null, ['number', 'string'], [0, '']);
  }

  async hostRoom(playerName) {
    if (playerName) this.playerName = playerName;
    await this.#ensureBootReady();
    if (!this._started) {
      this._started = true;
      this.configure({ playerName: this.playerName });
      this.module.ccall('WebBT3_Start', null, ['number', 'string'], [1, '']);
      return;
    }
    this.module.ccall('WebBT3_HostRoom', null, ['string'], [this.playerName]);
  }

  async joinRoom(code, playerName, watch = false) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) {
      throw new Error('Codice stanza mancante');
    }
    if (playerName) this.playerName = playerName;
    await this.#ensureBootReady();
    if (!this._started && !watch) {
      this._started = true;
      this.configure({ playerName: this.playerName });
      this.module.ccall('WebBT3_Start', null, ['number', 'string'], [2, cleanCode]);
      return;
    }
    this.module.ccall('WebBT3_JoinRoom', null, ['string', 'string', 'number'], [cleanCode, this.playerName, watch ? 1 : 0]);
  }

  leaveRoom() {
    if (!this.module) return;
    this.module.ccall('WebBT3_LeaveRoom', null, [], []);
    this.netBridge.closeRelay();
  }

  setVolume(master = 1, bgm = 1, sfx = 1) {
    if (!this.module) return;
    this.module.ccall('WebBT3_SetVolume', null, ['number', 'number', 'number'], [master, bgm, sfx]);
  }

  toggleOverlay() {
    if (!this.module) return;
    this.module.ccall('WebBT3_ToggleOverlay', null, [], []);
  }

  getTelemetry() {
    if (!this.module) return this._lastTelemetry;
    try {
      const jsonStr = this.module.ccall('WebBT3_GetTelemetryJson', 'string', [], []);
      return JSON.parse(jsonStr);
    } catch {
      return this._lastTelemetry;
    }
  }

  setInputState(slot, buttons, lx = 128, ly = 128, rx = 128, ry = 128) {
    if (!this.module) return;
    this.module._WebBT3_SetInputState(slot | 0, buttons >>> 0, lx | 0, ly | 0, rx | 0, ry | 0);
  }

  startGamepadPolling() {
    if (this._padRaf || typeof requestAnimationFrame === 'undefined') return;
    const poll = () => {
      if (this.module && this._started) {
        this.#pollGamepads();
      }
      this._padRaf = requestAnimationFrame(poll);
    };
    this._padRaf = requestAnimationFrame(poll);
  }

  stopGamepadPolling() {
    if (this._padRaf && typeof cancelAnimationFrame !== 'undefined') {
      cancelAnimationFrame(this._padRaf);
    }
    this._padRaf = 0;
  }

  dispose() {
    this.stopGamepadPolling();
    this.netBridge.closeRelay();
  }

  async #ensureBootReady() {
    if (!this.module) {
      throw new Error('BT3Runtime.init() non eseguito');
    }
    await this._readyPromise;
    if (!this.streamer.manifest && this.cdnBaseUrl) {
      await this.streamer.init();
    }
  }

  #wireCallbacks(mod, onReadySignal) {
    this.module = mod;
    this.vfsPtr = mod._WebBT3_GetVfsChannelPtr();
    this.httpPtr = mod._WebBT3_GetHttpChannelPtr();
    this.relayPtr = mod._WebBT3_GetRelayChannelPtr();

    mod.__bt3OnVfsRequest = (ptr) => {
      this.#handleVfsRequest(mod, ptr);
    };
    mod.__bt3OnHttpRequest = (ptr) => {
      this.#handleHttpRequest(mod, ptr);
    };
    mod.__bt3OnRelayOpen = (ptr) => {
      this.#handleRelayOpen(mod, ptr);
    };
    mod.__bt3OnRelayFlush = () => {
      this.#drainTxRing(mod);
    };
    mod.__bt3OnRelayClose = () => {
      this.netBridge.closeRelay();
    };
    mod.__bt3SyncSaves = () => {
      try {
        mod.FS.syncfs(false, (err) => {
          if (err) {
            this.#emit('bt3:log', { level: 'warn', text: `IDBFS save flush error: ${err}` });
          }
        });
      } catch {}
    };
    mod.__bt3OnReady = () => {
      onReadySignal();
    };
    mod.__bt3OnError = (msg) => {
      this.#emit('bt3:error', { message: String(msg || 'Unknown engine error') });
    };
    mod.__bt3OnTelemetry = (jsonText) => {
      try {
        const data = JSON.parse(jsonText);
        data.assets = this.streamer.getStats();
        data.peers = this.netBridge.getPeerSummary();
        this._lastTelemetry = data;
        this.#emit('bt3:telemetry', data);
      } catch {}
    };

    mod.ccall(
      'WebBT3_Configure',
      null,
      ['string', 'string', 'number'],
      [this.netServiceUrl, this.playerName, this.touchOverlay ? 1 : 0]
    );
  }

  async #handleVfsRequest(mod, ptr) {
    const i32 = mod.HEAP32;
    const u32 = mod.HEAPU32;
    const idx = ptr >> 2;
    const op = Atomics.load(i32, idx + 1);
    const offset = Atomics.load(u32, idx + 4);
    const reqLen = Atomics.load(u32, idx + 5);
    const rel = mod.UTF8ToString(ptr + 32, 512);

    try {
      if (!this.streamer.manifest && this.cdnBaseUrl) {
        await this.streamer.init();
      }
      if (op === WEB_VFS_OP_STAT) {
        const size = this.streamer.getFileSize(rel);
        i32[idx + 3] = size >= 0 ? 0 : -1;
        i32[idx + 6] = size >= 0 ? size : 0;
      } else if (op === WEB_VFS_OP_READ) {
        const clamped = Math.min(reqLen >>> 0, WEB_VFS_DATA_CAP);
        const bytes = await this.streamer.readRange(rel, offset >>> 0, clamped);
        if (bytes.byteLength > 0) {
          mod.HEAPU8.set(bytes, ptr + 544);
        }
        i32[idx + 3] = 0;
        i32[idx + 6] = bytes.byteLength;
      } else {
        i32[idx + 3] = -1;
        i32[idx + 6] = 0;
      }
    } catch (err) {
      i32[idx + 3] = -1;
      i32[idx + 6] = 0;
      this.#emit('bt3:log', { level: 'warn', text: `VFS [${rel}] -> ${err.message}` });
    }

    Atomics.store(i32, idx, 2);
    Atomics.notify(i32, idx, 1);
  }

  async #handleHttpRequest(mod, ptr) {
    const i32 = mod.HEAP32;
    const idx = ptr >> 2;
    const url = mod.UTF8ToString(ptr + 16, 512);
    const body = mod.UTF8ToString(ptr + 528, 4096);

    const res = await this.netBridge.httpPost(url, body);
    const enc = UTF8_ENC.encode(res.text || '');
    const copyLen = Math.min(enc.byteLength, WEB_NET_HTTP_RESP_CAP - 1);
    if (copyLen > 0) {
      mod.HEAPU8.set(enc.subarray(0, copyLen), ptr + 4624);
    }
    mod.HEAPU8[ptr + 4624 + copyLen] = 0;

    i32[idx + 1] = res.ok ? 1 : 0;
    i32[idx + 2] = res.status | 0;
    i32[idx + 3] = copyLen;
    Atomics.store(i32, idx, 2);
    Atomics.notify(i32, idx, 1);
  }

  async #handleRelayOpen(mod, ptr) {
    const i32 = mod.HEAP32;
    const idx = ptr >> 2;
    const isHost = Atomics.load(i32, idx + 1) !== 0;
    const myId = Atomics.load(i32, idx + 2);
    const wsUrl = mod.UTF8ToString(ptr + 16, 512);

    let ok = false;
    try {
      ok = await this.netBridge.openRelay(wsUrl, isHost, myId);
    } catch {
      ok = false;
    }
    Atomics.store(i32, idx, ok ? 2 : -1);
    Atomics.store(i32, idx + 3, 0);
    Atomics.notify(i32, idx + 3, 1);
  }

  #drainTxRing(mod) {
    if (!this.relayPtr) return;
    const u32 = mod.HEAPU32;
    const u8 = mod.HEAPU8;
    const txBase = this.relayPtr + 528;
    const txData = this.relayPtr + 544;
    const txIdx = txBase >> 2;
    const cap = WEB_NET_RING_CAP;

    const wp = Atomics.load(u32, txIdx);
    let rp = Atomics.load(u32, txIdx + 1);
    while (rp !== wp) {
      const off = rp % cap;
      const plen = readU32Ring(u8, txData, cap, off);
      const step = 4 + align4(plen);
      if (((wp - rp) >>> 0) < step || plen === 0 || plen > 65536) {
        Atomics.store(u32, txIdx + 1, wp);
        break;
      }
      // Copia in Uint8Array non-shared prima di inviare via WebSocket / DataChannel
      const pkt = new Uint8Array(plen);
      const pOff = (off + 4) % cap;
      const first = cap - pOff;
      if (first >= plen) {
        pkt.set(u8.subarray(txData + pOff, txData + pOff + plen), 0);
      } else {
        pkt.set(u8.subarray(txData + pOff, txData + cap), 0);
        pkt.set(u8.subarray(txData, txData + plen - first), first);
      }
      rp = (rp + step) >>> 0;
      Atomics.store(u32, txIdx + 1, rp);
      this.netBridge.sendPacket(pkt);
    }
  }

  #pushRxPacket(bytes) {
    if (!this.module || !this.relayPtr || !bytes || bytes.byteLength === 0) return;
    const u32 = this.module.HEAPU32;
    const u8 = this.module.HEAPU8;
    const rxBase = this.relayPtr + WEB_NET_RX_OFFSET;
    const rxData = rxBase + 16;
    const rxIdx = rxBase >> 2;
    const cap = WEB_NET_RING_CAP;
    const plen = bytes.byteLength >>> 0;
    const need = 4 + align4(plen);

    const wp = Atomics.load(u32, rxIdx);
    const rp = Atomics.load(u32, rxIdx + 1);
    const used = (wp - rp) >>> 0;
    if (cap - used < need) {
      Atomics.add(u32, rxIdx + 3, 1);
      return;
    }

    const off = wp % cap;
    writeU32Ring(u8, rxData, cap, off, plen);
    const pOff = (off + 4) % cap;
    const first = cap - pOff;
    if (first >= plen) {
      u8.set(bytes, rxData + pOff);
    } else {
      u8.set(bytes.subarray(0, first), rxData + pOff);
      u8.set(bytes.subarray(first), rxData);
    }
    Atomics.store(u32, rxIdx, (wp + need) >>> 0);
  }

  #bindKeyboard() {
    if (this._keyHandlersBound || typeof window === 'undefined') return;
    this._keyHandlersBound = true;
    const keyMap = {
      ArrowUp: PS2_PAD.UP,
      ArrowDown: PS2_PAD.DOWN,
      ArrowLeft: PS2_PAD.LEFT,
      ArrowRight: PS2_PAD.RIGHT,
      KeyW: PS2_PAD.UP,
      KeyS: PS2_PAD.DOWN,
      KeyA: PS2_PAD.LEFT,
      KeyD: PS2_PAD.RIGHT,
      KeyI: PS2_PAD.TRIANGLE,
      KeyL: PS2_PAD.CIRCLE,
      KeyK: PS2_PAD.CROSS,
      KeyJ: PS2_PAD.SQUARE,
      KeyU: PS2_PAD.L1,
      KeyO: PS2_PAD.R1,
      KeyQ: PS2_PAD.L2,
      KeyE: PS2_PAD.R2,
      Enter: PS2_PAD.START,
      ShiftRight: PS2_PAD.SELECT,
    };

    window.addEventListener('keydown', (e) => {
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/i.test(e.target.tagName)) return;
      const bit = keyMap[e.code];
      if (bit) {
        this._keyMask |= bit;
      }
    });
    window.addEventListener('keyup', (e) => {
      const bit = keyMap[e.code];
      if (bit) {
        this._keyMask &= ~bit;
      }
    });
  }

  #pollGamepads() {
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    let connected = 0;
    for (let slot = 0; slot < 4; slot++) {
      const gp = pads[slot];
      let mask = slot === 0 ? this._keyMask : 0;
      let lx = 128;
      let ly = 128;
      let rx = 128;
      let ry = 128;
      if (gp && gp.connected) {
        connected++;
        const b = gp.buttons;
        if (b[0]?.pressed) mask |= PS2_PAD.CROSS;
        if (b[1]?.pressed) mask |= PS2_PAD.CIRCLE;
        if (b[2]?.pressed) mask |= PS2_PAD.SQUARE;
        if (b[3]?.pressed) mask |= PS2_PAD.TRIANGLE;
        if (b[4]?.pressed) mask |= PS2_PAD.L1;
        if (b[5]?.pressed) mask |= PS2_PAD.R1;
        if (b[6]?.pressed || (b[6]?.value ?? 0) > 0.35) mask |= PS2_PAD.L2;
        if (b[7]?.pressed || (b[7]?.value ?? 0) > 0.35) mask |= PS2_PAD.R2;
        if (b[8]?.pressed) mask |= PS2_PAD.SELECT;
        if (b[9]?.pressed) mask |= PS2_PAD.START;
        if (b[10]?.pressed) mask |= PS2_PAD.L3;
        if (b[11]?.pressed) mask |= PS2_PAD.R3;
        if (b[12]?.pressed) mask |= PS2_PAD.UP;
        if (b[13]?.pressed) mask |= PS2_PAD.DOWN;
        if (b[14]?.pressed) mask |= PS2_PAD.LEFT;
        if (b[15]?.pressed) mask |= PS2_PAD.RIGHT;
        lx = axisToByte(gp.axes[0] ?? 0);
        ly = axisToByte(gp.axes[1] ?? 0);
        rx = axisToByte(gp.axes[2] ?? 0);
        ry = axisToByte(gp.axes[3] ?? 0);
      }
      this.setInputState(slot, mask, lx, ly, rx, ry);
    }
    this._connectedGamepads = connected;
  }

  #emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }
}

function axisToByte(v) {
  const dead = Math.abs(v) < 0.1 ? 0 : v;
  return Math.max(0, Math.min(255, Math.round((dead + 1) * 127.5)));
}

function readU32Ring(u8, dataPtr, cap, off) {
  const b0 = u8[dataPtr + (off % cap)];
  const b1 = u8[dataPtr + ((off + 1) % cap)];
  const b2 = u8[dataPtr + ((off + 2) % cap)];
  const b3 = u8[dataPtr + ((off + 3) % cap)];
  return (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
}

function writeU32Ring(u8, dataPtr, cap, off, val) {
  u8[dataPtr + (off % cap)] = val & 0xff;
  u8[dataPtr + ((off + 1) % cap)] = (val >>> 8) & 0xff;
  u8[dataPtr + ((off + 2) % cap)] = (val >>> 16) & 0xff;
  u8[dataPtr + ((off + 3) % cap)] = (val >>> 24) & 0xff;
}

async function fetchBuffer(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) {
    throw new Error(`Fetch fallito (${res.status}) per ${url}`);
  }
  return res.arrayBuffer();
}
