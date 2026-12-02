# General Architecture — Dragon Ball Z: Budokai Tenkaichi 3 Tag Team Web

Web application to run **DBZ: Budokai Tenkaichi 3** with the **Tag Team** mod (multiplayer for 4–6+ simultaneous players) directly in the browser via WebAssembly (`wasm32`), WebGL2, progressive CDN asset streaming (e.g., Cloudflare R2) + IndexedDB caching, and hybrid WebRTC DataChannel / WebSocket Relay netcode.

---

## Overview of the 4 Technical Pillars

```mermaid
flowchart TB
    subgraph Browser["Browser Client (COOP/COEP + SharedArrayBuffer)"]
        UI["Web Frontend (React + Vite + Tailwind in web/)<br/>Diagnostic Harness: harness/index.html"]
        Runtime["bt3-runtime.js<br/>(Orchestration + Gamepad API + EventBus)"]
        VFS["asset-streamer.js<br/>(RAM LRU -> IndexedDB -> HTTP Range 206)"]
        Net["net-bridge.js<br/>(WebRTC DataChannel P2P + WS Fallback)"]
        Worker["Web Worker (PROXY_TO_PTHREAD)<br/>bt3.wasm (wasm32 + SIMD128 + WebGL2 + SDL3)"]
    end

    subgraph CDN["Egress-Free CDN (Cloudflare R2 / Static Host)"]
        Manifest["manifest.json + AFS TOC"]
        AFS["AFS Archives / Game Data<br/>(HTTP Range Requests)"]
    end

    subgraph Signaling["Netcode Server (Node.js local-server.mjs)"]
        HTTP["REST Signaling (/v1/host, /v1/join, /v1/poll)"]
        Relay["WebSocket Relay (/v1/ws)<br/>Binary relay + WebRTC SDP/ICE"]
    end

    UI <-->|"CustomEvents (bt3:*) / WebBT3_*"| Runtime
    Runtime <-->|"Shared Memory Mailbox + SAB"| Worker
    Worker <-->|"web_vfs.c (Atomics.wait on SAB)"| VFS
    Worker <-->|"web_net.c (SAB Ring Buffer)"| Net
    VFS -->|"Range: bytes=s-e"| Manifest
    VFS -->|"Range: bytes=s-e"| AFS
    Net <-->|"HTTPS JSON"| HTTP
    Net <-->|"WSS /v1/ws"| Relay
    Net <-.->|"P2P RTCDataChannel"| Net
```

---

## Pillar 1 — C/C++ Engine -> WebAssembly (Emscripten + WebGL2)

- **Baseline:** `engine/` (`Tenkaichi3DecompAndroid` native port based on `BT3-Decompiled`, AGPL-3.0 license).
- **Native `wasm32` Target:** WebAssembly pointers are natively 32-bit, so the 64->32-bit pointer rewriting layer (`ptr32.py`) and fixed-address native `mmap` allocations (`loader.c`) are not needed.
- **Android Dependency Removal:**
  - Complete removal of `<jni.h>`, `Java_com_...`, `android/log.h`, and `AAssetManager`.
  - Touch overlay disabled by default on desktop with unified input abstraction (`gs_input.c` + `WebBT3_SetInputState` for the HTML5 Gamepad API and keyboard).
- **PS2 Hardware Registers (`engine/port/tools/wasm_irfix.py`):**
  - During compilation of original sources (`engine/src/`), `emcc -S -emit-llvm` generates LLVM IR where accesses to PS2 hardware registers (`0x10000000` Timer/DMA, `0x12000000` GS, `0x70000000` Scratchpad) are rewritten to static aligned arrays (`gPortHwRegs`, `gPortGsRegs`, `gPortScratchpad` in `plat_mem.c`).
- **Rendering & Threading:**
  - `gs_core.c` selects `gs_gl.c` adapted to **WebGL2 / OpenGL ES 3.0** (`#version 300 es` shaders, batched single-upload UBOs, and `GsGpu_DrawVu0Pair` strip coalescing in `gs_draw.c`), rendering to a Worker `OffscreenCanvas` and presenting zero-copy `ImageBitmap` frames to the main-thread `bitmaprenderer` canvas.
  - The engine runs inside a dedicated Web Worker with `-pthread -sPROXY_TO_PTHREAD -sOFFSCREENCANVAS_SUPPORT=1 -msimd128`, keeping the browser main thread responsive while enabling synchronous `Atomics.wait` calls from C to JS for VFS streaming.
- **Skeleton Build (`BT3_SKELETON=1`):** The `bt3.wasm` binary contains no copyrighted assets; startup tables are populated at runtime from `bt3.wasm.dat` and user-provided files on the CDN.

---

## Pillar 2 — Egress-Free CDN, HTTP Range Streaming & IndexedDB Cache

- **Problem Solved:** Avoid multi-gigabyte downloads on startup and high egress costs by downloading only essential menu data upfront and streaming arenas/characters on demand.
- **3-Tier Architecture (`runtime/asset-streamer.js` + `engine/port/web/web_vfs.c`):**
  1. **RAM LRU Cache (128 MB):** Instant access to recently used blocks.
  2. **IndexedDB (`BT3AssetCache`):** Persistent local storage for 2 MB chunks (plus whole-file fetches `<= 4 MB`) and `.AFS` TOC headers; game saves and settings use `IDBFS` mounted at `/saves`.
  3. **HTTP Range Requests (`206 Partial Content`):** `plat_fcache.c` maps `<part>/<index>.bin` via `Port_AfsSpan` to real byte offsets inside `.AFS` archives on the CDN; `AssetStreamer` issues `Range: bytes=s-e` fetches with in-flight deduplication and exponential-backoff retries.
- **Included Tools:**
  - `tools/package-assets.mjs`: generates `manifest.json` (with SHA-256 hashes and sizes) and `r2-cors.json` from a user-extracted `gamedata` folder.
  - `tools/dev-cdn-server.mjs`: local development server with full RFC 7233 Range (`206`) support, `CORP: cross-origin`, and `--synthetic` mode for ISO-free testing.

---

## Pillar 3 — Online Multiplayer with Room Codes (WebSockets / WebRTC)

- **Native Netcode (`tag_net.c` + `tag_link.c`):** Preserves the deterministic frame-based simulation model with `Port_NetDigest` checksums and `TN_CLOCK` synchronization for up to 10 participants (players + spectators).
- **Web Bridge (`engine/port/web/web_net.c` + `runtime/net-bridge.js`):**
  - Replaces `RelaySocket.kt` JNI calls and raw UDP sockets in `tag_link.c` with lock-free `SharedArrayBuffer` ring buffers.
  - Hybrid transport: establishes P2P **WebRTC `RTCDataChannel`** connections (`bt3-stream` ordered + `bt3-dgram` unordered) by exchanging SDP/ICE over `[0xFE, targetId, ...json]` control packets on the WebSocket, with **transparent WebSocket Relay fallback** (`/v1/ws`) when symmetric NATs or UDP blocks prevent P2P.
- **Signaling & Relay (`server/tagnet-worker/`):**
  - `local-server.mjs`: standalone Node.js server (`/v1/*` + `/v1/ws`) handling rooms, WebRTC signaling, and WebSocket relay directly on the host machine.

---

## Pillar 4 — Web UI, Runtime & Gamepad API Contract

- **Exported C API (`engine/port/web/web_bridge.c`):**
  - `WebBT3_Configure`, `WebBT3_Start`, `WebBT3_HostRoom`, `WebBT3_JoinRoom`, `WebBT3_LeaveRoom`, `WebBT3_SetInputState`, `WebBT3_SetVolume`, `WebBT3_SetGraphics`, `WebBT3_GetTelemetryJson`, `WebBT3_ToggleOverlay`.
- **JS Runtime (`runtime/bt3-runtime.js`):**
  - `BT3Runtime` (`EventTarget`) emits `bt3:ready`, `bt3:log`, `bt3:error`, `bt3:telemetry`, `bt3:asset-progress`, and `bt3:net-status`, and continuously polls `navigator.getGamepads()` + keyboard bindings into `WebBT3_SetInputState`.
- **Web Frontend (`web/`):**
  - React + Vite + Tailwind CSS UI featuring the multiplayer room lobby, DualShock 2 interactive controller remapper, mobile touch controls, and live Performance Overlay (`WebBT3_SetGraphics` presets & advanced toggles).
