const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  keyStats,
  formatInputDelay,
} = require("../via-app/src/components/panes/key-stats.ts");
const { readBackupLayers } = require("../via-app/src/device/keymap.ts");
const { matrixChanges } = require("../via-app/src/device/matrix.ts");

test("short intervals accumulate per key and threshold without a keystroke log", () => {
  const stats = keyStats();
  for (const [key, time] of [
    [0, 0],
    [1, 0],
    [0, 19.5],
    [1, 20],
    [0, 49.5],
    [1, 70],
    [1, 75],
  ]) {
    stats.press(key, time);
    stats.release(key);
  }
  assert.deepEqual(stats.suspects(20), [
    { index: 1, min: 5, hits: 1 },
    { index: 0, min: 19.5, hits: 1 },
  ]);
  assert.deepEqual(
    stats.suspects(30).map((k) => k.hits),
    [2, 1],
  );
  assert.deepEqual(
    stats.suspects(50).map((k) => k.hits),
    [2, 2],
  );
  stats.blur();
  assert.equal(stats.press(1, 76).gap, undefined);
  assert.equal(stats.press(1, 77), undefined);
  assert.equal(stats.press(2, 78).simultaneous, 2);
  stats.blur();
  assert.equal(stats.press(3, 79).simultaneous, 2);
  assert.equal(stats.count(1), 5);
});

test("matrix rows decode actual levels, partial bytes and simultaneous changes", () => {
  assert.deepEqual(matrixChanges([], [0x81, 1, 0, 4], 2, 10), [
    { index: 8, down: true },
    { index: 0, down: true },
    { index: 12, down: true },
  ]);
  assert.deepEqual(matrixChanges([1, 1], [0, 2], 1, 16), [
    { index: 8, down: false },
    { index: 0, down: false },
    { index: 1, down: true },
  ]);
  assert.deepEqual(matrixChanges([0, 1], [0, 1], 1, 16), []);
  assert.throws(() => matrixChanges([], [0], 1, 16), /不完整/);
});

test("backup reads every layer in order, including changed keys", async () => {
  const order = [];
  const data = await readBackupLayers(
    4,
    2,
    async () => 4,
    async (i) => {
      order.push(i);
      return [i, 65535];
    },
    () => true,
  );
  assert.deepEqual(order, [0, 1, 2, 3]);
  assert.deepEqual(data[3], { keymap: [3, 65535], isLoaded: true });
});

test("backup rejects stale sessions, changed layer counts, truncated and malformed layers", async () => {
  let active = true;
  const seen = [];
  await assert.rejects(
    readBackupLayers(
      4,
      1,
      async () => 4,
      async (i) => {
        seen.push(i);
        if (i === 1) active = false;
        return [i];
      },
      () => active,
    ),
    /设备已切换/,
  );
  assert.deepEqual(seen, [0, 1]);
  await assert.rejects(
    readBackupLayers(
      4,
      1,
      async () => 3,
      async () => assert.fail(),
      () => true,
    ),
    /层数/,
  );
  for (const invalid of [[], [1, 2], [-1], [65536], [0.5], new Array(1)]) {
    await assert.rejects(
      readBackupLayers(
        1,
        1,
        async () => 1,
        async () => invalid,
        () => true,
      ),
      /不完整/,
    );
  }
});

const {
  linkStats,
  matchedCommand,
} = require("../via-app/src/utils/command-logger.ts");
test("VIA timings keep only 128 matched samples per connection and never mix queue waits into processing", () => {
  assert.equal(linkStats("USB").median, null);
  matchedCommand("USB", 900, 5000);
  for (let n = 128; n >= 1; n--) matchedCommand("USB", n / 2, n);
  const stats = linkStats("USB");
  assert.equal(stats.matched, 129);
  assert.equal(stats.samples, 128);
  assert.equal(stats.median, 64.5);
  assert.equal(stats.p95, 122);
  assert.equal(stats.maxWait, 64);
  assert.equal(linkStats("2.4G").samples, 0);
  stats.matched = 0;
  assert.equal(linkStats("USB").matched, 129);
  matchedCommand("2.4G", 0, 8.5);
  assert.equal(linkStats("2.4G").median, 8.5);
});

test("input delay tracks the latest accepted down per key independently of repeat intervals", () => {
  const s = keyStats();
  assert.equal(s.inputDelay(0), undefined);
  s.press(0, 100, 103.25);
  s.press(1, 110, 111);
  assert.equal(s.press(0, 112, 159), undefined);
  s.release(0);
  assert.equal(s.inputDelay(0), 3.25);
  assert.equal(s.press(0, 120, 125).gap, 20);
  assert.equal(s.inputDelay(0), 5);
  s.blur();
  assert.equal(s.inputDelay(1), 1);
  assert.equal(s.press(0, 130, 130).gap, undefined);
  assert.equal(formatInputDelay(s.inputDelay(0)), "0.000");
  assert.equal(keyStats().inputDelay(0), undefined);
});
test("delay summary keeps the latest 128 valid downs and ignores repeats", () => {
  const stats = keyStats();
  assert.equal(stats.delaySummary(), undefined);
  for (let i = 0; i <= 128; i++) {
    stats.press(0, 1000 + i, 1000 + 2 * i);
    stats.press(0, 1000 + i, 99999);
    stats.release(0);
  }
  stats.press(1, 0, 120);
  stats.blur();
  assert.deepEqual(stats.delaySummary(), {
    samples: 128,
    min: 1,
    max: 128,
    mean: 64.5,
    p50: 64,
    p95: 122,
    p99: 127,
    jitter: Math.sqrt((128 ** 2 - 1) / 12),
  });
  assert.equal(keyStats().delaySummary(), undefined);
});
test("invalid or incompatible timestamps never produce false latency readings", () => {
  for (const [at, now] of [
    [0, 12],
    [99, 98],
    [NaN, 12],
    [1, Infinity],
    [Date.now(), 1000],
    [3, undefined],
  ]) {
    const s = keyStats();
    s.press(0, 1, 3);
    s.release(0);
    s.press(0, at, now);
    assert.equal(s.inputDelay(0), undefined);
  }
});
test("input delay rounds only the displayed milliseconds to three decimals", () => {
  assert.deepEqual(
    [0.005, 0.04, 0.5, 12.3456, 99.9999, 135, 1200].map(formatInputDelay),
    ["0.005", "0.040", "0.500", "12.346", "100.000", "135.000", "1200.000"],
  );
});
