const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
function host(scan) {
  const calls = [],
    listeners = new Map(),
    window = new EventTarget();
  let id = 1;
  window.top = window;
  window.__TAURI__ = {
    core: {
      async invoke(name, args) {
        calls.push([name, args]);
        if (name === "rate_capture") return true;
        if (name === "input_clock") {
          listeners.get("kp-clock")?.({
            payload: [args.token, args.sequence, 100],
          });
          return 100;
        }
        if (name === "take_press") return 99;
        if (name === "hid_list" && scan) return scan();
        if (name === "hid_list")
          return [
            {
              id,
              usagePage: 0xff60,
              usage: 0x61,
              productId: 0x5088,
              vendorId: 0x320f,
            },
          ];
      },
    },
    event: {
      async listen(k, cb) {
        listeners.set(k, cb);
        return () => listeners.delete(k);
      },
    },
  };
  vm.runInNewContext(fs.readFileSync("src-tauri/src/bridge.js", "utf8"), {
    window,
    location: { hostname: "tauri.localhost" },
    performance,
    EventTarget,
    Event,
    clearTimeout,
    setTimeout,
  });
  return {
    window,
    change: () => listeners.get("kp-devices")(),
    event: (name) => listeners.get(name)?.({}),
    rate: (payload) => listeners.get("kp-rate")?.({ payload }),
    port: window.pulseHid,
    desktop: window.pulseDesktop,
    calls,
    close(action) {
      listeners.get("kp-close")?.({ payload: action });
    },
    reconnect() {
      id++;
    },
    input(id, ticket) {
      listeners.get("kp-input")({
        payload: { id, ticket, report: 0, data: [1, 0, 11] },
      });
    },
  };
}
test("rate scopes reject late samples, stop once and never write HID", async () => {
  const { calls, desktop, rate } = host();
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const received = [];
  const cancel = desktop.watchRate(0x5055, (s) => received.push(s));
  cancel();
  await tick();
  assert.deepEqual(calls, []);
  const stop = desktop.watchRate(0x5088, (s) => received.push(s.hz));
  await tick();
  const token = calls[0][1].token;
  rate({ token: token - 1, hz: 125 });
  rate({ token, hz: 1000 });
  stop();
  stop();
  rate({ token, hz: 250 });
  const next = desktop.watchRate(0x5055, (s) => received.push(s.hz));
  await tick();
  rate({ token, hz: 125 });
  rate({ token: token + 1, hz: 500 });
  next();
  await tick();
  assert.deepEqual(received, [1000, 500]);
  assert.deepEqual(
    calls.map(([name, { pid, enabled }]) => [name, pid, enabled]),
    [
      ["rate_capture", 0x5088, true],
      ["rate_capture", 0x5088, false],
      ["rate_capture", 0x5055, true],
      ["rate_capture", 0x5055, false],
    ],
  );
});
test("native bridge coalesces scans and preserves device identity", async () => {
  const { port, calls } = host();
  const [a, b] = await Promise.all([port.getDevices(), port.getDevices()]);
  assert.equal(a[0], b[0]);
  assert.equal(calls.length, 1);
  assert.equal((await port.getDevices())[0], a[0]);
});
test("a stale native input cannot reach a replacement session", async () => {
  const { port, reconnect, input } = host();
  const [a] = await port.getDevices();
  const events = [];
  port.addEventListener("connect", (e) => events.push("+" + e.device.id));
  port.addEventListener("disconnect", (e) => events.push("-" + e.device.id));
  await a.open();
  reconnect();
  const [b] = await port.getDevices();
  assert.deepEqual(events, ["-1", "+2"]);
  assert.equal(a.opened, false);
  await assert.rejects(a.sendReport(0, [1]), /设备未打开/);
  await b.open();
  const received = [];
  for (const p of [a, b])
    p.addEventListener("inputreport", (e) =>
      received.push([e.device.id, e.data.getUint8(2)]),
    );
  input(a.id);
  input(b.id);
  assert.deepEqual(received, [[2, 11]]);
});
const tick = () => new Promise((resolve) => setImmediate(resolve));
test("foreground monitoring follows the first and last subscriber", async () => {
  const { desktop, calls } = host();
  const a = desktop.foreground(() => {}),
    b = desktop.foreground(() => {});
  await tick();
  b();
  b();
  a();
  await tick();
  assert.deepEqual(
    calls.map(([key, args]) => [key, args.enabled]),
    [
      ["monitor", true],
      ["monitor", false],
    ],
  );
});

test("monitor waits for event registration and never starts if cancelled while attaching", async () => {
  const h = host();
  let attach,
    disposed = 0;
  h.window.__TAURI__.event.listen = () =>
    new Promise((resolve) => {
      attach = () => resolve(() => disposed++);
    });
  const stop = h.desktop.foreground(assert.fail);
  await tick();
  assert.equal(h.calls.length, 0);
  stop();
  attach();
  await tick();
  assert.equal(disposed, 1);
  assert.equal(h.calls.length, 0);
  const cancel = h.desktop.foreground(assert.fail);
  cancel();
  await tick();
  assert.equal(h.calls.length, 0);
});
test("first sample is delivered, late events are ignored and rapid rule changes wait for native shutdown", async () => {
  const h = host(),
    log = [],
    received = [];
  let emit, finish;
  h.window.__TAURI__.event.listen = async (key, callback) => {
    assert.equal(key, "kp-foreground");
    log.push("listen");
    emit = (payload) => callback({ payload });
    return () => log.push("off");
  };
  h.window.__TAURI__.core.invoke = async (cmd, { enabled }) => {
    assert.equal(cmd, "monitor");
    log.push(enabled ? "start" : "stop");
    if (enabled) emit("first.exe");
    else
      await new Promise((resolve) => {
        finish = resolve;
      });
  };
  const stop = h.desktop.foreground((name) => received.push(name));
  await tick();
  const old = emit;
  assert.deepEqual(received, ["first.exe"]);
  stop();
  const next = h.desktop.foreground((name) => received.push("new " + name));
  await tick();
  old("late.exe");
  assert.deepEqual(log, ["listen", "start", "stop"]);
  finish();
  await tick();
  old("later.exe");
  assert.deepEqual(log, ["listen", "start", "stop", "off", "listen", "start"]);
  assert.deepEqual(received, ["first.exe", "new first.exe"]);
  next();
  await tick();
  finish();
  await tick();
  assert.equal(log.at(-1), "off");
});
test("failed listener setup reports unavailable without starting a background monitor", async () => {
  const h = host(),
    names = [];
  h.window.__TAURI__.event.listen = async () => {
    throw Error("unavailable");
  };
  const stop = h.desktop.foreground((name) => names.push(name));
  await tick();
  stop();
  await tick();
  assert.deepEqual(names, [""]);
  assert.equal(h.calls.length, 0);
});

test("the close handler is active only while the renderer is mounted", async () => {
  const { desktop, calls, close } = host();
  const seen = [];
  const off = desktop.onClose((action) => seen.push(action));
  await Promise.resolve();
  close("ask");
  await desktop.resolveClose("tray", false);
  await desktop.setCloseAction("ask");
  off();
  close("exit");
  assert.deepEqual(seen, ["ask"]);
  assert.deepEqual(
    calls.map(([key]) => key),
    ["close_ready", "resolve_close", "set_close_action", "close_ready"],
  );
  assert.equal(calls[0][1].ready, true);
  assert.equal(calls[1][1].remember, false);
  assert.equal(calls[3][1].ready, false);
});

test("background scan failure retains the current port and requests a retry", async () => {
  let fails = false;
  const h = host(async () => {
    if (fails) throw Error("enumeration failed");
    return [{ id: 77, usagePage: 0xff60, usage: 0x61 }];
  });
  const [device] = await h.port.getDevices();
  await device.open();
  h.port.addEventListener("disconnect", assert.fail);
  const error = new Promise((resolve) =>
    h.window.addEventListener("kp-scan-failed", resolve, { once: true }),
  );
  fails = true;
  h.change();
  await error;
  fails = false;
  assert.equal((await h.port.getDevices())[0], device);
  assert(device.opened);
});
test("a hotplug queued behind a rejected scan gets a fresh enumeration", async () => {
  let fail,
    count = 0;
  const h = host(() => {
    if (++count === 1) return new Promise((_, reject) => (fail = reject));
    return [];
  });
  const initial = h.port.getDevices();
  h.change();
  await new Promise((r) => setTimeout(r, 230));
  fail(Error("busy"));
  await assert.rejects(initial, /busy/);
  await new Promise((r) => setImmediate(r));
  assert.equal(count, 2);
});

test("session pause cancels pending hotplug enumeration, tray stop does not pause discovery", async () => {
  const h = host();
  const signals = [];
  const off = [
    h.desktop.onPause(() => signals.push("pause")),
    h.desktop.onResume(() => signals.push("resume")),
    h.desktop.onStop(() => signals.push("stop")),
  ];
  h.change();
  h.event("kp-pause");
  h.change();
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(h.calls.length, 0);
  h.event("kp-resume");
  h.event("kp-stop");
  h.change();
  await new Promise((r) => setTimeout(r, 250));
  assert.deepEqual(signals, ["pause", "resume", "stop"]);
  assert.deepEqual(
    h.calls.map(([name]) => name),
    ["hid_list"],
  );
  off.forEach((f) => f());
});
test("timing RPCs share the selected capture token and stop after disposal", async () => {
  const { desktop, calls } = host();
  let timing;
  const stop = desktop.watchRate(
    0x5088,
    () => {},
    (ch) => (timing = ch),
  );
  await new Promise((r) => setImmediate(r));
  const stamp = await timing.clock();
  assert.equal(stamp.native, 100);
  assert.ok(Number.isFinite(stamp.at));
  assert.equal(await timing.take(30), 99);
  const token = calls[0][1].token;
  assert.deepEqual(JSON.parse(JSON.stringify(calls.slice(1))), [
    ["input_clock", { token, sequence: 1 }],
    ["take_press", { token, scan: 30 }],
  ]);
  stop();
  assert.equal(await timing.clock(), null);
  assert.equal(await timing.take(30), null);
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.length, 4);
  assert.equal(calls.at(-1)[1].enabled, false);
});

test("tray opens the existing profile picker without invoking HID or a new process", async () => {
  const h = host();
  let opened = 0;
  const off = h.desktop.onProfiles(() => opened++);
  await new Promise((r) => setImmediate(r));
  h.event("kp-profiles-open");
  assert.equal(opened, 1);
  off();
  await new Promise((r) => setImmediate(r));
  assert.equal(h.calls.length, 0);
});

test("native tickets discard replies delayed across IPC requests", async () => {
  const h = host(),
    [port] = await h.port.getDevices();
  await port.open();
  let seen = 0;
  port.addEventListener("inputreport", () => seen++);
  await port.sendReport(0, [1]);
  await port.sendReport(0, [1]);
  h.input(1, 1);
  assert.equal(seen, 0);
  h.input(1, 2);
  assert.equal(seen, 1);
});

test("layer IPC accepts only an open VIA interface, valid layer and current ticket", async () => {
  const h = host(),
    [p] = await h.port.getDevices();
  await assert.rejects(p.readLayer(0), /无效/);
  await p.open();
  for (const index of [-1, 4, 1.5, NaN])
    await assert.rejects(p.readLayer(index), /无效/);
  const stale = p.readLayer(0);
  await p.sendReport(0, [1]);
  await assert.rejects(stale, /切换/);
  assert.equal(h.calls.filter((x) => x[0] === "hid_read_layer").length, 1);
});

const { probeProtocols } = require("../via-app/src/device/probe-protocols.ts");
test("first valid response is actionable before delayed peers and only selected once", async () => {
  const calls = [],
    results = [];
  let finish;
  const scan = probeProtocols(
    ["pending", "invalid", "wired"],
    async (name) => {
      calls.push(name);
      return name === "pending"
        ? new Promise((r) => (finish = r))
        : name === "invalid"
          ? -1
          : 11;
    },
    async (name) => {
      results.push(name);
    },
  );
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(results, ["wired"]);
  finish(12);
  assert.deepEqual(await scan, [12, -1, 11]);
  assert.deepEqual(calls, ["pending", "invalid", "wired"]);
  assert.deepEqual(results, ["wired"]);
});
