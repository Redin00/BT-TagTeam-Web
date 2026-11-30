import { BT3Runtime } from '../runtime/bt3-runtime.js';

const $ = (id) => document.getElementById(id);
const logEl = $('log');
const canvas = $('bt3-canvas');

function appendLog(msg, kind = 'info') {
  const ts = new Date().toLocaleTimeString('it-IT', { hour12: false });
  const line = document.createElement('div');
  if (kind === 'err') line.className = 'err';
  if (kind === 'ok') line.className = 'ok';
  line.textContent = `[${ts}] ${msg}`;
  logEl.appendChild(line);
  logEl.scrollTop = logEl.scrollHeight;
}

const coiEl = $('st-coi');
coiEl.textContent = globalThis.crossOriginIsolated ? 'Attivo (SAB OK)' : 'DISATTIVO';
coiEl.className = globalThis.crossOriginIsolated ? 'ok' : 'err';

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
    $('st-wasm').textContent = 'Pronto (in attesa Start)';
    $('st-wasm').className = 'ok';
    appendLog('Modulo WASM pronto: Memory/IDBFS inizializzati.', 'ok');
  });

  runtime.addEventListener('bt3:error', (ev) => {
    $('st-wasm').textContent = 'Errore';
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
    $('st-net').textContent = `${d.transport || (d.connected ? 'connesso' : 'off')}${peerTx ? ` [${peerTx}]` : ''}`;
  });

  runtime.addEventListener('bt3:telemetry', (ev) => {
    const t = ev.detail || {};
    $('st-fps').textContent = `${t.fps ?? 0} FPS / ${t.vblanks ?? 0}`;
    if (t.roomCode) {
      $('st-net').textContent = `Stanza ${t.roomCode} (${t.status || 'attiva'})`;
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
    const rt = createOrUpdateRuntime();
    $('st-wasm').textContent = 'Caricamento...';
    await rt.init({ skipAssets: true });
    try {
      const m = await rt.initAssets($('cdn-url').value.trim());
      appendLog(`Manifest CDN OK: ${(m.files || []).length} file, ${(m.afs || []).length} archivi AFS.`, 'ok');
    } catch (cdnErr) {
      appendLog(`CDN non raggiungibile ora (${cdnErr.message}). Puoi avviarla e premere "Test Range".`, 'err');
    }
  } catch (err) {
    appendLog(`Init fallito: ${err.message}`, 'err');
  }
});

$('btn-stream').addEventListener('click', async () => {
  try {
    const rt = createOrUpdateRuntime();
    const res = await rt.testAssetStreaming();
    appendLog(
      `Streaming OK: bootFiles=${res.bootFiles.length}, sample=${res.sampleReadBytes}B, ` +
        `CDN=${res.stats.bytesFromCdn}B, IDB=${res.stats.bytesFromIdb}B, RangeReq=${res.stats.rangeRequests}`,
      'ok'
    );
  } catch (err) {
    appendLog(`Test Range/IDB fallito: ${err.message}`, 'err');
  }
});

$('btn-solo').addEventListener('click', async () => {
  try {
    const rt = createOrUpdateRuntime();
    if (!rt.module) await rt.init();
    await rt.startSolo();
    $('st-wasm').textContent = 'In esecuzione (Solo)';
    canvas.focus();
    appendLog('Engine avviato in modalità Solo.', 'ok');
  } catch (err) {
    appendLog(`Avvio Solo fallito: ${err.message}`, 'err');
  }
});

$('btn-host').addEventListener('click', async () => {
  try {
    const rt = createOrUpdateRuntime();
    if (!rt.module) await rt.init();
    await rt.hostRoom($('player-name').value.trim());
    $('st-wasm').textContent = 'In esecuzione (Host)';
    canvas.focus();
    appendLog('Creazione stanza Host richiesta.', 'ok');
  } catch (err) {
    appendLog(`HostRoom fallito: ${err.message}`, 'err');
  }
});

$('btn-join').addEventListener('click', async () => {
  try {
    const rt = createOrUpdateRuntime();
    if (!rt.module) await rt.init();
    const code = $('room-code').value.trim();
    await rt.joinRoom(code, $('player-name').value.trim());
    $('st-wasm').textContent = `In esecuzione (Guest ${code})`;
    canvas.focus();
    appendLog(`Join stanza ${code} richiesto.`, 'ok');
  } catch (err) {
    appendLog(`JoinRoom fallito: ${err.message}`, 'err');
  }
});

$('btn-leave').addEventListener('click', () => {
  if (!runtime) return;
  runtime.leaveRoom();
  appendLog('Disconnesso dalla stanza.');
});

$('btn-clear-idb').addEventListener('click', async () => {
  if (!runtime) createOrUpdateRuntime();
  await runtime.streamer.clearCache();
  $('st-assets').textContent = '0 / 0 / 0 MB';
  appendLog('Cache IndexedDB + RAM LRU svuotata.', 'ok');
});
