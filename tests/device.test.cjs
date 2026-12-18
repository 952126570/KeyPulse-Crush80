const { test } = require("node:test");
const assert = require("node:assert/strict");
const { discover } = require("../via-app/src/device/discovery.ts");
const { createSession } = require("../via-app/src/device/session.ts");
const { profileFor } = require("../via-app/src/device/profiles.ts");
const tick = () => new Promise((r) => setImmediate(r));
function clock() {
  const jobs = new Set();
  return {
    jobs,
    later(fn, ms) {
      const job = { fn, ms };
      jobs.add(job);
      return () => jobs.delete(job);
    },
    async advance(expected) {
      assert.equal(jobs.size, 1);
      const [job] = jobs;
      assert.equal(job.ms, expected);
      jobs.delete(job);
      await job.fn();
    },
  };
}
test("USB and receiver have distinct firmware targets, unknown IDs have none", () => {
  const find = (productId, vendorId = 0x320f) =>
    profileFor({ productId, vendorId });
  assert.equal(find(0x5055).connection, "USB");
  assert.equal(find(0x5088).connection, "2.4G");
  assert.notEqual(find(0x5055).firmwareTarget, find(0x5088).firmwareTarget);
  assert.equal(find(0x5055, 123), undefined);
  assert.equal(find(0x1234), undefined);
  assert.equal(profileFor(null), undefined);
});
test("session excludes competing writes and stale releases, live edits keep controls enabled", () => {
  let active = true;
  const s = createSession(() => active);
  const states = [];
  const unsubscribe = s.subscribe(() => states.push([s.busy(), s.occupied()]));
  const finish = s.begin("light-edit");
  assert.equal(s.begin("macros"), undefined);
  finish();
  const release = s.begin("restore");
  finish();
  assert.equal(s.busy(), true);
  assert.equal(s.begin("rule"), undefined);
  active = false;
  release();
  release();
  assert.equal(s.begin("keymap"), undefined);
  unsubscribe();
  active = true;
  s.begin("firmware")();
  assert.deepEqual(states, [
    [false, true],
    [false, false],
    [true, true],
    [false, false],
  ]);
});
test("discovery retries failed initialization, backs off, then stops when connected", async () => {
  const c = clock(),
    calls = [],
    errors = [];
  let mode = "absent";
  const loop = discover(
    async (init) => {
      calls.push(init);
      if (calls.length === 1) throw Error("init");
      return mode;
    },
    (e) => errors.push(e.message),
    c.later,
  );
  await tick();
  for (const ms of [2500, 5000, 10000, 20000]) await c.advance(ms);
  mode = "receiver";
  await c.advance(20000);
  await c.advance(2500);
  mode = "connected";
  await c.advance(2500);
  assert.deepEqual(calls, [
    true,
    true,
    false,
    false,
    false,
    false,
    false,
    false,
  ]);
  assert.deepEqual(errors, ["init"]);
  assert.equal(c.jobs.size, 0);
  loop.refresh();
  loop.refresh();
  await c.advance(250);
  assert.equal(c.jobs.size, 0);
  loop.refresh();
  loop.dispose();
  loop.refresh();
  assert.equal(c.jobs.size, 0);
});
test("hotplug during a scan coalesces and disposal prevents late retry", async () => {
  const c = clock();
  let finish,
    scans = 0;
  const loop = discover(
    () =>
      new Promise((resolve) => {
        finish = resolve;
        scans++;
      }),
    assert.fail,
    c.later,
  );
  loop.refresh();
  loop.refresh();
  assert.equal(c.jobs.size, 0);
  finish("connected");
  await tick();
  const running = c.advance(250);
  assert.equal(scans, 2);
  loop.dispose();
  finish("absent");
  await running;
  assert.equal(c.jobs.size, 0);
});

test("sleeping receiver backs off to 20s while a foreground burst can only advance one scan", async () => {
  const c = clock();
  let ms = 0,
    mode = "receiver",
    calls = 0;
  const loop = discover(
    async () => {
      calls++;
      return mode;
    },
    assert.fail,
    c.later,
    () => ms,
  );
  await tick();
  for (const delay of [2500, 2500, 5000, 10000, 20000, 20000]) {
    ms += delay;
    await c.advance(delay);
  }
  loop.hint();
  const [first] = c.jobs;
  for (let i = 0; i < 200; i++) loop.hint();
  assert.equal([...c.jobs][0], first);
  ms += 250;
  await c.advance(250);
  loop.hint();
  assert.equal([...c.jobs][0].ms, 20000);
  ms += 2250;
  loop.hint();
  mode = "connected";
  await c.advance(250);
  loop.hint();
  assert.equal(c.jobs.size, 0);
  assert.equal(calls, 9);
  mode = "absent";
  loop.refresh();
  await c.advance(250);
  loop.hint();
  await c.advance(2500);
  loop.dispose();
});
test("local activity never postpones an imminent scan or queues behind a scan", async () => {
  const c = clock();
  let ms = 0,
    finish,
    calls = 0;
  const loop = discover(
    async () => (++calls === 1 ? "receiver" : new Promise((r) => (finish = r))),
    assert.fail,
    c.later,
    () => ms,
  );
  await tick();
  const [job] = c.jobs;
  ms = 2350;
  loop.hint();
  assert.equal([...c.jobs][0], job);
  const running = c.advance(2500);
  loop.hint();
  finish("connected");
  await running;
  assert.equal(c.jobs.size, 0);
  loop.dispose();
});
test("lock and suspend stop discovery; resume coalesces even when an earlier scan is still running", async () => {
  const c = clock();
  let finish;
  const loop = discover(
    () => new Promise((r) => (finish = r)),
    assert.fail,
    c.later,
  );
  loop.pause();
  loop.refresh();
  finish("receiver");
  await tick();
  loop.hint();
  assert.equal(c.jobs.size, 0);
  loop.resume();
  const running = c.advance(250);
  loop.pause();
  loop.resume();
  loop.resume();
  assert.equal(c.jobs.size, 0);
  finish("connected");
  await running;
  const next = c.advance(250);
  finish("receiver");
  await next;
  assert.equal(c.jobs.size, 1);
  loop.pause();
  assert.equal(c.jobs.size, 0);
  loop.dispose();
  loop.resume();
  assert.equal(c.jobs.size, 0);
});
test("one idle hour with a sleeping receiver schedules fewer than 190 scans even with instantaneous responses", async () => {
  const c = clock();
  let now = 0,
    scans = 0;
  const loop = discover(
    async () => {
      scans++;
      return "receiver";
    },
    assert.fail,
    c.later,
    () => now,
  );
  await tick();
  while (c.jobs.size) {
    const [{ ms }] = c.jobs;
    now += ms;
    if (now >= 3600000) break;
    await c.advance(ms);
  }
  assert.equal(scans, 183);
  loop.dispose();
});
