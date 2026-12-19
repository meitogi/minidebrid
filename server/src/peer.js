// Relay WebSocket client + werift answerer. Derived from the proto's media-peer-ws-client.js :
// announces itself as kind=server under a random id, answers routed offers. The webapp finds it by
// name in the relay's peer list ; the token is checked on the DataChannel (rpc.js).

import { randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { RTCPeerConnection } from 'werift';

const GATHER_CAP_MS = 4000;
const CONNECT_CAP_MS = 30_000;
const BACKOFF_MIN_MS = 500;
const BACKOFF_MAX_MS = 30_000;

/** External IPv4 addresses werift will offer as host candidates, from `os.networkInterfaces()`. */
export function hostAddresses(interfaces) {
  const out = [];
  for (const name in interfaces) for (const a of interfaces[name]) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  return out;
}

/**
 * Why no browser will ever reach this server, or null. Docker Desktop (macOS, Windows) gives its
 * containers the VM's 192.168.65.x : the machine's LAN address is never among the candidates, the
 * offer gets answered and the browser times out. GUIDE § 5 : run the server natively there.
 */
export function iceWarning(addresses) {
  if (addresses.some((a) => a.startsWith('192.168.65.'))) {
    return 'ice: 192.168.65.x is the Docker Desktop VM — WebRTC will find no path to this machine. On macOS run the server natively : wtf debrid agent install (GUIDE § 5)';
  }
  return null;
}

/** '50000-50019' → [50000, 50019] ; anything else → undefined (werift picks ephemeral ports). */
export function parsePortRange(value) {
  const m = /^(\d+)-(\d+)$/.exec(value ?? '');
  return m ? [Number(m[1]), Number(m[2])] : undefined;
}

function waitGathering(pc) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    pc.iceGatheringStateChange.subscribe((s) => { if (s === 'complete') resolve(); });
    setTimeout(resolve, GATHER_CAP_MS);
  });
}

/**
 * Connects to the relay forever ; `onChannel(channel)` gets each opened DataChannel. Returns the peer id.
 * `WebSocket` is the one seam for tests : a double that fires fewer events than the real one.
 */
export function startPeer({ relayUrl, stun, icePortRange, onChannel, name = 'debrid-remote', WebSocket: Socket = globalThis.WebSocket }) {
  const peerId = 'srv-' + randomBytes(8).toString('hex');
  const iceServers = stun ? [{ urls: stun }] : [];
  let ws = null;
  let backoff = BACKOFF_MIN_MS;
  let retryTimer = null;
  const addresses = hostAddresses(networkInterfaces());
  console.log(`ice: host candidates ${addresses.join(', ') || 'none'}`);
  const warning = iceWarning(addresses);
  if (warning) console.log(warning);

  const send = (obj) => {
    if (ws?.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(obj));
    return true;
  };

  async function handleOffer(fromId, offerSdp) {
    const tag = fromId.slice(0, 10);
    const pc = new RTCPeerConnection({ iceServers, icePortRange });
    const giveUp = setTimeout(() => { if (pc.connectionState !== 'connected') pc.close(); }, CONNECT_CAP_MS);
    pc.connectionStateChange.subscribe((s) => {
      console.log(`peer ${tag}: ${s}`);
      if (s === 'failed') pc.close();
      if (s === 'connected' || s === 'closed') clearTimeout(giveUp);
    });
    pc.onDataChannel.subscribe((channel) => {
      const opened = () => onChannel(channel);
      if (channel.readyState === 'open') opened();
      channel.stateChanged.subscribe((s) => {
        if (s === 'open') opened();
        else if (s === 'closed') pc.close();
      });
    });
    await pc.setRemoteDescription(JSON.parse(offerSdp));
    await pc.setLocalDescription(await pc.createAnswer());
    await waitGathering(pc);
    const local = pc.localDescription;
    const sdp = JSON.stringify({ type: local.type, sdp: local.sdp });
    const ok = send({ type: 'signal', from: peerId, to: fromId, kind: 'answer', sdp, ts: Date.now() });
    console.log(`peer ${tag}: answer ${ok ? 'sent' : 'lost (relay closed)'}`);
  }

  // One scheduler for both `error` and `close` : a failed handshake fires either or both depending
  // on the Node version (undici), and a loop that only listens to `close` dies the day it gets
  // `error` alone — measured at home, 2026-10-25. The guard keeps error + close for the same socket
  // from scheduling twice.
  const retry = (reason) => {
    if (retryTimer) return;
    console.log(`relay: ${reason}, retry in ${backoff} ms`);
    retryTimer = setTimeout(() => { retryTimer = null; connect(); }, backoff);
    // The server's own listeners keep the process alive ; this timer alone must not (tests end).
    retryTimer.unref?.();
    backoff = Math.min(backoff * 2, BACKOFF_MAX_MS);
  };

  function connect() {
    ws = new Socket(relayUrl);
    ws.addEventListener('open', () => {
      backoff = BACKOFF_MIN_MS;
      send({ type: 'hello', id: peerId, name, kind: 'server', ts: Date.now() });
      console.log(`relay: connected, peerId=${peerId}, name=${name}`);
    });
    ws.addEventListener('message', (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (msg.type !== 'signal' || msg.to !== peerId || msg.kind !== 'offer') return;
      handleOffer(msg.from, msg.sdp).catch((e) => console.log(`peer: offer from ${msg.from} failed: ${e.message}`));
    });
    ws.addEventListener('error', () => retry(`error on ${relayUrl}`));
    ws.addEventListener('close', (event) => retry(`closed (code ${event.code})`));
  }

  connect();
  return peerId;
}
