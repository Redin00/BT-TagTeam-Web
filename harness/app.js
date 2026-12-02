import { BT3Runtime } from '../runtime/bt3-runtime.js';

const $ = (id) => document.getElementById(id);
const logEl = $('log');
const canvas = $('bt3-canvas');

function appendLog(msg, kind = 'info') {
  const ts = new Date().toLocaleTimeString('en-US', { hour12: false });
  const line = document.createElement('div');
  if (kind === 'err') line.className = 'err';
  if (kind === 'ok') line.className = 'ok';
  line.textContent = `[${ts}] ${msg}`;
  logEl.appendChild(line);
  logEl.scrollTop = logEl.scrollHeight;
}

const coiEl = $('st-coi');
coiEl.textContent = globalThis.crossOriginIsolated ? 'Active (SAB OK)' : 'DISABLED';
coiEl.className = globalThis.crossOriginIsolated ? 'ok' : 'err';

const dirtyInputs = new Set();
$('cdn-url').addEventListener('input', () => dirtyInputs.add('cdn-url'));
$('net-url').addEventListener('input', () => dirtyInputs.add('net-url'));

const configReady = (async () => {
  try {
    const res = await fetch('/harness/config.json', { cache: 'no-store' });
    if (!res.ok) return;
    const cfg = await res.json();
    if (cfg.cdnBaseUrl && !dirtyInputs.has('cdn-url')) $('cdn-url').value = cfg.cdnBaseUrl;
    if (cfg.netServiceUrl && !dirtyInputs.has('net-url')) $('net-url').value = cfg.netServiceUrl;
  } catch {}
})();

let runtime = null;

function createOrUpdateRuntime() {
  const cdnBaseUrl = $('cdn-url').value.trim();
  const netServiceUrl = $('net-url').value.trim();
  const playerName = $('player-name').value.trim() || 'GokuWeb';

  if (runtime) {
    runtime.configure({ netServiceUrl, playerName });
    return runtime;
  }

  runtime = new BT3Runtime({
    canvas,
    wasmJsUrl: '/build/web/bt3.js',
    datUrl: '/build/web/bt3.wasm.dat',
    memUrl: '/build/web/bt3.wasm.mem',
    cdnBaseUrl,
    netServiceUrl,
    playerName,
  });

  runtime.addEventListener('bt3:ready', () => {
    $('st-wasm').textContent = 'Ready (awaiting Start)';
    $('st-wasm').className = 'ok';
    appendLog('WASM module ready: Memory/IDBFS initialized.', 'ok');
  });

  runtime.addEventListener('bt3:error', (ev) => {
    $('st-wasm').textContent = 'Error';
    $('st-wasm').className = 'err';
    appendLog(`Engine ERROR: ${ev.detail?.message}`, 'err');
  });

  runtime.addEventListener('bt3:asset-progress', (ev) => {
    const s = ev.detail?.stats || runtime.streamer.getStats();
    const toMb = (n) => ((n || 0) / (1024 * 1024)).toFixed(2);
    $('st-assets').textContent = `${toMb(s.bytesFromCdn)} / ${toMb(s.bytesFromIdb)} / ${toMb(s.ramUsedBytes)} MB`;
  });

  runtime.addEventListener('bt3:net-status', (ev) => {
    const d = ev.detail || {};
    const peerTx = (d.peers || []).map((p) => `#${p.id}:${p.transport}`).join(', ');
    $('st-net').textContent = `${d.transport || (d.connected ? 'connected' : 'off')}${peerTx ? ` [${peerTx}]` : ''}`;
  });

  runtime.addEventListener('bt3:telemetry', (ev) => {
    const t = ev.detail || {};
    $('st-fps').textContent = `${t.fps ?? 0} FPS / ${t.vblanks ?? 0}`;
    if (t.roomCode) {
      $('st-net').textContent = `Room ${t.roomCode} (${t.status || 'active'})`;
    }
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter((g) => g?.connected).length : 0;
    $('st-ping').textContent = `${t.pingMs >= 0 ? `${t.pingMs} ms` : '-'} / ${pads} pad`;
    const s = t.assets || runtime.streamer.getStats();
    const toMb = (n) => ((n || 0) / (1024 * 1024)).toFixed(2);
    $('st-assets').textContent = `${toMb(s.bytesFromCdn)} / ${toMb(s.bytesFromIdb)} / ${toMb(s.ramUsedBytes)} MB`;
  });

  runtime.addEventListener('bt3:log', (ev) => {
    appendLog(ev.detail?.text || '', ev.detail?.level === 'warn' ? 'err' : 'info');
  });

  return runtime;
}

$('btn-init').addEventListener('click', async () => {
  try {
    await configReady;
    const rt = createOrUpdateRuntime();
    $('st-wasm').textContent = 'Loading...';
    await rt.init({ skipAssets: true });
    try {
      const m = await rt.initAssets($('cdn-url').value.trim());
      appendLog(`CDN manifest OK: ${(m.files || []).length} files, ${(m.afs || []).length} AFS archives.`, 'ok');
    } catch (cdnErr) {
      appendLog(`CDN not reachable right now (${cdnErr.message}). Start it and click "2. Test Range / IndexedDB".`, 'err');
    }
  } catch (err) {
    appendLog(`Init failed: ${err.message}`, 'err');
  }
});

$('btn-stream').addEventListener('click', async () => {
  try {
    await configReady;
    const rt = createOrUpdateRuntime();
    const res = await rt.testAssetStreaming();
    appendLog(
      `Streaming OK: bootFiles=${res.bootFiles.length}, sample=${res.sampleReadBytes}B, ` +
        `CDN=${res.stats.bytesFromCdn}B, IDB=${res.stats.bytesFromIdb}B, RangeReq=${res.stats.rangeRequests}`,
      'ok'
    );
  } catch (err) {
    appendLog(`Range/IDB test failed: ${err.message}`, 'err');
  }
});

$('btn-solo').addEventListener('click', async () => {
  try {
    await configReady;
    const rt = createOrUpdateRuntime();
    if (!rt.module) await rt.init();
    await rt.startSolo();
    $('st-wasm').textContent = 'Running (Solo)';
    canvas.focus();
    appendLog('Engine started in Solo mode.', 'ok');
  } catch (err) {
    appendLog(`Solo start failed: ${err.message}`, 'err');
  }
});

$('btn-host').addEventListener('click', async () => {
  try {
    await configReady;
    const rt = createOrUpdateRuntime();
    if (!rt.module) await rt.init();
    await rt.hostRoom($('player-name').value.trim());
    $('st-wasm').textContent = 'Running (Host)';
    canvas.focus();
    appendLog('Host room creation requested.', 'ok');
  } catch (err) {
    appendLog(`HostRoom failed: ${err.message}`, 'err');
  }
});

$('btn-join').addEventListener('click', async () => {
  try {
    await configReady;
    const rt = createOrUpdateRuntime();
    if (!rt.module) await rt.init();
    const code = $('room-code').value.trim();
    await rt.joinRoom(code, $('player-name').value.trim());
    $('st-wasm').textContent = `Running (Guest ${code})`;
    canvas.focus();
    appendLog(`Joining room ${code} requested.`, 'ok');
  } catch (err) {
    appendLog(`JoinRoom failed: ${err.message}`, 'err');
  }
});

$('btn-leave').addEventListener('click', () => {
  if (!runtime) return;
  runtime.leaveRoom();
  appendLog('Disconnected from room.');
});

$('btn-clear-idb').addEventListener('click', async () => {
  if (!runtime) createOrUpdateRuntime();
  await runtime.streamer.clearCache();
  $('st-assets').textContent = '0 / 0 / 0 MB';
  appendLog('IndexedDB + RAM LRU cache cleared.', 'ok');
});
