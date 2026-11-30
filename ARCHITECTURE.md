# Architettura Generale — Dragon Ball Z: Budokai Tenkaichi 3 Tag Team Web

Applicazione web per eseguire **DBZ: Budokai Tenkaichi 3** con mod **Tag Team** (multiplayer fino a 4–6+ giocatori simultanei) direttamente nel browser tramite WebAssembly (`wasm32`), WebGL2, streaming asset progressivo da CDN con traffico in uscita gratuito (Cloudflare R2) + cache IndexedDB, e netcode ibrido WebRTC DataChannel / WebSocket Relay.

---

## Panoramica dei 4 Pilastri Tecnici

```mermaid
flowchart TB
    subgraph Browser["Browser Client (COOP/COEP + SharedArrayBuffer)"]
        UI["Frontend Web / Harness<br/>(Step 1: harness/index.html<br/>Step 2: React/Next.js + Tailwind)"]
        Runtime["bt3-runtime.js<br/>(Orchestrazione + Gamepad API + EventBus)"]
        VFS["asset-streamer.js<br/>(RAM LRU -> IndexedDB -> HTTP Range 206)"]
        Net["net-bridge.js<br/>(WebRTC DataChannel P2P + WS Fallback)"]
        Worker["Web Worker (PROXY_TO_PTHREAD)<br/>bt3.wasm (wasm32 + SIMD128 + WebGL2 + SDL3)"]
    end

    subgraph CDN["CDN Egress-Free (Cloudflare R2)"]
        Manifest["manifest.json + AFS TOC"]
        AFS["Archivi AFS / Dati Gioco<br/>(HTTP Range Requests)"]
    end

    subgraph Signaling["Server Netcode (Cloudflare Worker / Node)"]
        HTTP["REST Signaling (/v1/host, /v1/join, /v1/poll)"]
        DO["Durable Object TagRelay (/v1/ws)<br/>Relay binario + SDP/ICE WebRTC"]
    end

    UI <-->|"CustomEvents (bt3:*) / WebBT3_*"| Runtime
    Runtime <-->|"OffscreenCanvas WebGL2 + SAB"| Worker
    Worker <-->|"web_vfs.c (Atomics.wait su SAB)"| VFS
    Worker <-->|"web_net.c (Ring Buffer SAB)"| Net
    VFS -->|"Range: bytes=s-e"| Manifest
    VFS -->|"Range: bytes=s-e"| AFS
    Net <-->|"HTTPS JSON"| HTTP
    Net <-->|"WSS /v1/ws"| DO
    Net <-.->|"P2P RTCDataChannel"| Net
```

---

## Pilastro 1 — Engine C/C++ -> WebAssembly (Emscripten + WebGL2)

- **Base di partenza:** `engine/` (port nativo `Tenkaichi3DecompAndroid` basato su `BT3-Decompiled`, licenza AGPL-3.0).
- **Target `wasm32` nativo:** Su WebAssembly i puntatori sono nativamente a 32 bit, quindi il layer di riscrittura puntatori 64->32 bit (`ptr32.py`) e l'allocazione forzata a indirizzi fissi (`loader.c` / `mmap` Android) non sono necessari.
- **Rimozione dipendenze Android:**
  - Eliminazione completa di `<jni.h>`, `Java_com_...`, `android/log.h` e `AAssetManager`.
  - Disabilitazione dell'overlay touch su desktop e astrazione input unificata (`gs_input.c` + `WebBT3_SetInputState` per HTML5 Gamepad API e tastiera).
- **Registri Hardware PS2 (`engine/port/tools/wasm_irfix.py`):**
  - Durante la compilazione dei sorgenti originali (`engine/src/`), `emcc -S -emit-llvm` genera LLVM IR in cui gli accessi ai registri PS2 (`0x10000000` Timer/DMA, `0x12000000` GS, `0x70000000` Scratchpad) vengono riscritti su array statici allineati (`gPortHwRegs`, `gPortGsRegs`, `gPortScratchpad` in `plat_mem.c`).
- **Rendering & Threading:**
  - `gs_core.c` forza il backend `gs_gl.c` adattato a **WebGL2 / OpenGL ES 3.0** (niente Vulkan `gs_gpu.c`, niente `glMapBufferRange` — sostituito con `glBufferSubData`, shader `#version 300 es`).
  - L'engine gira in un Web Worker dedicato con `-pthread -sPROXY_TO_PTHREAD -sOFFSCREENCANVAS_SUPPORT=1 -msimd128`, lasciando il thread principale del browser completamente reattivo e abilitando `Atomics.wait` sincrono dal C verso JS per lo streaming VFS.
- **Skeleton Build (`BT3_SKELETON=1`):** Il binario `bt3.wasm` non contiene dati protetti da copyright; le tabelle di avvio vengono popolate a runtime da `bt3.wasm.dat` e dai file forniti sulla CDN dell'utente.

---

## Pilastro 2 — CDN Egress-Free, Streaming HTTP Range & Cache IndexedDB

- **Problema risolto:** Evitare download multi-gigabyte all'apertura e costi di banda, scaricando solo i MB essenziali per il menu e caricando arene/personaggi on-demand.
- **Architettura a 3 livelli (`runtime/asset-streamer.js` + `engine/port/web/web_vfs.c`):**
  1. **RAM LRU Cache (64 MB):** Accesso immediato ai blocchi recenti.
  2. **IndexedDB (`BT3AssetCache`):** Persistenza su disco dei chunk (256 KB) e dei TOC degli archivi `.AFS`; i salvataggi e impostazioni usano invece `IDBFS` su `/saves`.
  3. **HTTP Range Requests (`206 Partial Content`):** `plat_fcache.c` mappa `<part>/<index>.bin` tramite `Port_AfsSpan` sugli offset reali dentro `.AFS` su Cloudflare R2; `AssetStreamer` esegue fetch `Range: bytes=s-e` con deduplicazione in-flight e retry con backoff esponenziale.
- **Tool inclusi:**
  - `tools/package-assets.mjs`: genera `manifest.json` (con SHA-256 e dimensioni) e `r2-cors.json` da una cartella `gamedata` estratta dall'utente.
  - `tools/dev-cdn-server.mjs`: server locale con pieno supporto RFC 7233 Range (`206`), `CORP: cross-origin` e modalità `--synthetic` per test senza ISO.

---

## Pilastro 3 — Multiplayer Online con Codice Stanza (WebSockets / WebRTC)

- **Netcode nativo (`tag_net.c` + `tag_link.c`):** Mantiene il modello deterministico a frame con checksum `Port_NetDigest` e sincronizzazione clock `TN_CLOCK` fino a 10 partecipanti (giocatori + spettatori).
- **Bridge Web (`engine/port/web/web_net.c` + `runtime/net-bridge.js`):**
  - Sostituisce le chiamate JNI `RelaySocket.kt` e i socket UDP grezzi di `tag_link.c` con ring buffer lock-free su `SharedArrayBuffer`.
  - Connessione ibrida: stabilisce canali **WebRTC `RTCDataChannel`** P2P (`bt3-stream` ordinato + `bt3-dgram` non ordinato) scambiando SDP/ICE tramite pacchetti di controllo `[0xFE, targetId, ...json]` sul WebSocket, con **fallback trasparente sul WebSocket Relay** (`/v1/ws`) in caso di NAT simmetrici o blocco UDP.
- **Signaling & Relay (`server/tagnet-worker/`):**
  - `worker.js` + `schema.sql` + `wrangler.toml`: pronti per Cloudflare Workers + D1 + Durable Object `TagRelay`.
  - `local-server.mjs`: server Node.js autonomo con identico protocollo `/v1/*` + `/v1/ws` per test locali immediati.

---

## Pilastro 4 — Contratto UI/UX & Gamepad API (pronto per Step 2)

- **API C esportate (`engine/port/web/web_bridge.c`):**
  - `WebBT3_Configure`, `WebBT3_Start`, `WebBT3_HostRoom`, `WebBT3_JoinRoom`, `WebBT3_LeaveRoom`, `WebBT3_SetInputState`, `WebBT3_SetVolume`, `WebBT3_GetTelemetryJson`, `WebBT3_ToggleOverlay`.
- **Eventi JS (`runtime/bt3-runtime.js`):**
  - `bt3:ready`, `bt3:asset-progress`, `bt3:net-status`, `bt3:telemetry`, `bt3:log`, `bt3:error`.
- **Step 1 vs Step 2:** Nello Step 1 viene fornita esclusivamente la pagina minimale di test `harness/index.html`; nello Step 2 verrà costruita l'intera UI React/Next.js + Tailwind CSS sopra `BT3Runtime`.
