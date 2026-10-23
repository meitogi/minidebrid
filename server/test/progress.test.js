import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createProgress, formatDuration, formatRate, formatSize } from '../src/progress.js';

test('formatSize / formatRate / formatDuration', () => {
  assert.equal(formatSize(0), '0 B');
  assert.equal(formatSize(512), '512 B');
  assert.equal(formatSize(868 * 1024 * 1024), '868.0 MB');
  assert.equal(formatSize(1.5 * 1024 ** 3), '1.5 GB');
  assert.equal(formatRate(3.1 * 1024 * 1024), '3.1 MB/s');
  assert.equal(formatDuration(38_000), '38 s');
  assert.equal(formatDuration(252_400), '4 min 12 s');
});

test('one line per interval while transfers run, silence before, between and after', () => {
  mock.timers.enable({ apis: ['setInterval'] });
  try {
    let t = 1_000_000;
    const lines = [];
    const progress = createProgress({ log: (l) => lines.push(l), intervalMs: 10_000, now: () => t });

    mock.timers.tick(30_000);
    assert.deepEqual(lines, [], 'nothing runs, nothing logged');

    const a = progress.track('phone Film.mkv', 100 * 1024 * 1024);
    const b = progress.track('stream Episode.mkv', 0);
    a.add(42 * 1024 * 1024);
    b.add(7 * 1024 * 1024);
    t += 10_000;
    mock.timers.tick(10_000);
    assert.deepEqual(lines, ['dl: 2 running — phone Film.mkv 42 % 4.2 MB/s · stream Episode.mkv 7.0 MB 716.8 KB/s']);

    // The rate is per interval : nothing moved → 0 B/s, the percentage stays.
    t += 10_000;
    mock.timers.tick(10_000);
    assert.equal(lines.at(-1), 'dl: 2 running — phone Film.mkv 42 % 0 B/s · stream Episode.mkv 7.0 MB 0 B/s');

    assert.deepEqual(b.end(), { received: 7 * 1024 * 1024, ms: 20_000 });
    assert.deepEqual(b.end(), { received: 7 * 1024 * 1024, ms: 20_000 }, 'end is idempotent');
    assert.equal(progress.running(), 1);
    a.add(58 * 1024 * 1024);
    t += 10_000;
    mock.timers.tick(10_000);
    assert.equal(lines.at(-1), 'dl: 1 running — phone Film.mkv 100 % 5.8 MB/s');
    assert.equal(lines.length, 3);

    a.end();
    assert.equal(progress.running(), 0);
    mock.timers.tick(60_000);
    assert.equal(lines.length, 3, 'timer stopped with the last transfer');

    // A new transfer restarts the timer from its own start.
    const c = progress.track('stream x', 10);
    c.add(10);
    t += 10_000;
    mock.timers.tick(10_000);
    assert.equal(lines.at(-1), 'dl: 1 running — stream x 100 % 1 B/s');
    c.end();
  } finally {
    mock.timers.reset();
  }
});
