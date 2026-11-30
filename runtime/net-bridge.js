/**
 * NetBridge — Ponte WebSocket + WebRTC DataChannel per il netcode di `tag_link.c`.
 *
 * - Gestisce POST JSON su `/v1/*` per creazione stanza, join con codice e polling.
 * - Apre il WebSocket `/v1/ws?code=&key=` verso il Durable Object / Node TagRelay.
 * - Negozia automaticamente connessioni P2P WebRTC (`RTCDataChannel`) usando pacchetti
 *   di controllo `0xFE` sullo stesso WebSocket, mantenendo fallback istantaneo via WS Relay
 *   quando un peer non è raggiungibile in P2P.
 */

const WEBRTC_SIGNAL_MAGIC = 0xFE;

export class NetBridge {
  constructor(opts = {}) {
    this.serviceUrl = (opts.serviceUrl || '').replace(/\/+$/, '');
    this.iceServers = opts.iceServers || [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.l.google.com:19302' }];
    this.onPacket = typeof opts.onPacket === 'function' ? opts.onPacket : () => {};
    this.onStatus = typeof opts.onStatus === 'function' ? opts.onStatus : () => {};

    this.ws = null;
    this.isHost = false;
    this.myId = 0;
    this.peers = new Map(); // peerId -> { pc, dc, ready, transport: 'ws'|'webrtc' }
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
    this.isHost = !!isHost;
    this.myId = myId | 0;

    let wsUrl = String(rawUrl || '');
    if (wsUrl.startsWith('https://')) wsUrl = 'wss://' + wsUrl.slice(8);
    else if (wsUrl.startsWith('http://')) wsUrl = 'ws://' + wsUrl.slice(7);

    return new Promise((resolve) => {
      let settled = false;
      const ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
      }, 8000);

      ws.addEventListener('open', () => {
        clearTimeout(timer);
        this.connected = true;
        this.onStatus({ connected: true, transport: 'ws-relay', peers: this.getPeerSummary() });
        // Il guest avvia la negoziazione WebRTC verso l'host (peerId 0)
        if (!this.isHost && typeof RTCPeerConnection !== 'undefined') {
          this.#initiateWebRtc(0).catch(() => {});
        }
        if (!settled) {
          settled = true;
          resolve(true);
        }
      });

      ws.addEventListener('message', (ev) => {
        const bytes = new Uint8Array(ev.data);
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
        this.connected = false;
        this.onStatus({ connected: false, transport: 'closed', peers: [] });
        if (!settled) {
          settled = true;
          resolve(false);
        }
      });

      ws.addEventListener('error', () => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve(false);
        }
      });
    });
  }

  sendPacket(bytes) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    // Instrada su WebRTC DataChannel se il peer ha P2P aperto
    if (this.isHost) {
      const peerId = bytes[0];
      const peer = this.peers.get(peerId);
      if (peer && peer.ready && peer.dc && peer.dc.readyState === 'open') {
        try {
          peer.dc.send(bytes.subarray(1));
          return;
        } catch {}
      }
    } else {
      const hostPeer = this.peers.get(0);
      if (hostPeer && hostPeer.ready && hostPeer.dc && hostPeer.dc.readyState === 'open') {
        try {
          hostPeer.dc.send(bytes);
          return;
        } catch {}
      }
    }

    // Fallback garantito via WebSocket Relay
    this.ws.send(bytes);
  }

  closeRelay() {
    for (const p of this.peers.values()) {
      try { p.dc?.close(); } catch {}
      try { p.pc?.close(); } catch {}
    }
    this.peers.clear();
    if (this.ws) {
      try { this.ws.close(1000, 'leave'); } catch {}
      this.ws = null;
    }
    this.connected = false;
  }

  getPeerSummary() {
    const out = [];
    for (const [id, p] of this.peers.entries()) {
      out.push({ id, transport: p.ready ? 'p2p-webrtc' : 'ws-relay' });
    }
    return out;
  }

  async #initiateWebRtc(targetId) {
    const peer = this.#ensurePeer(targetId);
    const dc = peer.pc.createDataChannel('bt3-link', { ordered: false, maxRetransmits: 0 });
    this.#bindDataChannel(targetId, peer, dc);

    const offer = await peer.pc.createOffer();
    await peer.pc.setLocalDescription(offer);
    this.#sendSignal(targetId, { type: 'offer', sdp: offer.sdp });
  }

  async #handleSignal(senderId, msg) {
    if (typeof RTCPeerConnection === 'undefined') return;
    const peer = this.#ensurePeer(senderId);
    if (msg.type === 'offer') {
      await peer.pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
      const answer = await peer.pc.createAnswer();
      await peer.pc.setLocalDescription(answer);
      this.#sendSignal(senderId, { type: 'answer', sdp: answer.sdp });
    } else if (msg.type === 'answer') {
      await peer.pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
    } else if (msg.type === 'ice' && msg.candidate) {
      await peer.pc.addIceCandidate(msg.candidate);
    }
  }

  #ensurePeer(peerId) {
    if (this.peers.has(peerId)) return this.peers.get(peerId);
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const entry = { pc, dc: null, ready: false };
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
        this.onStatus({ connected: this.connected, peers: this.getPeerSummary() });
      }
    });
    return entry;
  }

  #bindDataChannel(peerId, entry, dc) {
    dc.binaryType = 'arraybuffer';
    entry.dc = dc;
    dc.addEventListener('open', () => {
      entry.ready = true;
      this.onStatus({ connected: this.connected, peers: this.getPeerSummary() });
    });
    dc.addEventListener('close', () => {
      entry.ready = false;
      this.onStatus({ connected: this.connected, peers: this.getPeerSummary() });
    });
    dc.addEventListener('message', (ev) => {
      const raw = new Uint8Array(ev.data);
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
    this.ws.send(pkt);
  }
}
