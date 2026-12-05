#!/usr/bin/env node
/**
 * Standalone Node.js TagNet room signaling & relay server (built-in HTTP + RFC 6455 WebSocket,
 * zero external dependencies).
 *
 * Usage:
 *   node server/tagnet-worker/local-server.mjs [--port 8787]
 */
import crypto from 'node:crypto';
import http from 'node:http';

const ROOM_IDLE = 300;
const MEMBER_IDLE = 45;
const WEBRTC_SIGNAL_MAGIC = 0xFE;
const WS_KEEPALIVE_MAGIC = 0xFD;
const WS_PING_MS = 20000;
const WS_MAX_BACKPRESSURE = 256 * 1024;

function randomKey() {
  return crypto.randomBytes(16).toString('hex');
}

function randomCode() {
  return String(100000 + crypto.randomInt(0, 900000));
}

function cleanName(s) {
  return typeof s === 'string' ? s.replace(/[\u0000-\u001f"\\]/g, '').slice(0, 24) : '';
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-BT3-Release, X-BT3-Time, X-BT3-Sign',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  };
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...corsHeaders() });
  res.end(JSON.stringify(obj));
}

// Minimal RFC 6455 WebSocket frame encoder/decoder
function encodeWsBinary(payload) {
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const len = buf.length;
  let head;
  if (len < 126) {
    head = Buffer.alloc(2);
    head[0] = 0x82; // FIN + binary opcode
    head[1] = len;
  } else if (len < 65536) {
    head = Buffer.alloc(4);
    head[0] = 0x82;
    head[1] = 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[0] = 0x82;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([head, buf]);
}

function createWsClient(socket, onMessage, onClose) {
  socket.setNoDelay(true);
  socket.setKeepAlive(true, 15000);

  let recv = Buffer.alloc(0);
  let fragChunks = null;
  let closed = false;

  const pingTimer = setInterval(() => {
    if (!closed && !socket.destroyed && socket.writableLength < WS_MAX_BACKPRESSURE) {
      // RFC 6455 Ping frame (FIN=1, opcode=0x9, len=0)
      socket.write(Buffer.from([0x89, 0x00]));
    }
  }, WS_PING_MS);
  if (typeof pingTimer.unref === 'function') pingTimer.unref();

  const cleanup = () => {
    clearInterval(pingTimer);
    if (!closed) {
      closed = true;
      onClose();
    }
  };

  const client = {
    send(data) {
      if (!closed && !socket.destroyed && socket.writableLength < WS_MAX_BACKPRESSURE) {
        socket.write(encodeWsBinary(data));
      }
    },
    close(code = 1000) {
      if (closed) return;
      closed = true;
      clearInterval(pingTimer);
      const frame = Buffer.alloc(4);
      frame[0] = 0x88;
      frame[1] = 2;
      frame.writeUInt16BE(code, 2);
      try { socket.end(frame); } catch {}
    },
  };

  socket.on('data', (chunk) => {
    recv = Buffer.concat([recv, chunk]);
    while (recv.length >= 2) {
      const b0 = recv[0];
      const b1 = recv[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0F;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7F;
      let pos = 2;

      if (len === 126) {
        if (recv.length < 4) return;
        len = recv.readUInt16BE(2);
        pos = 4;
      } else if (len === 127) {
        if (recv.length < 10) return;
        len = Number(recv.readBigUInt64BE(2));
        pos = 10;
      }
      if (len > 65536) {
        client.close(1009);
        cleanup();
        return;
      }
      if (masked && recv.length < pos + 4) return;
      const maskKey = masked ? recv.subarray(pos, pos + 4) : null;
      if (masked) pos += 4;
      if (recv.length < pos + len) return;

      const payload = Buffer.from(recv.subarray(pos, pos + len));
      recv = recv.subarray(pos + len);

      if (masked) {
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= maskKey[i & 3];
        }
      }

      if (opcode === 0x8) {
        client.close();
        cleanup();
        return;
      }
      if (opcode === 0x9) {
        // Pong
        const pong = Buffer.concat([
          Buffer.from([0x8A, payload.length < 126 ? payload.length : 0]),
          payload.length < 126 ? payload : Buffer.alloc(0),
        ]);
        if (!socket.destroyed) socket.write(pong);
        continue;
      }
      if (opcode === 0xA) {
        // Pong response to our server Ping
        continue;
      }
      if (opcode === 0x2 || opcode === 0x1) {
        if (fin) {
          fragChunks = null;
          onMessage(new Uint8Array(payload));
        } else {
          fragChunks = [payload];
        }
      } else if (opcode === 0x0 && fragChunks) {
        fragChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(fragChunks);
          fragChunks = null;
          onMessage(new Uint8Array(full));
        }
      }
    }
  });

  socket.on('close', cleanup);
  socket.on('error', cleanup);
  return client;
}

export function createTagNetLocalServer() {
  const rooms = new Map(); // code -> { code, v, hostKey, hostName, hostAddrs, touched, nextId, members: Map<id, ...>, sockets: Map<tag, client> }
  const quickQueue = new Map(); // ticket -> { ticket, key, v, name, addrs, created, touched, match }

  function sweep() {
    const now = Math.floor(Date.now() / 1000);
    for (const [code, r] of rooms.entries()) {
      if (r.touched < now - ROOM_IDLE) {
        for (const ws of r.sockets.values()) ws.close(1000);
        rooms.delete(code);
      } else {
        for (const [id, m] of r.members.entries()) {
          if (m.touched < now - 300) r.members.delete(id);
        }
      }
    }
  }

  function whoIs(code, key) {
    const r = rooms.get(String(code || ''));
    if (!r) return null;
    if (r.hostKey === key) return { room: r, owner: true, tag: 'h' };
    for (const m of r.members.values()) {
      if (m.key === key) return { room: r, owner: false, member: m, tag: `m${m.id}` };
    }
    return null;
  }

  const server = http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders());
      res.end();
      return;
    }
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/plain', ...corsHeaders() });
      res.end('Tag Team Online Local Signaling + Relay Server\n');
      return;
    }
    if (req.method !== 'POST' || !url.pathname.startsWith('/v1/')) {
      sendJson(res, 404, { error: 'bad request' });
      return;
    }

    const chunks = [];
    for await (const c of req) chunks.push(c);
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      sendJson(res, 400, { error: 'bad request' });
      return;
    }

    sweep();
    const now = Math.floor(Date.now() / 1000);
    const what = url.pathname.slice(4);
    const ip = req.socket.remoteAddress || '127.0.0.1';

    if (what === 'hello') {
      return sendJson(res, 200, { ok: Number.isInteger(body.v), v: body.v ?? null, now });
    }

    if (what === 'host') {
      if (!Number.isInteger(body.v)) return sendJson(res, 409, { error: 'version' });
      let code = randomCode();
      while (rooms.has(code)) code = randomCode();
      const key = randomKey();
      rooms.set(code, {
        code,
        v: body.v,
        mode: body.mode === 'classic' ? 'classic' : 'tag',
        hostKey: key,
        hostName: cleanName(body.name),
        hostAddrs: Array.isArray(body.addrs) ? body.addrs : [],
        touched: now,
        nextId: 1,
        members: new Map(),
        sockets: new Map(),
      });
      return sendJson(res, 200, { code, key, id: 0, mode: body.mode === 'classic' ? 'classic' : 'tag', you: ip });
    }

    if (what === 'join') {
      const code = String(body.code ?? '').replace(/\D/g, '');
      const room = rooms.get(code);
      if (!room) return sendJson(res, 404, { error: 'no room' });
      if (typeof body.mode === 'string' && room.mode !== body.mode) {
        return sendJson(res, 409, { error: 'mode', mode: room.mode });
      }
      if (room.v !== body.v) return sendJson(res, 409, { error: 'version' });
      if (room.mode === 'classic' && !body.watch) {
        const players = [...room.members.values()].filter((m) => !m.watch).length;
        if (players >= 1) return sendJson(res, 409, { error: 'full' });
      }
      if (room.members.size >= 19) return sendJson(res, 409, { error: 'full' });
      const id = room.nextId++;
      const key = randomKey();
      room.members.set(id, {
        id,
        key,
        name: cleanName(body.name),
        addrs: Array.isArray(body.addrs) ? body.addrs : [],
        seen: ip,
        watch: !!body.watch,
        touched: now,
      });
      room.touched = now;
      return sendJson(res, 200, {
        key,
        id,
        you: ip,
        host: { name: room.hostName, addrs: room.hostAddrs, seen: ip },
      });
    }

    if (what === 'quick') {
      if (!Number.isInteger(body.v)) return sendJson(res, 409, { error: 'version' });
      const ticket = randomKey();
      const key = randomKey();
      const entry = { ticket, key, v: body.v, name: cleanName(body.name), created: now, touched: now, match: null };
      quickQueue.set(ticket, entry);
      const waiting = [...quickQueue.values()].filter((x) => x.v === body.v && !x.match);
      if (waiting.length >= 4) {
        const group = waiting.slice(0, 4);
        let code = randomCode();
        while (rooms.has(code)) code = randomCode();
        const hostKey = randomKey();
        const room = { code, v: body.v, hostKey, hostName: group[0].name, hostAddrs: [], touched: now, nextId: 4, members: new Map(), sockets: new Map() };
        rooms.set(code, room);
        group[0].match = { code, roomKey: hostKey, id: 0, role: 0, team: 0, host: { name: group[0].name, addrs: [], seen: ip }, players: group.map((g, i) => ({ role: i, name: g.name })) };
        for (let i = 1; i < 4; i++) {
          const mk = randomKey();
          room.members.set(i, { id: i, key: mk, name: group[i].name, addrs: [], seen: ip, watch: false, touched: now });
          group[i].match = { code, roomKey: mk, id: i, role: i, team: i >> 1, host: { name: group[0].name, addrs: [], seen: ip }, players: group[0].match.players };
        }
      }
      if (entry.match) return sendJson(res, 200, { ticket, key, state: 'matched', ...entry.match });
      return sendJson(res, 200, { ticket, key, state: 'waiting', waiting: waiting.length, need: 4 });
    }

    if (what === 'quickpoll') {
      const t = quickQueue.get(body.ticket);
      if (!t || t.key !== body.key) return sendJson(res, 404, { error: 'no ticket' });
      t.touched = now;
      if (t.match) return sendJson(res, 200, { state: 'matched', ...t.match });
      const waiting = [...quickQueue.values()].filter((x) => x.v === t.v && !x.match).length;
      return sendJson(res, 200, { state: 'waiting', waiting, need: 4 });
    }

    if (what === 'quickleave') {
      quickQueue.delete(body.ticket);
      return sendJson(res, 200, {});
    }

    const who = whoIs(body.code, body.key);
    if (!who) return sendJson(res, 404, { error: 'no room' });
    const room = who.room;

    if (what === 'poll') {
      if (who.owner) {
        room.touched = now;
        const members = [...room.members.values()]
          .filter((m) => m.touched >= now - MEMBER_IDLE)
          .map((m) => ({ id: m.id, name: m.name, addrs: m.addrs, seen: m.seen, watch: m.watch }));
        return sendJson(res, 200, { members });
      }
      who.member.touched = now;
      room.touched = now;
      return sendJson(res, 200, { host: { name: room.hostName, addrs: room.hostAddrs, seen: ip } });
    }

    if (what === 'addrs') {
      if (who.owner) room.hostAddrs = Array.isArray(body.addrs) ? body.addrs : [];
      else who.member.addrs = Array.isArray(body.addrs) ? body.addrs : [];
      room.touched = now;
      return sendJson(res, 200, {});
    }

    if (what === 'leave') {
      if (who.owner) {
        for (const ws of room.sockets.values()) ws.close(1000);
        rooms.delete(room.code);
      } else {
        const ws = room.sockets.get(who.tag);
        if (ws) ws.close(1000);
        room.sockets.delete(who.tag);
        room.members.delete(who.member.id);
      }
      return sendJson(res, 200, {});
    }

    return sendJson(res, 404, { error: 'bad request' });
  });

  server.on('upgrade', (req, socket) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== '/v1/ws') {
      socket.destroy();
      return;
    }
    const who = whoIs(url.searchParams.get('code'), url.searchParams.get('key'));
    if (!who) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }
    const wsKey = req.headers['sec-websocket-key'];
    if (!wsKey) {
      socket.destroy();
      return;
    }
    const accept = crypto
      .createHash('sha1')
      .update(wsKey + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');

    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    const { room, tag } = who;
    const prev = room.sockets.get(tag);
    if (prev) prev.close(1000);

    const client = createWsClient(
      socket,
      (bytes) => {
        if (bytes.length === 0) return;
        const nowSec = Math.floor(Date.now() / 1000);
        room.touched = nowSec;
        if (!who.owner && who.member) who.member.touched = nowSec;
        if (bytes[0] === WS_KEEPALIVE_MAGIC) {
          client.send(new Uint8Array([WS_KEEPALIVE_MAGIC]));
          return;
        }
        if (bytes.length < 2) return;
        if (bytes[0] === WEBRTC_SIGNAL_MAGIC) {
          if (bytes.length > 16384 || bytes.length < 3) return;
          const senderId = tag === 'h' ? 0 : Number(tag.slice(1)) & 255;
          const targetTag = bytes[1] === 0 ? 'h' : `m${bytes[1]}`;
          const out = new Uint8Array(bytes.length);
          out[0] = WEBRTC_SIGNAL_MAGIC;
          out[1] = senderId;
          out.set(bytes.subarray(2), 2);
          room.sockets.get(targetTag)?.send(out);
          return;
        }
        if (bytes.length > 2048) return;
        if (tag === 'h') {
          room.sockets.get(`m${bytes[0]}`)?.send(bytes.subarray(1));
        } else {
          const out = new Uint8Array(bytes.length + 1);
          out[0] = Number(tag.slice(1)) & 255;
          out.set(bytes, 1);
          room.sockets.get('h')?.send(out);
        }
      },
      () => {
        if (room.sockets.get(tag) === client) {
          room.sockets.delete(tag);
        }
      }
    );
    room.sockets.set(tag, client);
  });

  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let port = 8787;
  for (let i = 2; i < process.argv.length; i++) {
    if (process.argv[i] === '--port' && process.argv[i + 1]) {
      port = Number.parseInt(process.argv[++i], 10);
    }
  }
  const srv = createTagNetLocalServer();
  srv.listen(port, '127.0.0.1', () => {
    console.log(`[tagnet-local] Listening on http://127.0.0.1:${port}`);
  });
}
