# 🐉 Dragon Ball Z: Budokai Tenkaichi — Tag Team Web

Play **Dragon Ball Z: Budokai Tenkaichi** with **Tag Team** multiplayer (including compatible community mods such as BT4) directly in your browser — no external emulators, no manual ROM uploads for players, and built-in online rooms for 4–6+ simultaneous fighters.

> [!NOTE]
> Looking for the deep technical breakdown (WebAssembly, `SharedArrayBuffer`, HTTP Range streaming, and WebRTC/WebSocket netcode)? Check out [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## ✨ Key Features

- 🎮 **Browser-Native Engine** — Powered by WebAssembly & WebGL2 for smooth 60 FPS gameplay right inside a web tab.
- ⚡ **Instant On-Demand Loading** — Downloads only the menu data at startup and streams arenas & characters as you pick them, caching everything locally in your browser so you don't re-download files.
- 🌐 **Online Multiplayer Rooms** — Create a room, share a 6-digit code with friends, and battle together in Tag Team mode.
- 🕹️ **Plug & Play Controls** — Automatic controller support (Xbox, PlayStation, Switch) plus full keyboard controls.

---

## 🚀 Quick Start (Local Testing)

### Prerequisites
- **Linux / macOS** (or Windows via WSL2)
- **Node.js 20+**
- **Python 3**, **CMake**, **Git**, and **7-Zip (`7z`)**

### 1. Build the Engine & Web UI
```bash
# Install Emscripten & build SDL3 for WebAssembly
./tools/setup-toolchain.sh

# Compile the game engine into build/web/
python3 engine/port/tools/wasm.py

# Install UI dependencies & build the React Web UI into web/dist/
npm --prefix web install && npm --prefix web run build
```

### 2. Run Locally

You need **3 terminal windows** open in the project root:

<details>
<summary><b>Option A — Quick Smoke Test (No Game ISO Needed)</b></summary>

Test that WebAssembly, browser caching, and multiplayer rooms work using synthetic test data:

```bash
# Terminal 1 — Multiplayer room server
node server/tagnet-worker/local-server.mjs --port 8787

# Terminal 2 — Synthetic asset server
node tools/dev-cdn-server.mjs --synthetic --port 8788

# Terminal 3 — Web server (COOP/COEP)
node harness/serve.mjs --port 8080
```

Then open **`http://localhost:8080/`** in your browser (or `/harness/index.html` for the minimal diagnostic page).

</details>

<details open>
<summary><b>Option B — Full Game (Using Your Own USA ISO)</b></summary>

1. **Extract your game data** from your legally owned USA ISO (`SLUS_216.78`):
   ```bash
   7z x -y -o./gamedata/disc /path/to/DBZ_BT_USA.iso DATA BIN SLUS_216.78
   ```
2. **Prepare the assets for streaming:**
   ```bash
   node tools/package-assets.mjs --input ./gamedata --output ./cdn-assets --copy
   ```
3. **Start the 3 local servers:**
   ```bash
   # Terminal 1 — Multiplayer room server
   node server/tagnet-worker/local-server.mjs --port 8787

   # Terminal 2 — Asset CDN server
   node tools/dev-cdn-server.mjs --dir ./cdn-assets --port 8788

   # Terminal 3 — Web server (COOP/COEP)
   node harness/serve.mjs --port 8080
   ```
4. Open **`http://localhost:8080/`** (or `npm --prefix web run dev` on `http://127.0.0.1:5173/` during UI development).

</details>

> [!TIP]
> **Default Keyboard Controls (Player 1):**
> - **Move / D-Pad:** `WASD` or Arrow Keys
> - **Face Buttons:** `I` (△) · `L` (○) · `K` (×) · `J` (□)
> - **Shoulders / Triggers:** `U` (L1) · `O` (R1) · `Q` (L2) · `E` (R2)
> - **Start / Select:** `Enter` / `Right Shift`
>
> Any connected USB/Bluetooth gamepad works automatically!

---

## 📁 Project Layout

```text
BT-TagTeam-Web/
├── engine/               # C/C++ game engine, Tag Team mod, and WebAssembly port
├── runtime/              # Browser runtime (WASM loader, asset streaming, netcode bridge)
├── server/tagnet-worker/ # Online room & relay server (Node.js)
├── tools/                # Toolchain setup, asset packager, and local CDN server
├── web/                  # Responsive React + Vite + Tailwind CSS UI
├── harness/              # Minimal Step 1 diagnostic page and COOP/COEP web server
└── ARCHITECTURE.md       # Technical architecture overview
```

---

## 🧪 Automated Tests

Verify the multiplayer room signaling & relay server:

```bash
node server/tagnet-worker/test.mjs
```

---

## ☁️ Production Deployment

You can host the Web UI, multiplayer backend, and assets on **one domain** (behind Nginx/Caddy with TLS), optionally offloading `cdn-assets/` to **Cloudflare R2**.

> [!IMPORTANT]
> The Web UI **must** be served over HTTPS with `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` so WebAssembly pthreads (`SharedArrayBuffer`) work.

### 1. Web UI & Engine (Frontend)
1. Install the WebAssembly toolchain (first time only) and build both the engine and the React UI:
   ```bash
   ./tools/setup-toolchain.sh
   python3 engine/port/tools/wasm.py
   npm --prefix web install && npm --prefix web run build
   ```
2. Configure `.env` (or `/config.json`) with your public URLs:
   ```json
   { "cdnBaseUrl": "https://cdn.example.com", "netServiceUrl": "https://play.example.com" }
   ```
3. Serve behind your reverse proxy using **either** option:
   - **Quickest (Node server):** Run `node harness/serve.mjs --port 8080` (automatically serves `web/dist/`, `build/web/`, `runtime/`, `/config.json` from `.env`, and COOP/COEP headers) and proxy `/` to `127.0.0.1:8080`.
   - **Pure Nginx/Caddy:** Serve `web/dist/` at `/` (with SPA fallback to `index.html`), mount `build/web/` and `runtime/` at `/build/web/` and `/runtime/`, and serve `/config.json` with the COOP/COEP headers above.

### 2. Multiplayer Backend (Signaling & Relay)
1. Start the standalone Node.js server (manage with `systemd` or `pm2`):
   ```bash
   node server/tagnet-worker/local-server.mjs --port 8787
   ```
2. Reverse-proxy `/v1/` (HTTP + WebSocket `Upgrade` / `Connection` headers) to `127.0.0.1:8787` (or host on a separate subdomain and set `netServiceUrl` accordingly). On Nginx, set `proxy_buffering off;`, `tcp_nodelay on;`, and `proxy_read_timeout 3600s;` to minimize WebSocket relay latency and prevent idle drops.

### 3. Game Assets (`cdn-assets/`)
- **Same VPS:** Serve `cdn-assets/` statically with HTTP `206` Range requests enabled (disable `gzip` on `/cdn-assets/`).
- **Cloudflare R2:** Upload `cdn-assets/` with `rclone` (multipart upload for large `.AFS` files), apply `cdn-assets/r2-cors.json`, and ensure `Cross-Origin-Resource-Policy: cross-origin` is returned.

---

## ⚖️ Legal & License

> [!IMPORTANT]
> **No ROMs, ISOs, or copyrighted game assets are included in this repository.** Users must provide their own legally obtained game files.

The underlying engine in `engine/` is based on [`Tenkaichi3DecompAndroid`](https://github.com/dfdx047/Tenkaichi3DecompAndroid) and is licensed under the **GNU AGPL-3.0** ([engine/LICENSE](./engine/LICENSE)).
