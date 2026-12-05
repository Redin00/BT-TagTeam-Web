import { AssetStreamer } from './asset-streamer.js';
import { NetBridge } from './net-bridge.js';

/** PS2 DualShock 2 bitmask matching `gs_input.c` / `pad.h`. */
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

export const DEFAULT_KEY_MAP = Object.freeze({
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
});

export const DEFAULT_GAMEPAD_MAP = Object.freeze({
  0: PS2_PAD.CROSS,
  1: PS2_PAD.CIRCLE,
  2: PS2_PAD.SQUARE,
  3: PS2_PAD.TRIANGLE,
  4: PS2_PAD.L1,
  5: PS2_PAD.R1,
  6: PS2_PAD.L2,
  7: PS2_PAD.R2,
  8: PS2_PAD.SELECT,
  9: PS2_PAD.START,
  10: PS2_PAD.L3,
  11: PS2_PAD.R3,
  12: PS2_PAD.UP,
  13: PS2_PAD.DOWN,
  14: PS2_PAD.LEFT,
  15: PS2_PAD.RIGHT,
});

const WEB_VFS_OP_STAT = 1;
const WEB_VFS_OP_READ = 2;
const WEB_VFS_DATA_CAP = 1024 * 1024;
const WEB_NET_HTTP_RESP_CAP = 32768;
const WEB_NET_RING_CAP = 256 * 1024;
const WEB_NET_RX_OFFSET = 544 + WEB_NET_RING_CAP; // sizeof(WebNetRelayChannel) up to .rx (262688)

const UTF8_ENC = new TextEncoder();

function align4(n) {
  return (n + 3) & ~3;
}

/**
 * Client-side runtime orchestrator:
 *  - instantiates the engine WebAssembly module with pthreads/WebGL2 (`OffscreenCanvas`)
 *  - mounts IDBFS at `/saves` and loads `bt3.wasm.dat` / `bt3.wasm.mem` into MEMFS
 *  - serves VFS/HTTP/Relay requests over SharedArrayBuffer without blocking the main thread
 *  - maps HTML5 Gamepad API + keyboard inputs to `WebBT3_SetInputState`.
 */
export class BTRuntime extends EventTarget {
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
      onProgress: (info) => this.#emit('bt:asset-progress', info),
    });

    this.netBridge = new NetBridge({
      serviceUrl: this.netServiceUrl,
      onStatus: (st) => this.#emit('bt:net-status', st),
      onPacket: (bytes) => this.#pushRxPacket(bytes),
    });

    this.module = null;
    this.vfsPtr = 0;
    this.httpPtr = 0;
    this.relayPtr = 0;
    this.frameBoxPtr = 0;
    this._lastFrameSeq = 0;
    this._presentBitmapCtx = null;
    this._pendingBitmap = null;
    this._presentBuf = null;
    this._presentGl = null;
    this._present2d = null;
    this._presentTex = null;
    this._presentTexW = 0;
    this._presentTexH = 0;
    this._presentProg = null;
    this._presentVao = null;
    this._presentImgData = null;
    this._readyPromise = null;
    this._ready = false;
    this._started = false;
    this._padRaf = 0;
    this._keyMask = 0;
    this._virtualMask = 0;
    this._virtualAxes = { lx: 128, ly: 128, rx: 128, ry: 128 };
    this._keyMap = { ...DEFAULT_KEY_MAP };
    this._gamepadMap = { ...DEFAULT_GAMEPAD_MAP };
    this._deadzone = 0.1;
    this._keyboardCapture = true;
    this._keyHandlersBound = false;
    this._lastTelemetry = null;
    this._wasmDirUrl = '';
    this._appAssetCache = new Map();
    this._appAssetInflight = new Map();
  }

  /**
   * Initializes WASM + IDBFS + CDN manifest (if `skipAssets` is false).
   * @param {{ skipAssets?: boolean }} [opts]
   */
  async init(opts = {}) {
    if (typeof globalThis.crossOriginIsolated !== 'undefined' && !globalThis.crossOriginIsolated) {
      throw new Error(
        'crossOriginIsolated is not active: SharedArrayBuffer and WASM pthreads require COOP/COEP headers.'
      );
    }

    const baseHref = typeof window !== 'undefined' ? window.location.href : import.meta.url;
    const wasmDirUrl = new URL('.', new URL(this.wasmJsUrl, baseHref)).href;
    this._wasmDirUrl = wasmDirUrl;

    const preloadSpecs = [
      ['fonts/fonts.tsv', '/fonts/fonts.tsv'],
      ['fonts/kanit/Kanit-ExtraBoldItalic.ttf', '/fonts/kanit/Kanit-ExtraBoldItalic.ttf'],
      ['fonts/fira/FiraSansCondensed-Bold.ttf', '/fonts/fira/FiraSansCondensed-Bold.ttf'],
      ['fonts/dejavu/DejaVuSansCondensed-Bold.ttf', '/fonts/dejavu/DejaVuSansCondensed-Bold.ttf'],
      ['fonts/dejavu/DejaVuSansCondensed.ttf', '/fonts/dejavu/DejaVuSansCondensed.ttf'],
      ['fonts/anton/Anton-Regular.ttf', '/fonts/anton/Anton-Regular.ttf'],
      ['translations/labels/en.json', '/gamedata/game-text/translations/labels/en.json'],
      ['translations/port/en.json', '/gamedata/game-text/translations/port/en.json'],
    ];

    const [{ default: createBTModule }, datBuf, memBuf, preloadedFiles] = await Promise.all([
      import(/* @vite-ignore */ this.wasmJsUrl),
      fetchBuffer(this.datUrl),
      fetchBuffer(this.memUrl),
      Promise.all(
        preloadSpecs.map(async ([rel, memPath]) => ({
          memPath,
          buf: await fetchOptionalBuffer(wasmDirUrl + rel),
        }))
      ),
    ]);

    if (!opts.skipAssets && this.cdnBaseUrl) {
      await this.streamer.init();
    }

    let resolveReady;
    this._readyPromise = new Promise((res) => {
      resolveReady = res;
    });

    if (this.canvas && !this._presentBitmapCtx && !this._presentGl && !this._present2d) {
      this.#initPresenter();
    }
    const dummyCanvas = typeof document !== 'undefined' ? document.createElement('canvas') : undefined;
    if (dummyCanvas) {
      dummyCanvas.id = '__bt_dummy_canvas';
      dummyCanvas.width = 2;
      dummyCanvas.height = 2;
    }

    const runtime = this;
    const mod = await createBTModule({
      canvas: dummyCanvas,
      locateFile(path) {
        return wasmDirUrl + path;
      },
      print(text) {
        runtime.#emit('bt:log', { level: 'info', text: String(text) });
      },
      printErr(text) {
        runtime.#emit('bt:log', { level: 'warn', text: String(text) });
      },
      onRuntimeInitialized() {
        try {
          this.FS.mkdir('/saves');
        } catch {}
        try {
          this.FS.mount(this.IDBFS, {}, '/saves');
        } catch {}
        this.FS.writeFile('/bt3.wasm.dat', new Uint8Array(datBuf));
        this.FS.writeFile('/bt3.wasm.mem', new Uint8Array(memBuf));
        mkdirp(this.FS, '/gamedata/game-text');
        for (const item of preloadedFiles) {
          if (!item.buf) continue;
          const dir = item.memPath.slice(0, item.memPath.lastIndexOf('/'));
          mkdirp(this.FS, dir);
          this.FS.writeFile(item.memPath, new Uint8Array(item.buf));
        }
        runtime.#wireCallbacks(this, () => {
          runtime._ready = true;
          resolveReady();
          runtime.#emit('bt:ready', {
            vfsPtr: runtime.vfsPtr,
            httpPtr: runtime.httpPtr,
            relayPtr: runtime.relayPtr,
          });
        });
      },
    });

    this.module = mod;
    await new Promise((resolve) => {
      mod.FS.syncfs(true, (err) => {
        if (err) {
          runtime.#emit('bt:log', { level: 'warn', text: `IDBFS syncfs init warning: ${err}` });
        }
        resolve();
      });
    });
    // Fallback in case onRuntimeInitialized fired before assignment
    if (!this.vfsPtr) {
      this.#wireCallbacks(mod, () => {
        if (!runtime._ready) {
          runtime._ready = true;
          resolveReady();
          runtime.#emit('bt:ready', {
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

  /** Step 1 diagnostic test for HTTP Range + IndexedDB cache + RAM LRU. */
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
      throw new Error('Missing room code');
    }
    if (playerName) this.playerName = playerName;
    await this.#ensureBootReady();
    if (!this._started) {
      this._started = true;
      this.configure({ playerName: this.playerName });
      this.module.ccall('WebBT3_Start', null, ['number', 'string'], [watch ? 3 : 2, cleanCode]);
      return;
    }
    this.module.ccall('WebBT3_JoinRoom', null, ['string', 'string', 'number'], [cleanCode, this.playerName, watch ? 1 : 0]);
  }

  async hostClassicRoom(playerName, { battleType = 1, dp = 0, timeLimit = 3 } = {}) {
    if (playerName) this.playerName = playerName;
    await this.#ensureBootReady();
    this._started = true;
    this.configure({ playerName: this.playerName });
    this.module.ccall(
      'WebBT3_StartClassic',
      null,
      ['number', 'string', 'number', 'number', 'number'],
      [1, '', battleType | 0, dp | 0, timeLimit | 0]
    );
  }

  async joinClassicRoom(code, playerName, watch = false) {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) {
      throw new Error('Missing room code');
    }
    if (playerName) this.playerName = playerName;
    await this.#ensureBootReady();
    this._started = true;
    this.configure({ playerName: this.playerName });
    this.module.ccall(
      'WebBT3_StartClassic',
      null,
      ['number', 'string', 'number', 'number', 'number'],
      [watch ? 3 : 2, cleanCode, 1, 0, 3]
    );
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

  /**
   * Queue a thread-safe live graphics/performance update applied at the next frame boundary.
   */
  setGraphics({
    scale4 = 8,
    tagLite = false,
    tagFlat = false,
    frameSkip = true,
    fxOff = 0,
    smoothMotion = 0,
    smooth2d = true,
    glow = 60,
    glare = 60,
    sharpBlur = true,
    hudLayout = 0,
    wide = true,
  } = {}) {
    if (!this.module) return;
    try {
      this.module.ccall(
        'WebBT3_SetGraphics',
        null,
        ['number', 'number', 'number', 'number', 'number', 'number', 'number', 'number', 'number', 'number', 'number', 'number'],
        [
          scale4 | 0,
          tagLite ? 1 : 0,
          frameSkip ? 1 : 0,
          fxOff | 0,
          smoothMotion | 0,
          smooth2d ? 1 : 0,
          glow | 0,
          glare | 0,
          sharpBlur ? 1 : 0,
          hudLayout | 0,
          tagFlat ? 1 : 0,
          wide !== false ? 1 : 0,
        ]
      );
    } catch {
      // Ignore if WASM build does not export WebBT3_SetGraphics
    }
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
        if (!this._presentBitmapCtx && this.frameBoxPtr) {
          this.#presentLatestFrame();
        }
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
    if (this._pendingBitmap) {
      try { this._pendingBitmap.close(); } catch {}
      this._pendingBitmap = null;
    }
    this._presentBitmapCtx = null;
    if (this._presentGl) {
      const gl = this._presentGl;
      if (this._presentTex) gl.deleteTexture(this._presentTex);
      if (this._presentProg) gl.deleteProgram(this._presentProg);
      if (this._presentVao) gl.deleteVertexArray(this._presentVao);
      this._presentGl = null;
      this._presentTex = null;
      this._presentProg = null;
      this._presentVao = null;
    }
    this._present2d = null;
    this._presentBuf = null;
    this._presentImgData = null;
    this._lastFrameSeq = 0;
  }

  async #ensureBootReady() {
    if (!this.module) {
      throw new Error('BTRuntime.init() has not been called');
    }
    await this._readyPromise;
    if (!this.streamer.manifest && this.cdnBaseUrl) {
      await this.streamer.init();
    }
  }

  #wireCallbacks(mod, onReadySignal) {
    this.module = mod;
    if (this.canvas) {
      if (!this.canvas.id) {
        this.canvas.id = 'bt-canvas';
      }
      mod.ccall('WebBT3_SetCanvasId', null, ['string'], ['#' + this.canvas.id]);
    }
    this.vfsPtr = mod._WebBT3_GetVfsChannelPtr();
    this.httpPtr = mod._WebBT3_GetHttpChannelPtr();
    this.relayPtr = mod._WebBT3_GetRelayChannelPtr();
    this.frameBoxPtr = mod._WebBT3_GetFrameMailboxPtr();

    if (this._presentBitmapCtx && this.frameBoxPtr) {
      Atomics.store(mod.HEAP32, (this.frameBoxPtr >> 2) + 7, 1);
      mod.__bt3OnFrame = (bmp) => {
        if (!bmp) return;
        if (!this._presentBitmapCtx || !this.canvas) {
          try { bmp.close(); } catch {}
          return;
        }
        try {
          if (this.canvas.width !== bmp.width || this.canvas.height !== bmp.height) {
            this.canvas.width = bmp.width;
            this.canvas.height = bmp.height;
          }
          this._presentBitmapCtx.transferFromImageBitmap(bmp);
        } catch {
          try { bmp.close(); } catch {}
        }
      };
    }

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
      if (this._syncingSaves) {
        this._syncSavesAgain = true;
        return;
      }
      const flush = () => {
        this._syncingSaves = true;
        this._syncSavesAgain = false;
        try {
          mod.FS.syncfs(false, (err) => {
            this._syncingSaves = false;
            if (err) {
              this.#emit('bt:log', { level: 'warn', text: `IDBFS save flush error: ${err}` });
            }
            if (this._syncSavesAgain) {
              flush();
            }
          });
        } catch {
          this._syncingSaves = false;
        }
      };
      flush();
    };
    mod.__bt3OnReady = () => {
      onReadySignal();
    };
    mod.__bt3OnError = (msg) => {
      this.#emit('bt:error', { message: String(msg || 'Unknown engine error') });
    };
    mod.__bt3OnTelemetry = (jsonText) => {
      try {
        const data = JSON.parse(jsonText);
        if (data.started === undefined) {
          data.started = this._started ? 1 : 0;
        }
        data.assets = this.streamer.getStats();
        data.peers = this.netBridge.getPeerSummary();
        this._lastTelemetry = data;
        this.#emit('bt:telemetry', data);
      } catch {}
    };

    mod.ccall(
      'WebBT3_Configure',
      null,
      ['string', 'string', 'number'],
      [this.netServiceUrl, this.playerName, this.touchOverlay ? 1 : 0]
    );
  }

  async #fetchAppAsset(subpath) {
    if (!subpath || subpath.includes('..') || !this._wasmDirUrl) return null;
    if (this._appAssetCache.has(subpath)) {
      return this._appAssetCache.get(subpath);
    }
    if (this._appAssetInflight.has(subpath)) {
      return this._appAssetInflight.get(subpath);
    }
    const p = (async () => {
      try {
        const res = await fetch(this._wasmDirUrl + subpath, { cache: 'default' });
        if (!res.ok) {
          this._appAssetCache.set(subpath, null);
          return null;
        }
        const bytes = new Uint8Array(await res.arrayBuffer());
        this._appAssetCache.set(subpath, bytes);
        return bytes;
      } catch {
        this._appAssetCache.set(subpath, null);
        return null;
      } finally {
        this._appAssetInflight.delete(subpath);
      }
    })();
    this._appAssetInflight.set(subpath, p);
    return p;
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
      if (rel.startsWith('__app__/')) {
        const subpath = rel.slice('__app__/'.length).replace(/^\/+/, '');
        const buf = await this.#fetchAppAsset(subpath);
        if (op === WEB_VFS_OP_STAT) {
          i32[idx + 3] = buf ? 0 : -1;
          i32[idx + 6] = buf ? buf.byteLength : 0;
        } else if (op === WEB_VFS_OP_READ) {
          if (!buf) {
            i32[idx + 3] = -1;
            i32[idx + 6] = 0;
          } else {
            const off = offset >>> 0;
            const clamped = Math.min(reqLen >>> 0, WEB_VFS_DATA_CAP);
            const end = Math.min(buf.byteLength, off + clamped);
            const slice = off < end ? buf.subarray(off, end) : new Uint8Array(0);
            if (slice.byteLength > 0) {
              mod.HEAPU8.set(slice, ptr + 544);
            }
            i32[idx + 3] = 0;
            i32[idx + 6] = slice.byteLength;
          }
        } else {
          i32[idx + 3] = -1;
          i32[idx + 6] = 0;
        }
        Atomics.store(i32, idx, 2);
        Atomics.notify(i32, idx, 1);
        return;
      }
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
      this.#emit('bt:log', { level: 'warn', text: `VFS [${rel}] -> ${err.message}` });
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
      // Copy into a non-shared Uint8Array before sending over WebSocket / DataChannel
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

  /**
   * Replace the active keyboard code -> PS2_PAD bit mapping.
   */
  setKeyMap(keyMap) {
    this._keyMap = { ...(keyMap || DEFAULT_KEY_MAP) };
    this._keyMask = 0;
  }

  getKeyMap() {
    return { ...this._keyMap };
  }

  /**
   * Replace the active standard Gamepad button index -> PS2_PAD bit mapping.
   */
  setGamepadMap(gamepadMap) {
    this._gamepadMap = { ...(gamepadMap || DEFAULT_GAMEPAD_MAP) };
  }

  getGamepadMap() {
    return { ...this._gamepadMap };
  }

  setDeadzone(deadzone) {
    const dz = Number(deadzone);
    if (Number.isFinite(dz)) {
      this._deadzone = Math.max(0.02, Math.min(0.45, dz));
    }
  }

  /**
   * Pause or resume keyboard gameplay capture (for modals and keybind listening).
   */
  setKeyboardCapture(enabled) {
    this._keyboardCapture = Boolean(enabled);
    if (!this._keyboardCapture) {
      this._keyMask = 0;
      if (this.module && this._started) {
        this.#pollGamepads();
      }
    }
  }

  /**
   * Feed virtual touch controls into Player 1 (slot 0) input state.
   */
  setVirtualInput({ mask, lx, ly, rx, ry } = {}) {
    if (typeof mask === 'number') this._virtualMask = mask & 0xffff;
    if (typeof lx === 'number') this._virtualAxes.lx = clampByte(lx);
    if (typeof ly === 'number') this._virtualAxes.ly = clampByte(ly);
    if (typeof rx === 'number') this._virtualAxes.rx = clampByte(rx);
    if (typeof ry === 'number') this._virtualAxes.ry = clampByte(ry);
    if (this.module && this._started) {
      this.#pollGamepads();
    }
  }

  getInputSnapshot() {
    return {
      keyMask: this._keyMask,
      virtualMask: this._virtualMask,
      combinedMask: (this._keyMask | this._virtualMask) & 0xffff,
      connectedGamepads: this._connectedGamepads || 0,
    };
  }

  #bindKeyboard() {
    if (this._keyHandlersBound || typeof window === 'undefined') return;
    this._keyHandlersBound = true;

    window.addEventListener('keydown', (e) => {
      if (!this._keyboardCapture) return;
      if (e.target && /^(INPUT|TEXTAREA|SELECT)$/i.test(e.target.tagName)) return;
      const bit = this._keyMap[e.code];
      if (bit) {
        if (this._started) e.preventDefault();
        this._keyMask |= bit;
        if (this.module && this._started) {
          this.#pollGamepads();
        }
      }
    });
    window.addEventListener('keyup', (e) => {
      const bit = this._keyMap[e.code];
      if (bit) {
        if (this._started && this._keyboardCapture) e.preventDefault();
        this._keyMask &= ~bit;
        if (this.module && this._started) {
          this.#pollGamepads();
        }
      }
    });
    window.addEventListener('blur', () => {
      if (this._keyMask !== 0 || this._virtualMask !== 0) {
        this._keyMask = 0;
        this._virtualMask = 0;
        this._virtualAxes = { lx: 128, ly: 128, rx: 128, ry: 128 };
        if (this.module && this._started) {
          this.#pollGamepads();
        }
      }
    });
  }

  #initPresenter() {
    if (!this.canvas) return;
    // Chromium leaks native renderer memory on Worker OffscreenCanvas.transferToImageBitmap()
    // transferred via postMessage; use the WebGL2 mailbox presenter on Chromium-based browsers.
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
    const isChromium =
      /Chrom(?:e|ium)\/|Edg\/|OPR\/|Brave\//i.test(ua) ||
      (typeof navigator !== 'undefined' &&
        Array.isArray(navigator.userAgentData?.brands) &&
        navigator.userAgentData.brands.some((b) => /Chromium|Google Chrome|Microsoft Edge/i.test(b.brand)));
    if (!isChromium) {
      try {
        const bmpCtx = this.canvas.getContext('bitmaprenderer');
        if (bmpCtx) {
          this._presentBitmapCtx = bmpCtx;
          return;
        }
      } catch {}
    }
    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      depth: false,
      stencil: false,
      antialias: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    if (gl) {
      const compile = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
          gl.deleteShader(sh);
          return null;
        }
        return sh;
      };
      const vs = compile(
        gl.VERTEX_SHADER,
        '#version 300 es\nout vec2 vUv;\nvoid main() {\n  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);\n  vUv = p * 0.5 + 0.5;\n  gl_Position = vec4(p, 0.0, 1.0);\n}\n'
      );
      const fs = compile(
        gl.FRAGMENT_SHADER,
        '#version 300 es\nprecision mediump float;\nin vec2 vUv;\nuniform sampler2D uTex;\nout vec4 o;\nvoid main() {\n  o = texture(uTex, vUv);\n}\n'
      );
      if (vs && fs) {
        const prog = gl.createProgram();
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
          const vao = gl.createVertexArray();
          const tex = gl.createTexture();
          gl.bindVertexArray(vao);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, tex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
          gl.useProgram(prog);
          gl.uniform1i(gl.getUniformLocation(prog, 'uTex'), 0);
          this._presentGl = gl;
          this._presentProg = prog;
          this._presentVao = vao;
          this._presentTex = tex;
          return;
        }
        gl.deleteProgram(prog);
      } else {
        if (vs) gl.deleteShader(vs);
        if (fs) gl.deleteShader(fs);
      }
    }
    this._present2d = this.canvas.getContext('2d');
  }

  #presentLatestFrame() {
    if (!this.module || !this.frameBoxPtr || !this.canvas) return;
    const base = this.frameBoxPtr >> 2;
    const i32 = this.module.HEAP32;
    const u32 = this.module.HEAPU32;
    const u8 = this.module.HEAPU8;

    const seq1 = Atomics.load(i32, base + 0);
    if (seq1 === 0 || (seq1 & 1) !== 0 || seq1 === this._lastFrameSeq) return;
    const slot = Atomics.load(i32, base + 1) & 1;
    const w = Atomics.load(i32, base + 2) | 0;
    const h = Atomics.load(i32, base + 3) | 0;
    const ptr = u32[base + 4 + slot];
    const cap = u32[base + 6];
    const byteLen = w * h * 4;
    if (w <= 0 || h <= 0 || ptr === 0 || byteLen <= 0 || byteLen > cap) return;

    if (!this._presentBuf || this._presentBuf.byteLength !== byteLen) {
      this._presentBuf = new Uint8Array(byteLen);
    }
    this._presentBuf.set(u8.subarray(ptr, ptr + byteLen));

    const seq2 = Atomics.load(i32, base + 0);
    if (seq2 !== seq1) return;
    this._lastFrameSeq = seq1;

    if (this._presentGl) {
      const gl = this._presentGl;
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      gl.bindTexture(gl.TEXTURE_2D, this._presentTex);
      if (this._presentTexW !== w || this._presentTexH !== h) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, this._presentBuf);
        this._presentTexW = w;
        this._presentTexH = h;
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, this._presentBuf);
      }
      gl.viewport(0, 0, w, h);
      gl.useProgram(this._presentProg);
      gl.bindVertexArray(this._presentVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else if (this._present2d) {
      const ctx2d = this._present2d;
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
      }
      if (!this._presentImgData || this._presentImgData.width !== w || this._presentImgData.height !== h) {
        this._presentImgData = ctx2d.createImageData(w, h);
      }
      const dst = this._presentImgData.data;
      const src = this._presentBuf;
      const rowBytes = w * 4;
      for (let y = 0; y < h; y++) {
        dst.set(src.subarray((h - 1 - y) * rowBytes, (h - y) * rowBytes), y * rowBytes);
      }
      ctx2d.putImageData(this._presentImgData, 0, 0);
    }
  }

  #pollGamepads() {
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    let connected = 0;
    for (let slot = 0; slot < 4; slot++) {
      const gp = pads[slot];
      let mask = slot === 0 ? (this._keyMask | this._virtualMask) : 0;
      let lx = slot === 0 ? this._virtualAxes.lx : 128;
      let ly = slot === 0 ? this._virtualAxes.ly : 128;
      let rx = slot === 0 ? this._virtualAxes.rx : 128;
      let ry = slot === 0 ? this._virtualAxes.ry : 128;
      if (gp && gp.connected) {
        connected++;
        const norm = readNormalizedGamepad(gp);
        for (const [idxStr, bit] of Object.entries(this._gamepadMap)) {
          const idx = Number(idxStr);
          const btn = norm.buttons[idx];
          if (!btn) continue;
          const threshold = idx === 6 || idx === 7 ? 0.25 : 0.35;
          if (btn.pressed || btn.value > threshold) {
            mask |= bit;
          }
        }
        const dz = this._deadzone;
        const [gLx, gLy] = stickAxesToBytes(norm.axes[0], norm.axes[1], dz);
        const [gRx, gRy] = stickAxesToBytes(norm.axes[2], norm.axes[3], dz);
        if (slot !== 0 || (lx === 128 && ly === 128)) {
          lx = gLx;
          ly = gLy;
        }
        if (slot !== 0 || (rx === 128 && ry === 128)) {
          rx = gRx;
          ry = gRy;
        }
      }
      this.setInputState(slot, mask, lx, ly, rx, ry);
    }
    this._connectedGamepads = connected;
  }

  #emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }
}

function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

/**
 * Matches `gs_input.c` `game_byte` / `stick_bytes`: skips the PS2 engine's inner 39% deadzone
 * (`PAD_STICK_DEADZONE = 50`) so Xbox and PlayStation thumbsticks respond immediately outside `deadzone`.
 */
function gameByte(v) {
  const a = Math.abs(v) * 77.5;
  if (a < 0.25) return 0x80;
  const k = Math.max(0, Math.min(77, Math.trunc(a)));
  return v > 0 ? 178 + k : 77 - k;
}

function stickAxesToBytes(fx, fy, deadzone = 0.1) {
  const m = Math.hypot(fx, fy);
  if (m <= deadzone || m <= 0) return [0x80, 0x80];
  const out = (Math.min(1, m) - deadzone) / (1 - deadzone);
  return [gameByte((fx / m) * out), gameByte((fy / m) * out)];
}

/**
 * Normalizes a browser `Gamepad` (both `standard` W3C mapping and non-standard Linux/Firefox
 * Xbox/XInput layouts with axis-mapped LT/RT and D-pad hats) into 16 standard button slots + 4 stick axes.
 */
export function readNormalizedGamepad(gp) {
  const rawBtns = gp?.buttons || [];
  const rawAxes = gp?.axes || [];
  const buttons = new Array(Math.max(16, rawBtns.length));
  for (let i = 0; i < buttons.length; i++) {
    const b = rawBtns[i];
    buttons[i] = b ? { pressed: Boolean(b.pressed), value: Number(b.value ?? (b.pressed ? 1 : 0)) } : { pressed: false, value: 0 };
  }

  let lx = rawAxes[0] ?? 0;
  let ly = rawAxes[1] ?? 0;
  let rx = rawAxes[2] ?? 0;
  let ry = rawAxes[3] ?? 0;

  if (gp && gp.mapping !== 'standard') {
    const hasButtons67 = buttons[6].pressed || buttons[6].value > 0 || buttons[7].pressed || buttons[7].value > 0;
    if (rawAxes.length >= 8) {
      // Linux xpad / Xbox Bluetooth layout: [LX, LY, LT(-1..1), RX, RY, RT(-1..1), HatX, HatY]
      rx = rawAxes[3] ?? 0;
      ry = rawAxes[4] ?? 0;
      if (!hasButtons67) {
        const lt = Math.max(0, Math.min(1, ((rawAxes[2] ?? -1) + 1) * 0.5));
        const rt = Math.max(0, Math.min(1, ((rawAxes[5] ?? -1) + 1) * 0.5));
        buttons[6] = { pressed: lt > 0.25, value: lt };
        buttons[7] = { pressed: rt > 0.25, value: rt };
      }
      const hx = rawAxes[6] ?? 0;
      const hy = rawAxes[7] ?? 0;
      if (hy < -0.5) buttons[12] = { pressed: true, value: 1 };
      if (hy > 0.5) buttons[13] = { pressed: true, value: 1 };
      if (hx < -0.5) buttons[14] = { pressed: true, value: 1 };
      if (hx > 0.5) buttons[15] = { pressed: true, value: 1 };
    } else if (rawAxes.length === 6 && !hasButtons67) {
      // 6-axis non-standard layout without D-pad axes
      if ((rawAxes[2] ?? 0) < -0.75 && (rawAxes[5] ?? 0) < -0.75) {
        rx = rawAxes[3] ?? 0;
        ry = rawAxes[4] ?? 0;
        const lt = Math.max(0, Math.min(1, ((rawAxes[2] ?? -1) + 1) * 0.5));
        const rt = Math.max(0, Math.min(1, ((rawAxes[5] ?? -1) + 1) * 0.5));
        buttons[6] = { pressed: lt > 0.25, value: lt };
        buttons[7] = { pressed: rt > 0.25, value: rt };
      } else {
        const lt = Math.max(0, Math.min(1, ((rawAxes[4] ?? -1) + 1) * 0.5));
        const rt = Math.max(0, Math.min(1, ((rawAxes[5] ?? -1) + 1) * 0.5));
        buttons[6] = { pressed: lt > 0.25, value: lt };
        buttons[7] = { pressed: rt > 0.25, value: rt };
      }
    }
  }

  return { buttons, axes: [lx, ly, rx, ry] };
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
    throw new Error(`Fetch failed (${res.status}) for ${url}`);
  }
  return res.arrayBuffer();
}

async function fetchOptionalBuffer(url) {
  try {
    const res = await fetch(url, { cache: 'default' });
    if (!res.ok) return null;
    return await res.arrayBuffer();
  } catch {
    return null;
  }
}

function mkdirp(FS, dir) {
  if (!dir || dir === '/') return;
  const parts = dir.split('/').filter(Boolean);
  let cur = '';
  for (const part of parts) {
    cur += '/' + part;
    try {
      FS.mkdir(cur);
    } catch {}
  }
}
