#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createTagNetLocalServer } from './local-server.mjs';

async function post(base, path, body) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json() };
}

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    const inbox = [];
    const waiters = [];
    ws.addEventListener('message', (ev) => {
      const data = new Uint8Array(ev.data);
      if (waiters.length > 0) waiters.shift()(data);
      else inbox.push(data);
    });
    ws.addEventListener('open', () => {
      resolve({
        ws,
        send: (u8) => ws.send(u8),
        recv: () =>
          inbox.length > 0
            ? Promise.resolve(inbox.shift())
            : new Promise((r) => waiters.push(r)),
        close: () => ws.close(),
      });
    });
    ws.addEventListener('error', reject);
  });
}

async function run() {
  const srv = createTagNetLocalServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  const base = `http://127.0.0.1:${port}`;
  const wsBase = `ws://127.0.0.1:${port}`;

  try {
    // 1. Hello
    const hello = await post(base, '/v1/hello', { v: 8 });
    assert.equal(hello.status, 200);
    assert.equal(hello.json.ok, true);

    // 2. Host creates room
    const host = await post(base, '/v1/host', { v: 8, name: 'GokuHost', addrs: [] });
    assert.equal(host.status, 200);
    assert.match(host.json.code, /^\d{6}$/);
    const code = host.json.code;

    // 3. Three guests join (4-player Tag Team room)
    const guests = [];
    for (const name of ['Vegeta', 'Gohan', 'Piccolo']) {
      const g = await post(base, '/v1/join', { v: 8, code, name, addrs: [], watch: false });
      assert.equal(g.status, 200);
      assert.ok(g.json.id >= 1 && g.json.id <= 3);
      guests.push(g.json);
    }

    // 4. Host polls roster
    const poll = await post(base, '/v1/poll', { code, key: host.json.key });
    assert.equal(poll.status, 200);
    assert.equal(poll.json.members.length, 3);

    // 5. Open WebSocket relays for Host + all 3 Guests
    const wsHost = await connectWs(`${wsBase}/v1/ws?code=${code}&key=${host.json.key}`);
    const wsGuests = await Promise.all(
      guests.map((g) => connectWs(`${wsBase}/v1/ws?code=${code}&key=${g.key}`))
    );

    // 6. Guest 2 -> Host binary game frame
    const g2Frame = new Uint8Array([0x54, 0x47, 0x4C, 0x31, 0xAA, 0xBB]);
    wsGuests[1].send(g2Frame);
    const rxAtHost = await wsHost.recv();
    assert.equal(rxAtHost[0], guests[1].id);
    assert.deepEqual(rxAtHost.subarray(1), g2Frame);

    // 7. Host -> Guest 3 binary game frame
    const hToG3 = new Uint8Array([guests[2].id, 0x54, 0x47, 0x4C, 0x31, 0xCC]);
    wsHost.send(hToG3);
    const rxAtG3 = await wsGuests[2].recv();
    assert.deepEqual(rxAtG3, hToG3.subarray(1));

    // 8. WebRTC SDP/ICE signaling packet (0xFE) Host -> Guest 1 and Guest 1 -> Host
    const offerPayload = new TextEncoder().encode(JSON.stringify({ type: 'offer', sdp: 'v=0\r\n...' }));
    const sigOut = new Uint8Array(2 + offerPayload.length);
    sigOut[0] = 0xFE;
    sigOut[1] = guests[0].id;
    sigOut.set(offerPayload, 2);
    wsHost.send(sigOut);

    const sigAtG1 = await wsGuests[0].recv();
    assert.equal(sigAtG1[0], 0xFE);
    assert.equal(sigAtG1[1], 0); // sender = host (0)
    assert.equal(JSON.parse(new TextDecoder().decode(sigAtG1.subarray(2))).type, 'offer');

    const ansPayload = new TextEncoder().encode(JSON.stringify({ type: 'answer', sdp: 'v=0\r\n...' }));
    const sigBack = new Uint8Array(2 + ansPayload.length);
    sigBack[0] = 0xFE;
    sigBack[1] = 0; // target = host (0)
    sigBack.set(ansPayload, 2);
    wsGuests[0].send(sigBack);

    const sigAtHost = await wsHost.recv();
    assert.equal(sigAtHost[0], 0xFE);
    assert.equal(sigAtHost[1], guests[0].id);
    assert.equal(JSON.parse(new TextDecoder().decode(sigAtHost.subarray(2))).type, 'answer');

    // 9. Host leaves -> room closes
    const left = await post(base, '/v1/leave', { code, key: host.json.key });
    assert.equal(left.status, 200);
    const afterLeave = await post(base, '/v1/poll', { code, key: guests[0].key });
    assert.equal(afterLeave.status, 404);

    wsHost.close();
    wsGuests.forEach((g) => g.close());
    console.log('[tagnet-test] PASS: hello, host, 4-player join, poll, WS binary relay, 0xFE WebRTC signaling, leave.');
  } finally {
    srv.close();
  }
}

run().catch((err) => {
  console.error('[tagnet-test] FAIL:', err);
  process.exit(1);
});
