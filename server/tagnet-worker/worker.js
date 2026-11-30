/**
 * Tag Team Online Web — Cloudflare Worker + Durable Object TagRelay.
 * Compatibile al 100% con il protocollo C++ di `tag_link.c` (/v1/host, /v1/join, /v1/poll,
 * /v1/leave, /v1/quick*, /v1/ws) con CORS completo per browser e supporto pacchetti 0xFE
 * per il signaling WebRTC SDP/ICE tra Host e Client.
 */

const ROOM_IDLE = 300;
const MEMBER_IDLE = 45;
const MEMBER_TOP = 255;
const MEMBER_KEEP = 300;
const TOUCH_EVERY = 15;
const SWEEP_EVERY = 30;
const QUICK_IDLE = 20;
const QUICK_KEEP = 90;
const QUICK_PLAYERS = 4;
const WEBRTC_SIGNAL_MAGIC = 0xFE;

let lastSweep = 0;

function corsHeaders() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type, x-bt3-release, x-bt3-time, x-bt3-sign",
    "cross-origin-resource-policy": "cross-origin",
  };
}

function reply(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json", ...corsHeaders() },
  });
}

function cleanName(s) {
  return typeof s === "string" ? s.replace(/[\u0000-\u001f"\\]/g, "").slice(0, 24) : "";
}

function cleanAddrs(a) {
  if (!Array.isArray(a)) return [];
  return a.filter((x) => typeof x === "string" && /^(relay=)?[0-9a-fA-F.:]{3,60}$/.test(x)).slice(0, 8);
}

function versionAllowed(env, v) {
  if (!Number.isInteger(v)) return false;
  const list = String(env.ALLOWED_VERSIONS ?? "").split(",").map((x) => Number.parseInt(x, 10)).filter(Number.isInteger);
  return list.length === 0 || list.includes(v);
}

function randomKey() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

function randomCode() {
  const b = new Uint32Array(1);
  crypto.getRandomValues(b);
  return String(100000 + (b[0] % 900000));
}

async function sweep(env, now) {
  if (now >= lastSweep && now - lastSweep < SWEEP_EVERY) return;
  lastSweep = now;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM tag_members WHERE code IN (SELECT code FROM tag_rooms WHERE touched < ?)").bind(now - ROOM_IDLE),
    env.DB.prepare("DELETE FROM tag_rooms WHERE touched < ?").bind(now - ROOM_IDLE),
    env.DB.prepare("DELETE FROM tag_members WHERE touched < ?").bind(now - MEMBER_KEEP),
    env.DB.prepare("DELETE FROM tag_quick WHERE (code IS NULL AND touched < ?) OR (code IS NOT NULL AND touched < ?)").bind(now - QUICK_IDLE, now - QUICK_KEEP),
  ]);
}

async function quickState(env, t, now) {
  if (t.code) {
    const room = await env.DB.prepare("SELECT host_name, host_addrs, host_seen FROM tag_rooms WHERE code = ?").bind(t.code).first();
    if (!room) return { error: "no ticket" };
    const all = await env.DB.prepare("SELECT name, role FROM tag_quick WHERE code = ? ORDER BY role").bind(t.code).all();
    return {
      state: "matched",
      code: t.code,
      roomKey: t.mkey,
      id: t.id,
      role: t.role,
      team: t.role >> 1,
      host: { name: room.host_name, addrs: JSON.parse(room.host_addrs), seen: room.host_seen },
      players: all.results.map((p) => ({ role: p.role, name: p.name })),
    };
  }
  const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM tag_quick WHERE code IS NULL AND v = ? AND touched >= ?").bind(t.v, now - QUICK_IDLE).first();
  return { state: "waiting", waiting: n.n, need: QUICK_PLAYERS };
}

async function quickMatch(env, v, now) {
  const rows = await env.DB.prepare("SELECT * FROM tag_quick WHERE code IS NULL AND v = ? AND touched >= ? ORDER BY created, ticket LIMIT ?")
    .bind(v, now - QUICK_IDLE, QUICK_PLAYERS).all();
  if (rows.results.length < QUICK_PLAYERS) return false;
  const order = rows.results.slice();
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const hostKey = randomKey();
  let code = null;
  for (let tries = 0; tries < 8 && !code; tries++) {
    const c = randomCode();
    const r = await env.DB.prepare("INSERT OR IGNORE INTO tag_rooms (code, v, host_key, host_name, host_addrs, host_seen, created, touched) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(c, v, hostKey, order[0].name, order[0].addrs, order[0].seen, now, now).run();
    if (r.meta.changes === 1) code = c;
  }
  if (!code) return false;
  const writes = [env.DB.prepare("UPDATE tag_quick SET code = ?, mkey = ?, id = 0, role = 0, touched = ? WHERE ticket = ?").bind(code, hostKey, now, order[0].ticket)];
  for (let i = 1; i < order.length; i++) {
    const mkey = randomKey();
    writes.push(env.DB.prepare("INSERT INTO tag_members (code, id, key, name, addrs, seen, watch, touched) VALUES (?, ?, ?, ?, ?, ?, 0, ?)")
      .bind(code, i, mkey, order[i].name, order[i].addrs, order[i].seen, now));
    writes.push(env.DB.prepare("UPDATE tag_quick SET code = ?, mkey = ?, id = ?, role = ?, touched = ? WHERE ticket = ?").bind(code, mkey, i, i, now, order[i].ticket));
  }
  await env.DB.batch(writes);
  return true;
}

async function whoIs(env, code, key, now) {
  if (typeof code !== "string" || typeof key !== "string") return null;
  const room = await env.DB.prepare("SELECT * FROM tag_rooms WHERE code = ?").bind(code).first();
  if (!room || room.touched < now - ROOM_IDLE) return null;
  if (room.host_key === key) return { room, owner: true };
  const m = await env.DB.prepare("SELECT * FROM tag_members WHERE code = ? AND key = ?").bind(code, key).first();
  return m && m.touched >= now - MEMBER_KEEP ? { room, owner: false, member: m } : null;
}

export async function handle(request, env, now) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  if (request.method === "GET" && url.pathname === "/") {
    return new Response("Tag Team Online Web Worker\n", {
      headers: { "content-type": "text/plain; charset=utf-8", ...corsHeaders() },
    });
  }
  if (request.method === "GET" && url.pathname === "/v1/ws") {
    if ((request.headers.get("upgrade") || "").toLowerCase() !== "websocket") return reply({ error: "bad request" }, 426);
    if (!env.RELAY) return reply({ error: "no relay" }, 503);
    await sweep(env, now);
    const who = await whoIs(env, url.searchParams.get("code"), url.searchParams.get("key"), now);
    if (!who) return reply({ error: "no room" }, 404);
    const headers = new Headers(request.headers);
    headers.set("x-tag-who", who.owner ? "h" : "m" + who.member.id);
    const stub = env.RELAY.get(env.RELAY.idFromName(who.room.code));
    return stub.fetch(new Request(request.url, { headers }));
  }

  if (request.method !== "POST" || !url.pathname.startsWith("/v1/")) return reply({ error: "bad request" }, 404);
  let body;
  try {
    const raw = await request.arrayBuffer();
    if (raw.byteLength > 4096) return reply({ error: "bad request" }, 413);
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return reply({ error: "bad request" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return reply({ error: "bad request" }, 400);
  const what = url.pathname.slice(4);
  const ip = request.headers.get("cf-connecting-ip") ?? "";

  if (what === "hello") return reply({ ok: versionAllowed(env, body.v), v: body.v ?? null, now });
  await sweep(env, now);

  if (what === "host") {
    if (!versionAllowed(env, body.v)) return reply({ error: "version" }, 409);
    const key = randomKey();
    for (let tries = 0; tries < 8; tries++) {
      const code = randomCode();
      const r = await env.DB.prepare("INSERT OR IGNORE INTO tag_rooms (code, v, host_key, host_name, host_addrs, host_seen, created, touched) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(code, body.v, key, cleanName(body.name), JSON.stringify(cleanAddrs(body.addrs)), ip, now, now).run();
      if (r.meta.changes === 1) return reply({ code, key, id: 0, you: ip });
    }
    return reply({ error: "busy" }, 503);
  }

  if (what === "join") {
    const code = String(body.code ?? "").replace(/\D/g, "");
    const room = await env.DB.prepare("SELECT * FROM tag_rooms WHERE code = ?").bind(code).first();
    if (!room || room.touched < now - ROOM_IDLE) return reply({ error: "no room" }, 404);
    if (room.v !== body.v) return reply({ error: "version" }, 409);
    const max = Number(env.MAX_MEMBERS) || 19;
    const count = await env.DB.prepare("SELECT COUNT(*) FILTER (WHERE touched >= ?) AS n, COALESCE(MAX(id), 0) AS top FROM tag_members WHERE code = ?").bind(now - MEMBER_IDLE, code).first();
    if (count.n >= max) return reply({ error: "full" }, 409);
    const key = randomKey();
    let id = 0;
    let candidates = count.top < MEMBER_TOP ? [count.top + 1] : null;
    for (let round = 0; round < 2 && !id; round++) {
      if (candidates === null) {
        const taken = new Set((await env.DB.prepare("SELECT id FROM tag_members WHERE code = ?").bind(code).all()).results.map((r) => r.id));
        candidates = [];
        for (let n = 1; n <= MEMBER_TOP && candidates.length < 4; n++) if (!taken.has(n)) candidates.push(n);
      }
      for (const n of candidates) {
        const r = await env.DB.prepare("INSERT OR IGNORE INTO tag_members (code, id, key, name, addrs, seen, watch, touched) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .bind(code, n, key, cleanName(body.name), JSON.stringify(cleanAddrs(body.addrs)), ip, body.watch ? 1 : 0, now).run();
        if (r.meta.changes === 1) { id = n; break; }
      }
      candidates = null;
    }
    if (!id) return reply({ error: "full" }, 409);
    await env.DB.prepare("UPDATE tag_rooms SET touched = ? WHERE code = ?").bind(now, code).run();
    return reply({ key, id, you: ip, host: { name: room.host_name, addrs: JSON.parse(room.host_addrs), seen: room.host_seen } });
  }

  if (what === "quick") {
    if (!versionAllowed(env, body.v)) return reply({ error: "version" }, 409);
    let t = null;
    if (typeof body.ticket === "string" && typeof body.key === "string") {
      t = await env.DB.prepare("SELECT * FROM tag_quick WHERE ticket = ? AND key = ?").bind(body.ticket, body.key).first();
    }
    if (!t) {
      const ticket = randomKey();
      const key = randomKey();
      await env.DB.prepare("INSERT INTO tag_quick (ticket, key, v, name, addrs, seen, created, touched) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(ticket, key, body.v, cleanName(body.name), JSON.stringify(cleanAddrs(body.addrs)), ip, now, now).run();
      t = { ticket, key, v: body.v, code: null };
    }
    if (!t.code) await quickMatch(env, t.v, now);
    t = await env.DB.prepare("SELECT * FROM tag_quick WHERE ticket = ?").bind(t.ticket).first();
    return reply({ ticket: t.ticket, key: t.key, ...(await quickState(env, t, now)) });
  }

  if (what === "quickpoll" || what === "quickleave") {
    const t = typeof body.ticket === "string" && typeof body.key === "string"
      ? await env.DB.prepare("SELECT * FROM tag_quick WHERE ticket = ? AND key = ?").bind(body.ticket, body.key).first()
      : null;
    if (!t) return reply({ error: "no ticket" }, 404);
    if (what === "quickleave") {
      if (!t.code) await env.DB.prepare("DELETE FROM tag_quick WHERE ticket = ?").bind(t.ticket).run();
      return reply({});
    }
    if (!t.code) {
      if (now - t.touched >= TOUCH_EVERY / 2) await env.DB.prepare("UPDATE tag_quick SET touched = ? WHERE ticket = ?").bind(now, t.ticket).run();
      await quickMatch(env, t.v, now);
      const again = await env.DB.prepare("SELECT * FROM tag_quick WHERE ticket = ?").bind(t.ticket).first();
      return reply(await quickState(env, again ?? t, now));
    }
    return reply(await quickState(env, t, now));
  }

  const who = await whoIs(env, body.code, body.key, now);
  if (!who) return reply({ error: "no room" }, 404);
  const code = who.room.code;

  if (what === "poll") {
    if (who.owner) {
      if (now - who.room.touched >= TOUCH_EVERY) await env.DB.prepare("UPDATE tag_rooms SET touched = ? WHERE code = ?").bind(now, code).run();
      const rows = await env.DB.prepare("SELECT id, name, addrs, seen, watch FROM tag_members WHERE code = ? AND touched >= ? ORDER BY id").bind(code, now - MEMBER_IDLE).all();
      return reply({ members: rows.results.map((m) => ({ id: m.id, name: m.name, addrs: JSON.parse(m.addrs), seen: m.seen, watch: !!m.watch })) });
    }
    const writes = [];
    if (now - who.member.touched >= TOUCH_EVERY || who.member.seen !== ip) {
      writes.push(env.DB.prepare("UPDATE tag_members SET touched = ?, seen = ? WHERE code = ? AND id = ?").bind(now, ip, code, who.member.id));
    }
    if (now - who.room.touched >= TOUCH_EVERY) writes.push(env.DB.prepare("UPDATE tag_rooms SET touched = ? WHERE code = ?").bind(now, code));
    if (writes.length) await env.DB.batch(writes);
    return reply({ host: { name: who.room.host_name, addrs: JSON.parse(who.room.host_addrs), seen: who.room.host_seen } });
  }

  if (what === "addrs") {
    const addrs = JSON.stringify(cleanAddrs(body.addrs));
    if (who.owner) await env.DB.prepare("UPDATE tag_rooms SET host_addrs = ?, touched = ? WHERE code = ?").bind(addrs, now, code).run();
    else await env.DB.prepare("UPDATE tag_members SET addrs = ?, touched = ? WHERE code = ? AND id = ?").bind(addrs, now, code, who.member.id).run();
    return reply({});
  }

  if (what === "leave") {
    if (who.owner) {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM tag_members WHERE code = ?").bind(code),
        env.DB.prepare("DELETE FROM tag_rooms WHERE code = ?").bind(code),
      ]);
    } else {
      await env.DB.prepare("DELETE FROM tag_members WHERE code = ? AND id = ?").bind(code, who.member.id).run();
    }
    return reply({});
  }

  return reply({ error: "bad request" }, 404);
}

export default {
  async fetch(request, env) {
    try {
      return await handle(request, env, Math.floor(Date.now() / 1000));
    } catch (e) {
      console.error("tagnet: " + (e && e.message));
      return reply({ error: "unavailable" }, 503);
    }
  },
};

export class TagRelay {
  constructor(state) {
    this.state = state;
  }
  async fetch(request) {
    const who = request.headers.get("x-tag-who") || "";
    if (!/^(h|m\d{1,3})$/.test(who)) return new Response("bad request", { status: 400 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    for (const old of this.state.getWebSockets(who)) {
      try { old.close(1000, "replaced"); } catch {}
    }
    this.state.acceptWebSocket(server, [who]);
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(ws, message) {
    if (typeof message === "string") return;
    const bytes = new Uint8Array(message);
    if (bytes.byteLength < 2) return;
    const tag = this.state.getTags(ws)[0] || "";

    // Pacchetti di controllo WebRTC signaling: [0xFE, targetPeerId, ...json]
    if (bytes[0] === WEBRTC_SIGNAL_MAGIC) {
      if (bytes.byteLength > 16384 || bytes.byteLength < 3) return;
      const senderId = tag === "h" ? 0 : Number(tag.slice(1)) & 255;
      const targetTag = bytes[1] === 0 ? "h" : "m" + bytes[1];
      const out = new Uint8Array(bytes.length);
      out[0] = WEBRTC_SIGNAL_MAGIC;
      out[1] = senderId;
      out.set(bytes.subarray(2), 2);
      for (const dst of this.state.getWebSockets(targetTag)) {
        try { dst.send(out); } catch {}
      }
      return;
    }

    if (bytes.byteLength > 2048) return;
    if (tag === "h") {
      for (const m of this.state.getWebSockets("m" + bytes[0])) {
        try { m.send(bytes.subarray(1)); } catch {}
      }
    } else if (tag.startsWith("m")) {
      const out = new Uint8Array(bytes.length + 1);
      out[0] = Number(tag.slice(1)) & 255;
      out.set(bytes, 1);
      for (const h of this.state.getWebSockets("h")) {
        try { h.send(out); } catch {}
      }
    }
  }
  webSocketClose(ws, code) {
    try { ws.close(code === 1005 ? 1000 : code, "closed"); } catch {}
  }
  webSocketError(ws) {
    try { ws.close(1011, "error"); } catch {}
  }
}
