# 🐉 Dragon Ball Z: Budokai Tenkaichi 3 — Tag Team Web

Play **Dragon Ball Z: Budokai Tenkaichi 3** with the **Tag Team** multiplayer mod directly in your browser — no external emulators, no manual ROM uploads for players, and built-in online rooms for 4–6+ simultaneous fighters.

> [!NOTE]
> Looking for the deep technical breakdown (WebAssembly, `SharedArrayBuffer`, HTTP Range streaming, and WebRTC/WebSocket netcode)? Check out [ARCHITECTURE.md](./ARCHITECTURE.md).

---

## ✨ Key Features

- 🎮 **Browser-Native Engine** — Powered by WebAssembly & WebGL2 for smooth 60 FPS gameplay right inside a web tab.
- ⚡ **Instant On-Demand Loading** — Downloads only the menu data at startup and streams arenas & characters as you pick them, caching everything locally in your browser so you don't re-download files.
- 🌐 **Online Multiplayer Rooms** — Create a room, share a 6-digit code with friends, and battle together in Tag Team mode.
- 🕹️ **Plug & Play Controls** — Automatic controller support (Xbox, PlayStation, Switch) plus full keyboard controls.

---

## 🗺️ Project Roadmap

- [x] **Step 1 — Core Engine, Asset Streaming & Netcode**
  - WebAssembly + WebGL2 engine port
  - On-demand asset streaming with persistent browser caching
  - Online room signaling, relay server, and minimal test harness
- [ ] **Step 2 — Modern Fighting-Game UI/UX** *(Up Next)*
  - React / Next.js + Tailwind CSS interface
  - Room lobby (*Create Room*, *Join with Code*, *Solo / Practice*)
  - Live download & cache progress bar, visual DualShock-style controller mapper, and in-game HUD overlay

---

## 🚀 Quick Start (Local Testing)

### Prerequisites
- **Linux / macOS** (or Windows via WSL2)
- **Node.js 20+**
- **Python 3**, **CMake**, **Git**, and **7-Zip (`7z`)**

### 1. Build the WebAssembly Engine
```bash
# Install Emscripten & build SDL3 for WebAssembly
./tools/setup-toolchain.sh

# Compile the game engine into build/web/
python3 engine/port/tools/wasm.py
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

# Terminal 3 — Web server
node harness/serve.mjs --port 8080
```

Then open **`http://localhost:8080/harness/index.html`** in your browser.

</details>

<details open>
<summary><b>Option B — Full Game (Using Your Own USA ISO)</b></summary>

1. **Extract your game data** from your legally owned USA copy (`SLUS_216.78`):
   ```bash
   7z x -y -o./gamedata/disc /path/to/DBZ_BT3_USA.iso DATA BIN SLUS_216.78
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

   # Terminal 3 — Web server
   node harness/serve.mjs --port 8080
   ```
4. Open **`http://localhost:8080/harness/index.html`** and click **Start Engine (Solo)**, or open a second tab to test **Create Room (Host)** / **Join Room (Guest)**.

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
├── harness/              # Minimal Step 1 test page and local web server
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

You can host everything on **one domain** on your VPS, optionally offloading the large game assets (`cdn-assets/`) to **Cloudflare R2**.

> [!IMPORTANT]
> Your web server **must** send `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` so WebAssembly pthreads work.

- **Web App & Multiplayer (Own VPS — Nginx/Caddy + Node.js):**
  1. Serve `build/web/`, `runtime/`, and `harness/` statically.
  2. Run `node server/tagnet-worker/local-server.mjs --port 8787` (via `pm2` or `systemd`) and reverse-proxy `/v1/` (with WebSocket upgrade) to `127.0.0.1:8787`.
- **Game Assets (`cdn-assets/`):**
  - **On the same VPS:** Serve `cdn-assets/` statically (Nginx/Caddy handle HTTP `206` Range requests out of the box — disable `gzip` on `/cdn-assets/`).
  - **Or on Cloudflare R2 (CDN only):** Upload `cdn-assets/` with `rclone` (multipart upload for the large `.AFS` files), apply `cdn-assets/r2-cors.json`, and add `Cross-Origin-Resource-Policy: cross-origin`.

---

## ⚖️ Legal & License

> [!IMPORTANT]
> **No ROMs, ISOs, or copyrighted game assets are included in this repository.** Users must provide their own legally obtained game files.

The underlying engine in `engine/` is based on [`Tenkaichi3DecompAndroid`](https://github.com/dfdx047/Tenkaichi3DecompAndroid) (`BT3-Decompiled`) and is licensed under the **GNU AGPL-3.0** ([engine/LICENSE](./engine/LICENSE)).
