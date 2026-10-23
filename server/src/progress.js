// Live log of the running transfers (P2P downloads and stream links) : one line every INTERVAL_MS
// while anything runs, nothing at rest. Three transfers or ten, still one line per interval.

export const INTERVAL_MS = 10_000;

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

/** 868_000_000 → '868.0 MB' ; 0 → '0 B'. */
export function formatSize(bytes) {
  let n = bytes;
  let u = 0;
  while (n >= 1024 && u < UNITS.length - 1) { n /= 1024; u++; }
  return `${u ? n.toFixed(1) : n} ${UNITS[u]}`;
}

export const formatRate = (bytesPerSecond) => `${formatSize(bytesPerSecond)}/s`;

/** 252_000 → '4 min 12 s' ; 38_000 → '38 s'. */
export function formatDuration(ms) {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}

/** `log(line)` receives the periodic line ; `now` is injectable for the tests. */
export function createProgress({ log = console.log, intervalMs = INTERVAL_MS, now = Date.now } = {}) {
  const running = {}; // seq → {label, size, received, lastReceived, startedAt}
  let seq = 0;
  let count = 0;
  let timer = null;
  let lastTick = 0;

  function tick() {
    const t = now();
    const seconds = (t - lastTick) / 1000;
    lastTick = t;
    const parts = [];
    for (const key in running) {
      const r = running[key];
      const size = r.size;
      const received = r.received;
      const done = size ? `${Math.min(100, Math.floor((received / size) * 100))} %` : formatSize(received);
      parts.push(`${r.label} ${done} ${formatRate((received - r.lastReceived) / seconds)}`);
      r.lastReceived = received;
    }
    log(`dl: ${count} running — ${parts.join(' · ')}`);
  }

  return {
    /** Starts following a transfer of `size` bytes (0 = unknown) ; add(bytes) as they go, end() once. */
    track(label, size = 0) {
      const key = ++seq;
      const entry = { label, size, received: 0, lastReceived: 0, startedAt: now() };
      running[key] = entry;
      if (++count === 1) {
        lastTick = entry.startedAt;
        timer = setInterval(tick, intervalMs);
      }
      return {
        add(bytes) { entry.received += bytes; },
        /** Stops following it ; {received, ms}. A second call changes nothing. */
        end() {
          if (running[key]) {
            delete running[key];
            if (--count === 0) {
              clearInterval(timer);
              timer = null;
            }
          }
          return { received: entry.received, ms: now() - entry.startedAt };
        },
      };
    },
    running: () => count,
  };
}
