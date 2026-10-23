// DataChannel RPC : string = JSON control, binary = file bytes.
// First message must be {t:'auth', token} ; request {id, m, p} → reply {id, r} or {id, e}.
// A message over FRAME_MAX bytes goes out as {frag} frames, the last one {frag, last:true} :
// the receiver joins the frag strings and parses the result. werift refuses to send anything
// above the remote's max-message-size (64 KB for werift, 256 KB for Chrome).

import { sendStream } from './chunker.js';
import { formatDuration, formatRate, formatSize } from './progress.js';

const AD_PATH = /^\/v4(\.1)?\//;
export const FRAME_MAX = 60 * 1024;
const FRAG_CHARS = 8192; // ≤ 6 bytes per char once JSON-escaped : a frame stays under 64 KB

/**
 * deps : authenticate(token) → token name or null (access.js), ad(path, fields), streamUrl(link, name) → {url, expires},
 * refreshUnlock(link) → a new Alldebrid unlock replacing the cached one (unlock-cache.js),
 * openDownload(link, signal) → {size, body: ReadableStream}, progress (progress.js) follows the
 * running download under « <token name> <file name> », log(line) gets its start and end.
 * The caller wires channel.onMessage to `onMessage` and channel close to `dispose`.
 */
export function createRpc(channel, { authenticate, ad, streamUrl, refreshUnlock, openDownload, progress, log = console.log, authTimeoutMs = 5000 }) {
  let authed = false;
  let who = null; // token name once authed
  let download = null; // AbortController of the running download
  const timer = setTimeout(() => { if (!authed) channel.close(); }, authTimeoutMs);

  function send(obj) {
    if (channel.readyState !== 'open') return;
    const text = JSON.stringify(obj);
    if (Buffer.byteLength(text) <= FRAME_MAX) return channel.send(text);
    const length = text.length;
    for (let off = 0; off < length; off += FRAG_CHARS) {
      const end = off + FRAG_CHARS;
      channel.send(JSON.stringify(end >= length ? { frag: text.slice(off), last: true } : { frag: text.slice(off, end) }));
    }
  }

  const methods = {
    ad({ path, fields }) {
      if (typeof path !== 'string' || !AD_PATH.test(path)) throw new Error('path must start with /v4/ or /v4.1/');
      return ad(path, fields ?? {});
    },
    /** `fresh` : « Regénérer le lien » — unlock again now, so an Alldebrid error shows on the click, not in VLC. */
    async streamUrl({ link, name, fresh }) {
      if (fresh) await refreshUnlock(link);
      return streamUrl(link, name);
    },
  };

  async function runDownload(id, { link, name }) {
    if (download) return send({ id, e: 'a download is already running' });
    const abort = new AbortController();
    download = abort;
    const signal = abort.signal;
    const label = `${who} ${name ?? link}`; // a webapp from before `name` sends the link only
    let tracked = null;
    try {
      const { size, body } = await openDownload(link, signal);
      send({ id, r: { size } });
      log(`dl: ${label} starts (${size ? formatSize(size) : 'unknown size'})`);
      tracked = progress.track(label, size);
      const counted = body.pipeThrough(new TransformStream({
        transform(chunk, ctrl) { tracked.add(chunk.byteLength); ctrl.enqueue(chunk); },
      }));
      const complete = await sendStream(channel, counted, signal);
      const { received, ms } = tracked.end();
      send(complete ? { t: 'end' } : { t: 'cancelled' });
      log(complete ? `dl: ${label} done in ${formatDuration(ms)}, ${formatRate((received * 1000) / Math.max(ms, 1))}` : `dl: ${label} cancelled at ${formatSize(received)}`);
    } catch (e) {
      const received = tracked?.end().received;
      if (signal.aborted) {
        send(tracked ? { t: 'cancelled' } : { id, e: 'cancelled' });
        if (tracked) log(`dl: ${label} cancelled at ${formatSize(received)}`);
      } else {
        send(tracked ? { t: 'error', e: e.message } : { id, e: e.message });
        log(`dl: ${label} failed${tracked ? ` at ${formatSize(received)}` : ''}: ${e.message}`);
      }
    } finally {
      download = null;
    }
  }

  async function call(id, m, p) {
    try {
      const fn = methods[m];
      if (!fn) throw new Error(`unknown method ${m}`);
      send({ id, r: await fn(p ?? {}) });
    } catch (e) {
      send({ id, e: e.message });
    }
  }

  function onMessage(data) {
    if (typeof data !== 'string') return;
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (!authed) {
      if (msg?.t !== 'auth') return;
      clearTimeout(timer);
      who = authenticate(msg.token);
      if (!who) return channel.close();
      authed = true;
      return send({ t: 'auth', ok: true });
    }
    if (msg?.t === 'cancel') return download?.abort();
    const id = msg?.id;
    if (id === undefined) return;
    if (msg.m === 'download') runDownload(id, msg.p ?? {});
    else call(id, msg.m, msg.p);
  }

  function dispose() {
    clearTimeout(timer);
    download?.abort();
  }

  return { onMessage, dispose };
}

/** Wires a werift DataChannel : RPC, auth against `access` (access.js), release and dispose on close. */
export function serveChannel(channel, access, deps) {
  const rpc = createRpc(channel, { ...deps, authenticate: (token) => access.admit(token, channel) });
  channel.onMessage.subscribe(rpc.onMessage);
  channel.stateChanged.subscribe((s) => {
    if (s !== 'closed') return;
    access.release(channel);
    rpc.dispose();
  });
}
