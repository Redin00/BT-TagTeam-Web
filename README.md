# Dragon Ball Z: Budokai Tenkaichi 3 — Tag Team Web

Applicazione web per giocare a **DBZ: Budokai Tenkaichi 3** con la mod **Tag Team** (multiplayer online fino a 4–6+ giocatori simultanei) direttamente nel browser, senza emulatori esterni né file da far caricare manualmente all'utente finale.

Il progetto compila il sorgente C/C++ nativo (`Tenkaichi3DecompAndroid`) in **WebAssembly (`wasm32`)** con **WebGL2**, **SIMD128** e **pthreads**, carica gli asset di gioco on-demand tramite **HTTP Range Requests (`206 Partial Content`)** con cache persistente su **IndexedDB / IDBFS**, e gestisce il multiplayer tramite **codice stanza** su **WebRTC DataChannel + WebSocket Relay**.

Per i dettagli tecnici dei 4 pilastri architetturali consulta [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## Stato del Progetto (Roadmap)

- [x] **Step 1 — Core Engine, Streaming Asset & Netcode**
  - Porting C/C++ → WebAssembly (`Emscripten` + `SDL3` statica + `WebGL2` / OpenGL ES 3.0) senza dipendenze Android/JNI.
  - VFS su `SharedArrayBuffer` (`web_vfs.c`) + `AssetStreamer` a 3 livelli (RAM LRU 64 MB → IndexedDB `BT3AssetCache` → HTTP Range 206) e salvataggi su `IDBFS` (`/saves`).
  - Netcode `tag_net` / `tag_link` adattato a ring buffer SAB (`web_net.c`), ponte browser ibrido `NetBridge` (`RTCDataChannel` P2P + WebSocket Relay fallback) e micro-backend `TagNet` (Cloudflare Worker / Durable Object + server locale Node.js).
  - Orchestratore `BT3Runtime` con supporto HTML5 Gamepad API e harness tecnico minimale (`harness/index.html`) per la validazione.
- [ ] **Step 2 — UI/UX Completa & Frontend Web**
  - Interfaccia moderna React / Next.js + Tailwind CSS in tema fighting game.
  - Lobby stanze (*Crea Stanza*, *Entra con Codice*, *Gioca in Solo / Allenamento*).
  - Barra di progresso streaming CDN / IndexedDB, configuratore visuale controller stile DualShock 2 via HTML5 Gamepad API + preset tastiera e HUD overlay in-game.

---

## Struttura del Repository

```text
BT-TagTeam-Web/
├── ARCHITECTURE.md               # Specifica tecnica dei 4 pilastri architetturali
├── engine/                       # Sorgente C/C++ decompilato + mod Tag Team + port web
│   ├── port/tools/
│   │   ├── wasm.py               # Pipeline build/link Emscripten (bt3.wasm + .mem + .dat)
│   │   └── wasm_irfix.py         # Riscrittura LLVM IR registri PS2 (0x10000000, 0x12000000, 0x70000000)
│   └── port/web/                 # Bridge C <-> JS su SharedArrayBuffer (VFS, Net, Bridge, Stubs)
├── runtime/                      # Runtime JS ES6 per il browser
│   ├── bt3-runtime.js            # Orchestratore WASM, IDBFS, SAB RPC, EventBus bt3:*, Gamepad API
│   ├── asset-streamer.js         # Client HTTP Range 206 + IndexedDB + RAM LRU cache
│   └── net-bridge.js             # Signaling HTTP JSON, WS Relay e WebRTC DataChannel ('bt3-link')
├── server/tagnet-worker/         # Backend signaling & relay per codici stanza
│   ├── worker.js                 # Cloudflare Worker + Durable Object TagRelay (/v1/*, /v1/ws)
│   ├── schema.sql                # Schema database D1 per il registro stanze
│   ├── wrangler.toml             # Configurazione deploy Cloudflare Workers/D1/DO
│   ├── local-server.mjs          # Server locale standalone Node.js (zero dipendenze)
│   └── test.mjs                  # Suite di test signaling, WS relay a 4 giocatori e WebRTC 0xFE
├── tools/
│   ├── setup-toolchain.sh        # Installa emsdk e compila libSDL3.a (release-3.4.x) per wasm32
│   ├── package-assets.mjs        # Genera manifest.json + r2-cors.json dalla propria gamedata
│   └── dev-cdn-server.mjs        # Server CDN locale con HTTP Range 206 + modalità --synthetic
├── harness/                      # Pagina minimale di test Step 1
│   ├── serve.mjs                 # Server HTTP locale con header COOP/COEP obbligatori
│   ├── index.html
│   └── app.js
└── build/web/                    # Output generato da wasm.py (ignorato da Git)
```

---

## Prerequisiti

- Linux / macOS (oppure Windows via WSL2)
- `git`, `python3`, `cmake`, compilatore C/C++ host (per bootstrap tools)
- **Node.js v20+**
- `7z` (p7zip, per estrarre i file dalla propria immagine disco PS2)

---

## Compilazione del Core WebAssembly

1. **Installa Emscripten SDK e compila SDL3 statica per `wasm32`** (salvati in `.toolchain/`, ignorata da Git):
   ```bash
   ./tools/setup-toolchain.sh
   ```
2. **Compila ed effettua il link di `bt3.wasm`:**
   ```bash
   python3 engine/port/tools/wasm.py
   ```
   Output generato in `build/web/`:
   - `bt3.wasm` e `bt3.js` (modulo ES6 `createBT3Module`)
   - `bt3.wasm.mem` (mappa regioni memoria gioco per salvataggi stato/digest)
   - `bt3.wasm.dat` (patch table skeleton per popolare le tabelle dati a runtime dalla CDN)

---

## Avvio e Test in Locale

> **Nota sul Browser:** WebAssembly con `pthreads` richiede `SharedArrayBuffer` attivo (`window.crossOriginIsolated === true`). Usa sempre `harness/serve.mjs` (o un server che imposti `Cross-Origin-Opener-Policy: same-origin` e `Cross-Origin-Embedder-Policy: require-corp`).

Servono **3 terminali** nella root del repository:

### Opzione A — Smoke Test rapido senza ISO (`--synthetic`)
Utile per verificare l'istanziazione WASM, gli header COOP/COEP, le richieste `206 Partial Content`, la cache IndexedDB e il server TagNet senza avere ancora gli asset estratti:

```bash
# Terminale 1 — Server Netcode (signaling + WebSocket relay)
node server/tagnet-worker/local-server.mjs --port 8787

# Terminale 2 — Server CDN sintetico (manifest + archivio AFS simulato via Range)
node tools/dev-cdn-server.mjs --synthetic --port 8788

# Terminale 3 — Server Web con header COOP/COEP
node harness/serve.mjs --port 8080
```

Apri `http://localhost:8080/harness/index.html` e usa **1. Init WASM & Manifest** e **2. Test Range / IndexedDB**.

### Opzione B — Esecuzione completa del gioco con la tua ISO
1. **Estrai i dati dalla tua copia ISO USA (`SLUS_216.78`)** lasciando gli archivi `.AFS` interi per lo streaming HTTP Range:
   ```bash
   7z x -y -o./gamedata/disc /percorso/alla/tua/DBZ_BT3_USA.iso DATA BIN SLUS_216.78
   ```
   *(Le cartelle `gamedata/` e `cdn-assets/` sono già escluse in `.gitignore`.)*
2. **Impacchetta il manifest per la CDN:**
   ```bash
   node tools/package-assets.mjs --input ./gamedata --output ./cdn-assets --copy
   ```
3. **Avvia i 3 servizi** puntando la CDN su `./cdn-assets`:
   ```bash
   # Terminale 1
   node server/tagnet-worker/local-server.mjs --port 8787

   # Terminale 2
   node tools/dev-cdn-server.mjs --dir ./cdn-assets --port 8788

   # Terminale 3
   node harness/serve.mjs --port 8080
   ```
4. Apri `http://localhost:8080/harness/index.html` e clicca **Avvia Engine (Solo)** oppure apri **due o più schede** usando **Crea Stanza (Host)** ed **Entra Stanza (Guest)** con il codice a 6 cifre.

### Controlli nell'Harness (Step 1)
- **Gamepad:** rilevamento automatico via HTML5 Gamepad API (fino a 4 controller).
- **Tastiera (Slot 1):** D-Pad `WASD` o Frecce · `△` `I` · `○` `L` · `×` `K` · `□` `J` · `L1` `U` · `R1` `O` · `L2` `Q` · `R2` `E` · `Start` `Invio` · `Select` `Shift Destro`.

---

## Test Automatizzati

Esegui la suite automatica del server signaling + relay binario + negoziazione WebRTC `0xFE`:

```bash
node server/tagnet-worker/test.mjs
```

---

## Deploy in Produzione (Cloudflare R2 + Workers)

1. **CDN Asset (Cloudflare R2 — zero egress):**
   - Carica il contenuto di `cdn-assets/` nel bucket R2.
   - Applica la configurazione CORS generata in `cdn-assets/r2-cors.json` (consente `GET`, `HEAD`, header `Range`, ed espone `Accept-Ranges` / `Content-Range`).
   - Assicura l'header `Cross-Origin-Resource-Policy: cross-origin` sulle risposte della CDN (richiesto da `COEP: require-corp`).
2. **Backend Netcode (`server/tagnet-worker/`):**
   ```bash
   cd server/tagnet-worker
   npx wrangler d1 create bt-tagteam-db
   # Inserisci il database_id ottenuto in wrangler.toml
   npx wrangler d1 execute bt-tagteam-db --file=./schema.sql
   npx wrangler deploy
   ```
3. **Hosting Frontend:**
   - Servi la web app con questi header HTTP su tutte le risposte HTML/JS/WASM:
     - `Cross-Origin-Opener-Policy: same-origin`
     - `Cross-Origin-Embedder-Policy: require-corp`

---

## Nota Legale & Licenza

- **Nessuna ROM, ISO o file proprietario del gioco è presente o distribuito in questo repository.** Il binario compilato `bt3.wasm` funziona in modalità skeleton e richiede asset forniti legalmente dall'utente tramite la propria CDN/server locale.
- Il core C/C++ in `engine/` è basato su [`Tenkaichi3DecompAndroid`](https://github.com/dfdx047/Tenkaichi3DecompAndroid) (`BT3-Decompiled`) ed è rilasciato sotto licenza **GNU AGPL-3.0** ([engine/LICENSE](./engine/LICENSE)).
