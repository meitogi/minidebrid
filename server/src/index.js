// debrid-remote server : stream link HTTP server + WebRTC peer, sole holder of the Alldebrid key.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAccess } from './access.js';
import { ad, openDownload, unlock } from './alldebrid.js';
import { missingEnv, streamSecret } from './config.js';
import { createHttpServer } from './http.js';
import { createUnlockCache } from './unlock-cache.js';
import { parsePortRange, startPeer } from './peer.js';
import { createProgress } from './progress.js';
import { serveChannel } from './rpc.js';
import { streamUrlBuilder } from './stream-token.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// launchd's log file carries no timestamps : every line gets the local time first.
const stamp = () => new Date().toLocaleString('sv-SE'); // 2026-10-23 14:05:12
for (const level of ['log', 'error']) {
  const write = console[level].bind(console);
  console[level] = (...args) => write(stamp(), ...args);
}

// Which code runs : the package version, and the commit when started from a checkout (not in the image).
let commit = '';
try { commit = ` (${execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()})`; } catch { /* no git here */ }
console.log(`server: debrid-remote v${JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version}${commit} starting`);

try { process.loadEnvFile(join(ROOT, '.env')); } catch { /* env comes from the container */ }

const env = process.env;
for (const name of missingEnv(env)) {
  console.error(`${name} missing — fill it in .env (see .env.example)`);
  process.exitCode = 1;
}
if (process.exitCode) process.exit();

const secret = streamSecret(env);
const httpPort = Number(env.HTTP_PORT) || 8098;
const streamUrl = streamUrlBuilder(env.PUBLIC_URL, secret);
const unlocked = createUnlockCache(unlock);
const progress = createProgress();
const access = createAccess({ file: env.TOKENS_FILE || join(ROOT, 'data', 'tokens.json'), appToken: env.APP_TOKEN });
const names = [];
for (const name in access.tokens()) names.push(name);
console.log(names.length ? `tokens: ${names.join(', ')}` : 'tokens: none yet — wtf debrid token add <name>');

createHttpServer({ secret, unlocked, progress }).listen(httpPort, () => console.log(`http: listening on :${httpPort}`));

startPeer({
  relayUrl: env.RELAY_URL,
  stun: env.STUN ?? 'stun:stun.l.google.com:19302',
  icePortRange: parsePortRange(env.ICE_PORTS),
  name: env.SERVER_NAME || 'debrid-remote', // another name : a test core, reached by the webapp's #c=<name>
  onChannel: (channel) => serveChannel(channel, access, { ad, streamUrl, refreshUnlock: unlocked.refresh, openDownload, progress }),
});
