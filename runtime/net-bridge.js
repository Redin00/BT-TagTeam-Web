/**
 * NetBridge — WebSocket + WebRTC DataChannel bridge for `tag_link.c` netcode.
 *
 * - Handles JSON POSTs on `/v1/*` for room creation, code-based join, and polling.
 * - Opens `/v1/ws?code=&key=` WebSocket to the TagNet Node.js relay with automatic
 *   keepalive heartbeats and background reconnect.
 * - Automatically negotiates P2P WebRTC (`RTCDataChannel`) using `0xFE` control
 *   packets over the WebSocket, prioritizing live P2P even if the signaling WS
 *   momentarily reconnects, and falling back transparently to WS Relay whenever
 *   a peer cannot be reached via P2P.
 */

const WEBRTC_SIGNAL_MAGIC = 0xFE;
const WS_KEEPALIVE_MAGIC = 0xFD;
const WS_KEEPALIVE_MS = 15000;
const DC_MAX_BUFFERED = 65536;

export class NetBridge {
  constructor(opts = {}) {
    this.serviceUrl = (opts.serviceUrl || '').replace(/\/+$/, '');
    this.iceServers = opts.iceServers || [
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: 'stun:stun.l.google.com:19302' },
    ];
    this.onPacket = typeof opts.onPacket === 'function' ? opts.onPacket : () => {};
    this.onStatus = typeof opts.onStatus === 'function' ? opts.onStatus : () => {};

    this.ws = null;
    this._wsUrl = '';
    this._closing = false;
    this._reconnectTimer = null;
    this._reconnectDelayMs = 500;
    this._keepaliveTimer = null;
    this._p2pRetryTimer = null;
    this._p2pRetries = 0;

    this.isHost = false;
    this.myId = 0;
    this.peers = new Map(); // peerId -> { pc, dc, ready, pendingIce }
    this.connected = false;
  }

  setServiceUrl(url) {
    this.serviceUrl = String(url || '').replace(/\/+$/, '');
  }

  async httpPost(url, jsonBody) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        mode: 'cors',
        headers: { 'Content-Type': 'application/json' },
        body: jsonBody || '{}',
      });
      const text = await res.text();
      return { ok: true, status: res.status, text };
    } catch (err) {
      return { ok: false, status: 0, text: JSON.stringify({ error: err.message }) };
    }
  }

  openRelay(rawUrl, isHost, myId) {
    this.closeRelay();
    this._closing = false;
    this.isHost = !!isHost;
    this.myId = myId | 0;
    this._reconnectDelayMs = 500;
    this._p2pRetries = 0;

    let wsUrl = String(rawUrl || '');
    if (wsUrl.startsWith('https://')) wsUrl = 'wss://' + wsUrl.slice(8);
    else if (wsUrl.startsWith('http://')) wsUrl = 'ws://' + wsUrl.slice(7);
    this._wsUrl = wsUrl;

    return this.#connectWebSocket(true);
  }

  #connectWebSocket(initial) {
    return new Promise((resolve) => {
      if (this._closing || !this._wsUrl) {
        resolve(false);
        return;
      }
      if (this.ws) {
        try { this.ws.close(1000, 'reconnect'); } catch {}
        this.ws = null;
      }

      let settled = false;
      const finish = (ok) => {
        if (!settled) {
          settled = true;
          resolve(ok);
        }
      };

      let ws;
      try {
        ws = new WebSocket(this._wsUrl);
      } catch {
        finish(false);
        this.#scheduleReconnect();
        return;
      }
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      const timer = setTimeout(() => {
        finish(false);
        try { ws.close(); } catch {}
      }, 8000);

      ws.addEventListener('open', () => {
        if (this.ws !== ws) return;
        clearTimeout(timer);
        this._reconnectDelayMs = 500;
        this.connected = true;
        this.#startKeepalive();
        this.onStatus({ connected: true, transport: this.#activeTransport(), peers: this.getPeerSummary() });

        // Guest initiates (or retries) WebRTC negotiation toward host (peerId 0)
        if (!this.isHost && typeof RTCPeerConnection !== 'undefined') {
          const hostPeer = this.peers.get(0);
          if (!hostPeer || !hostPeer.ready) {
            this.#initiateWebRtc(0).catch(() => {});
            this.#scheduleP2pRetry();
          }
        }
        finish(true);
      });

      ws.addEventListener('message', (ev) => {
        if (this.ws !== ws) return;
        if (!(ev.data instanceof ArrayBuffer)) return;
        const bytes = new Uint8Array(ev.data);
        if (bytes.length === 0) return;
        if (bytes[0] === WS_KEEPALIVE_MAGIC) return;
        if (bytes.length >= 3 && bytes[0] === WEBRTC_SIGNAL_MAGIC) {
          const senderId = bytes[1];
          try {
            const msg = JSON.parse(new TextDecoder().decode(bytes.subarray(2)));
            this.#handleSignal(senderId, msg).catch(() => {});
          } catch {}
          return;
        }
        this.onPacket(bytes);
      });

      ws.addEventListener('close', () => {
        clearTimeout(timer);
        if (this.ws === ws) {
          this.ws = null;
          this.#stopKeepalive();
        }
        this.connected = this.#hasOpenPeer();
        this.onStatus({
          connected: this.connected,
          transport: this.#activeTransport(),
          peers: this.getPeerSummary(),
        });
        finish(false);
        if (!this._closing && (!initial || settled)) {
          this.#scheduleReconnect();
        }
      });

      ws.addEventListener('error', () => {
        clearTimeout(timer);
        finish(false);
      });
    });
  }

  #startKeepalive() {
    this.#stopKeepalive();
    this._keepaliveTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        try {
          this.ws.send(new Uint8Array([WS_KEEPALIVE_MAGIC]));
        } catch {}
      }
    }, WS_KEEPALIVE_MS);
  }

  #stopKeepalive() {
    if (this._keepaliveTimer) {
      clearInterval(this._keepaliveTimer);
      this._keepaliveTimer = null;
    }
  }

  #scheduleReconnect() {
    if (this._closing || this._reconnectTimer || !this._wsUrl) return;
    const delay = this._reconnectDelayMs;
    this._reconnectDelayMs = Math.min(5000, Math.round(this._reconnectDelayMs * 1.7));
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      if (!this._closing) {
        this.#connectWebSocket(false).catch(() => {});
      }
    }, delay);
  }

  #scheduleP2pRetry() {
    if (this._p2pRetryTimer) {
      clearTimeout(this._p2pRetryTimer);
      this._p2pRetryTimer = null;
    }
    if (this._closing || this.isHost || this._p2pRetries >= 3) return;
    this._p2pRetryTimer = setTimeout(() => {
      this._p2pRetryTimer = null;
      if (this._closing || this.isHost) return;
      const hostPeer = this.peers.get(0);
      if (hostPeer && hostPeer.ready) return;
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      this._p2pRetries++;
      this.#dropPeer(0);
      this.#initiateWebRtc(0).catch(() => {});
      this.#scheduleP2pRetry();
    }, 6000);
  }

  #hasOpenPeer() {
    for (const p of this.peers.values()) {
      if (p.ready && p.dc && p.dc.readyState === 'open') return true;
    }
    return false;
  }

  #activeTransport() {
    if (this.#hasOpenPeer()) return 'p2p-webrtc';
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return 'ws-relay';
    return 'reconnecting';
  }

  sendPacket(bytes) {
    // 1. Always try live WebRTC P2P DataChannel FIRST (even if signaling WS is reconnecting)
    if (this.isHost) {
      const peerId = bytes[0];
      const peer = this.peers.get(peerId);
      if (peer && peer.ready && peer.dc && peer.dc.readyState === 'open' && peer.dc.bufferedAmount < DC_MAX_BUFFERED) {
        try {
          peer.dc.send(bytes.subarray(1));
          return;
        } catch {
          peer.ready = false;
        }
      }
    } else {
      const hostPeer = this.peers.get(0);
      if (hostPeer && hostPeer.ready && hostPeer.dc && hostPeer.dc.readyState === 'open' && hostPeer.dc.bufferedAmount < DC_MAX_BUFFERED) {
        try {
          hostPeer.dc.send(bytes);
          return;
        } catch {
          hostPeer.ready = false;
        }
      }
    }

    // 2. Guaranteed fallback via WebSocket Relay
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(bytes);
      } catch {}
    }
  }

  closeRelay() {
    this._closing = true;
    this.#stopKeepalive();
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    if (this._p2pRetryTimer) {
      clearTimeout(this._p2pRetryTimer);
      this._p2pRetryTimer = null;
    }
    for (const p of this.peers.values()) {
      try { p.dc?.close(); } catch {}
      try { p.pc?.close(); } catch {}
    }
    this.peers.clear();
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try { ws.close(1000, 'leave'); } catch {}
    }
    this._wsUrl = '';
    this.connected = false;
  }

  getPeerSummary() {
    const out = [];
    for (const [id, p] of this.peers.entries()) {
      out.push({ id, connected: true, transport: p.ready ? 'p2p-webrtc' : 'ws-relay' });
    }
    return out;
  }

  #dropPeer(peerId) {
    const existing = this.peers.get(peerId);
    if (!existing) return;
    try { existing.dc?.close(); } catch {}
    try { existing.pc?.close(); } catch {}
    this.peers.delete(peerId);
  }

  async #initiateWebRtc(targetId) {
    const peer = this.#ensurePeer(targetId);
    const dc = peer.pc.createDataChannel('bt-link', { ordered: false, maxRetransmits: 0 });
    this.#bindDataChannel(targetId, peer, dc);

    const offer = await peer.pc.createOffer();
    await peer.pc.setLocalDescription(offer);
    this.#sendSignal(targetId, { type: 'offer', sdp: offer.sdp });
  }

  async #handleSignal(senderId, msg) {
    if (typeof RTCPeerConnection === 'undefined') return;
    if (msg.type === 'offer') {
      // Fresh offer from guest (e.g. initial connect or retry): replace stale peer entry cleanly
      this.#dropPeer(senderId);
      const peer = this.#ensurePeer(senderId);
      await peer.pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
      await this.#flushIce(peer);
      const answer = await peer.pc.createAnswer();
      await peer.pc.setLocalDescription(answer);
      this.#sendSignal(senderId, { type: 'answer', sdp: answer.sdp });
    } else if (msg.type === 'answer') {
      const peer = this.peers.get(senderId);
      if (!peer) return;
      await peer.pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
      await this.#flushIce(peer);
    } else if (msg.type === 'ice' && msg.candidate) {
      const peer = this.#ensurePeer(senderId);
      if (!peer.pc.remoteDescription) {
        peer.pendingIce.push(msg.candidate);
      } else {
        await peer.pc.addIceCandidate(msg.candidate);
      }
    }
  }

  async #flushIce(peer) {
    while (peer.pendingIce.length > 0) {
      const candidate = peer.pendingIce.shift();
      try {
        await peer.pc.addIceCandidate(candidate);
      } catch {}
    }
  }

  #ensurePeer(peerId) {
    if (this.peers.has(peerId)) return this.peers.get(peerId);
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const entry = { pc, dc: null, ready: false, pendingIce: [] };
    this.peers.set(peerId, entry);

    pc.addEventListener('icecandidate', (ev) => {
      if (ev.candidate) {
        this.#sendSignal(peerId, { type: 'ice', candidate: ev.candidate });
      }
    });
    pc.addEventListener('datachannel', (ev) => {
      this.#bindDataChannel(peerId, entry, ev.channel);
    });
    pc.addEventListener('connectionstatechange', () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') {
        entry.ready = false;
        this.connected = this.#hasOpenPeer() || (this.ws?.readyState === WebSocket.OPEN);
        this.onStatus({
          connected: this.connected,
          transport: this.#activeTransport(),
          peers: this.getPeerSummary(),
        });
        if (!this.isHost && pc.connectionState === 'failed') {
          this.#scheduleP2pRetry();
        }
      }
    });
    return entry;
  }

  #bindDataChannel(peerId, entry, dc) {
    dc.binaryType = 'arraybuffer';
    entry.dc = dc;
    dc.addEventListener('open', () => {
      entry.ready = true;
      this.connected = true;
      if (this._p2pRetryTimer) {
        clearTimeout(this._p2pRetryTimer);
        this._p2pRetryTimer = null;
      }
      this.onStatus({
        connected: true,
        transport: 'p2p-webrtc',
        peers: this.getPeerSummary(),
      });
    });
    dc.addEventListener('close', () => {
      entry.ready = false;
      this.connected = this.#hasOpenPeer() || (this.ws?.readyState === WebSocket.OPEN);
      this.onStatus({
        connected: this.connected,
        transport: this.#activeTransport(),
        peers: this.getPeerSummary(),
      });
    });
    dc.addEventListener('error', () => {
      entry.ready = false;
    });
    dc.addEventListener('message', (ev) => {
      if (!(ev.data instanceof ArrayBuffer)) return;
      const raw = new Uint8Array(ev.data);
      if (raw.length === 0) return;
      if (this.isHost) {
        const framed = new Uint8Array(raw.length + 1);
        framed[0] = peerId & 255;
        framed.set(raw, 1);
        this.onPacket(framed);
      } else {
        this.onPacket(raw);
      }
    });
  }

  #sendSignal(targetId, obj) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const payload = new TextEncoder().encode(JSON.stringify(obj));
    const pkt = new Uint8Array(2 + payload.length);
    pkt[0] = WEBRTC_SIGNAL_MAGIC;
    pkt[1] = targetId & 255;
    pkt.set(payload, 2);
    try {
      this.ws.send(pkt);
    } catch {}
  }
}
