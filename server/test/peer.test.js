import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostAddresses, iceWarning, parsePortRange, startPeer } from '../src/peer.js';

test('parsePortRange', () => {
  assert.deepEqual(parsePortRange('50000-50019'), [50000, 50019]);
  assert.equal(parsePortRange(''), undefined);
  assert.equal(parsePortRange(undefined), undefined);
  assert.equal(parsePortRange('50000'), undefined);
});

test('hostAddresses keeps external IPv4 only', () => {
  const interfaces = {
    lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    en0: [{ address: '192.168.1.20', family: 'IPv4', internal: false }, { address: 'fe80::1', family: 'IPv6', internal: false }],
  };
  assert.deepEqual(hostAddresses(interfaces), ['192.168.1.20']);
  assert.deepEqual(hostAddresses({}), []);
});

test('iceWarning names the Docker Desktop VM, stays silent on a LAN address', () => {
  assert.match(iceWarning(['192.168.65.3', '172.17.0.1']), /Docker Desktop VM.*wtf debrid agent install/);
  assert.equal(iceWarning(['192.168.1.20']), null);
  assert.equal(iceWarning([]), null);
});

// A relay client that gives up is a server nobody can reach until someone notices. The reconnection
// must not depend on which events a failed handshake fires : Node's WebSocket (undici) has shipped
// versions where a non-101 response fires `error` and no `close` — measured at home on 2026-10-25,
// the loop died on the first retry. The doubles below are poorer than the real socket on purpose.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const quiet = (t, fn) => { const log = console.log; console.log = () => {}; t.after(() => { console.log = log; }); return fn(); };

function socketDouble(events) {   // every construction fails on the next tick with these events, in order
  const made = [];
  class Double extends EventTarget {
    static OPEN = 1;
    constructor(url) {
      super();
      made.push(url);
      setTimeout(() => { for (const type of events) this.dispatchEvent(type === 'close' ? new CloseEvent('close', { code: 1006 }) : new Event(type)); }, 0);
    }
    readyState = 3;
    send() {}
  }
  return { Double, made };
}

test('a failed handshake that fires error without close still schedules the retry', async (t) => {
  const { Double, made } = socketDouble(['error']);
  quiet(t, () => startPeer({ relayUrl: 'wss://relay.invalid', WebSocket: Double, onChannel() {} }));
  await sleep(700);                  // first retry is due at 500 ms
  assert.ok(made.length >= 2, `expected a second attempt within 700 ms, got ${made.length}`);
});

test('error followed by close schedules one retry, not two', async (t) => {
  const { Double, made } = socketDouble(['error', 'close']);
  quiet(t, () => startPeer({ relayUrl: 'wss://relay.invalid', WebSocket: Double, onChannel() {} }));
  await sleep(700);                  // 0 ms, then 500 ms ; the next one (1500 ms) is out of the window
  assert.equal(made.length, 2);
});

test('hello announces SERVER_NAME (a test core), debrid-remote by default', async (t) => {
  const sent = [];
  class Open extends EventTarget {
    static OPEN = 1;
    readyState = 1;
    constructor() { super(); setTimeout(() => this.dispatchEvent(new Event('open')), 0); }
    send(text) { sent.push(JSON.parse(text)); }
  }
  quiet(t, () => {
    startPeer({ relayUrl: 'wss://relay.invalid', WebSocket: Open, onChannel() {} });
    startPeer({ relayUrl: 'wss://relay.invalid', WebSocket: Open, onChannel() {}, name: 'debrid-remote-test' });
  });
  await sleep(20);
  assert.deepEqual(sent.map((m) => [m.type, m.kind, m.name]), [['hello', 'server', 'debrid-remote'], ['hello', 'server', 'debrid-remote-test']]);
});
