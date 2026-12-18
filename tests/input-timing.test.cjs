const test = require("node:test");
const assert = require("node:assert/strict");
const {
  calibrate,
  startTiming,
} = require("../via-app/src/components/panes/input-timing.ts");
const {
  keyStats,
  latencySummary,
} = require("../via-app/src/components/panes/key-stats.ts");
test("calibration intersects asymmetric bounds and ignores slow IPC", async () => {
  let t = 1200,
    i = 0;
  const sync = await calibrate(
    {
      clock: async () => {
        const before = t;
        t += i === 0 ? 40 : 1;
        return before - 900 + (i++ % 2 ? 0.85 : 0.15);
      },
    },
    () => t,
  );
  assert.ok(Math.abs(sync.offset - 900) < 1e-6);
  assert.ok(sync.radius < 0.17);
  assert.equal(
    await calibrate({ clock: async () => (t++ % 2 ? 20 : 100) }, () => 200),
    undefined,
  );
  assert.equal(
    await calibrate({ clock: async () => null }, () => 200),
    undefined,
  );
  assert.equal(
    await calibrate(
      {
        clock: async () => {
          t += 3;
          return t - 1;
        },
      },
      () => t,
    ),
    undefined,
  );
});
test("single-session timing is bounded and does not include reply delay", async () => {
  let resolve;
  const ready = new Promise((r) => (resolve = r));
  const requested = [];
  let time;
  const reader = startTiming(
    {
      clock: async () => performance.now() - 50,
      take: async (scan) => {
        requested.push(scan);
        await new Promise((r) => setTimeout(r, 8));
        return time;
      },
    },
    resolve,
  );
  try {
    const sync = await ready;
    const at = performance.now();
    time = at - sync.offset - 2;
    const res = await reader.read("KeyA", at);
    assert.ok(Math.abs(res.ms - 2) < 0.001);
    time = at - sync.offset;
    assert.ok((await reader.read("ControlRight", at)).ms <= sync.radius);
    time -= 251;
    assert.equal(await reader.read("ShiftLeft", at), undefined);
    assert.equal(await reader.read("Fn", at), undefined);
    time = at - sync.offset - 3;
    const late = reader.read("KeyS", at);
    reader.stop();
    assert.equal(await late, undefined);
    assert.deepEqual(requested, [30, 285, 42, 31]);
  } finally {
    reader.stop();
  }
});
test("late or duplicate timestamps cannot replace the latest key reading", () => {
  const s = keyStats();
  const first = s.press(0, 100, undefined, true);
  s.release(0);
  const second = s.press(0, 120, undefined, true);
  s.release(0);
  const value = { ms: 1.01, radius: 0.08 };
  assert.equal(s.calibrated(0, first.total, value), false);
  assert.equal(s.calibrated(0, second.total, value), true);
  assert.equal(s.calibrated(0, second.total, value), false);
  assert.equal(s.inputDelay(0), 1.01);
  assert.equal(s.bound(0), 0.08);
  const third = s.press(0, 140, undefined, true);
  assert.equal(s.inputDelay(0), undefined);
  assert.equal(s.calibrated(0, third.total, { ms: 0.02, radius: 0.04 }), true);
  s.blur();
  assert.equal(s.calibrated(0, third.total, value), false);
  assert.equal(s.host.summary().valid, 2);
  assert.equal(s.host.summary().all.limited, 1);
  assert.equal(s.inputDelay(0), undefined);
  assert.equal(latencySummary([1, 1, 3, 3]).jitter, 1);
});
test("earliest receipt tightens clock bounds even when the RPC reply is delayed", async () => {
  let t = 0;
  const sync = await calibrate(
    {
      clock: async () => {
        const start = t;
        t += 8;
        return { native: start + 100.2, at: start + 0.4 };
      },
    },
    () => t,
  );
  assert.ok(Math.abs(sync.offset + 100) < 1e-6);
  assert.ok(Math.abs(sync.radius - 0.21) < 1e-6);
});
const {
  timingWindow,
  readingText,
  displayRange,
  timingDetail,
} = require("../via-app/src/components/panes/timing-window.ts");
test("matched fast samples contribute bounds instead of disappearing or becoming zero", () => {
  const s = timingWindow();
  const values = [0.12, 0.18, 0.23, 0.28, 0.32, 0.39, 0.46, 0.62, 0.75, 0.95];
  values.forEach((ms, i) => {
    s.begin(i);
    assert.ok(s.accept(i, { ms, radius: 0.35 }));
  });
  const a = s.summary();
  assert.equal(a.valid, 10);
  assert.equal(a.all.limited, 5);
  assert.equal(a.all.mean.estimate, undefined);
  assert.ok(Math.abs(a.all.mean.lo - 0.142) < 1e-9);
  assert.ok(Math.abs(a.all.mean.hi - 0.78) < 1e-9);
  assert.ok(displayRange(a.all.mean).includes("–"));
  assert.match(readingText({ ms: -0.02, radius: 0.0504 }), /^≤0\.031$/);
  assert.match(timingDetail(a), /仅上界 5/);
  for (let i = 0; i < 100; i++) {
    const w = timingWindow();
    const input = Array.from(
      { length: 128 },
      (_, j) => 0.01 + ((i * 89 + j * 61) % 100) / 100,
    );
    input.forEach((x, j) => {
      w.begin(j);
      assert.ok(w.accept(j, { ms: x + ((i - 50) / 50) * 0.35, radius: 0.35 }));
    });
    const limits = w.summary().all,
      expected = latencySummary(input);
    for (const k of ["mean", "p50", "p95", "p99"]) {
      assert.ok(
        limits[k].lo <= expected[k] + 1e-9 &&
          limits[k].hi >= expected[k] - 1e-9,
      );
    }
  }
});
test("first, steady state, peaks, confidence, rolling coverage and arrival order", () => {
  const w = timingWindow();
  for (let i = 0; i < 40; i++) w.begin(i);
  for (let i = 39; i >= 0; i--) w.accept(i, { ms: i ? 1 : 21, radius: 0.1 });
  const s = w.summary();
  assert.equal(s.all.mean.estimate, 1.5);
  assert.equal(s.continuous.mean.estimate, 1);
  assert.equal(s.first.ms, 21);
  assert.equal(s.peaks.count, 1);
  assert.equal(s.peaks.first, true);
  assert.equal(s.quality, "可参考");
  assert.equal(s.all.max.estimate, 21);
  for (let i = 40; i < 50; i++) w.begin(i);
  assert.equal(w.summary().rate, 0.8);
  assert.equal(w.summary().quality, "建议复测");
  for (let i = 50; i < 180; i++) {
    w.begin(i);
    w.accept(i, { ms: 1, radius: 0.1 });
  }
  assert.equal(w.summary().attempts, 128);
  assert.equal(w.summary().first.ms, 21);
  assert.equal(w.summary().peaks.count, 0);
  assert.equal(w.summary().continuous.mean.estimate, 1);
  assert.equal(w.accept(1, { ms: 0.1, radius: 0.5 }), false);
  const c = timingWindow();
  c.begin(1);
  c.begin(2);
  c.accept(2, { ms: 1, radius: 0.1 });
  assert.equal(c.summary().first, undefined);
  assert.equal(c.summary().quality, "样本不足");
  assert.match(timingDetail(c.summary()), /首键 —/);
  assert.equal(c.accept(1, { ms: -0.8, radius: 0.2 }), false);
  assert.equal(c.accept(1, { ms: 1000, radius: 0.01 }), false);
});
const tick = () => new Promise((r) => setImmediate(r));
test("stalled clock recovers once and stalled press expires without a value", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stalled = new Promise(() => {});
  const updates = [];
  let calls = 0;
  const r = startTiming(
    {
      clock: () => (++calls === 1 ? stalled : Promise.resolve(50)),
      take: () => stalled,
    },
    (_, status) => updates.push(status.phase),
    () => 100,
  );
  t.mock.timers.tick(100);
  await tick();
  t.mock.timers.tick(150);
  await tick();
  assert.deepEqual(updates, ["retrying", "ready"]);
  const pending = r.read("KeyA", 101);
  t.mock.timers.tick(250);
  assert.equal(await pending, undefined);
  r.stop();
});
test("one retry for poor calibration, stable offset, drift quarantine and recovery", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let now = 300,
    offset = 10,
    width = 1.2,
    calls = 0,
    blocked = false;
  const updates = [];
  const reader = startTiming(
    {
      async clock() {
        calls++;
        now += width;
        return blocked ? null : now - width / 2 - offset;
      },
      async take() {
        return now - offset - 1;
      },
    },
    (s, status) => updates.push({ s, ...status }),
    () => now,
  );
  await tick();
  assert.equal(updates.at(-1).phase, "retrying");
  assert.equal(calls, 9);
  width = 0.3;
  t.mock.timers.tick(150);
  await tick();
  assert.equal(updates.at(-1).phase, "ready");
  assert.equal(updates.at(-1).retries, 1);
  assert.ok(updates.at(-1).s.radius < 0.17);
  offset += 4;
  t.mock.timers.tick(15000);
  await tick();
  assert.equal(updates.at(-1).phase, "drift");
  assert.equal(updates.at(-1).s, undefined);
  assert.equal(await reader.read("KeyA", now), undefined);
  t.mock.timers.tick(150);
  await tick();
  assert.equal(updates.at(-1).phase, "ready");
  assert.equal(updates.at(-1).drifts, 1);
  assert.ok(Math.abs((await reader.read("KeyA", now)).ms - 1) < 1e-6);
  blocked = true;
  t.mock.timers.tick(15000);
  await tick();
  t.mock.timers.tick(150);
  await tick();
  assert.equal(updates.at(-1).phase, "unavailable");
  const last = calls;
  t.mock.timers.tick(5000);
  await tick();
  assert.equal(calls, last);
  reader.stop();
  t.mock.timers.tick(20000);
  await tick();
  assert.equal(calls, last);
});
test("stop cancels pending retry and never revives the old measurement", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const r = startTiming(
    {
      clock: async () => {
        calls++;
        return null;
      },
    },
    () => {},
  );
  await tick();
  r.stop();
  t.mock.timers.tick(30000);
  await tick();
  assert.equal(calls, 9);
});

test("first press during calibration needs no subsequent keys", async () => {
  let unlock;
  const gate = new Promise((r) => (unlock = r));
  let calls = 0;
  const reader = startTiming(
    {
      clock: async () => {
        await gate;
        return 50;
      },
      take: async () => {
        calls++;
        return 48;
      },
    },
    () => {},
    () => 100,
  );
  try {
    const reading = reader.read("KeyA", 100);
    assert.equal(calls, 1);
    unlock();
    assert.equal((await reading).ms, 2);
  } finally {
    reader.stop();
  }
});
test("application fallback is immediate and never enters host aggregates", () => {
  const s = keyStats();
  const first = s.press(1, 100, 101.25, true);
  assert.equal(s.applicationDelay(1), 1.25);
  assert.equal(s.inputDelay(1), undefined);
  assert.equal(s.host.summary().valid, 0);
  assert.equal(s.delaySummary(), undefined);
  assert.equal(s.calibrated(1, first.total, { ms: 26.006, radius: 0.1 }), true);
  assert.equal(s.applicationDelay(1), undefined);
  assert.equal(s.host.summary().all.mean.estimate, 26.006);
  s.release(1);
  s.press(1, 130, 129, true);
  assert.equal(s.applicationDelay(1), undefined);
});
test("only resolved rates persist per connection, sessions isolate devices and reset", () => {
  const path =
    require.resolve("../via-app/src/components/panes/rate-history.ts");
  const saved = new Map();
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => saved.get(k),
      setItem: (k, v) => saved.set(k, v),
      removeItem: (k) => saved.delete(k),
    },
  });
  try {
    let h = require(path);
    const id = h.rateSeries(0x5088, "one");
    assert.equal(h.rateSeries(0x5088, "one"), id);
    assert.notEqual(h.rateSeries(0x5088, "two"), id);
    h.rememberRate(0x5088, 1000);
    h.rememberRate(0x5055, 500);
    h.rememberRate(0x5088, 123);
    assert.deepEqual([...saved.values()], ["1000", "500"]);
    delete require.cache[path];
    h = require(path);
    assert.equal(h.lastRate(0x5088), 1000);
    const previous = h.rateSeries(0x5088, "one");
    h.resetRate(0x5088);
    assert.notEqual(h.rateSeries(0x5088, "one"), previous);
    assert.equal(h.lastRate(0x5088), null);
    assert.equal(h.lastRate(0x5055), 500);
    assert.deepEqual([...saved.values()], ["500"]);
  } finally {
    if (storage) Object.defineProperty(globalThis, "localStorage", storage);
    else delete globalThis.localStorage;
    delete require.cache[path];
  }
});
