const fs = require("fs"),
  ts = require("typescript"),
  assert = require("node:assert/strict");
const listeners = {},
  devices = [0x5055, 0x5088].map((productId) => ({
    opened: true,
    productId,
    vendorId: 0x320f,
    collections: [{ usage: 97, usagePage: 0xff60 }],
    listeners: new Set(),
    addEventListener(_, f) {
      this.listeners.add(f);
    },
    removeEventListener(_, f) {
      this.listeners.delete(f);
    },
    emit(bytes) {
      for (const f of this.listeners)
        f({ data: new DataView(Uint8Array.from([99, ...bytes]).buffer, 1) });
    },
    async sendReport() {},
  }));
const hid = {
  getDevices: async () => devices,
  addEventListener(k, f) {
    (listeners[k] ??= []).push(f);
  },
};
function load(name, deps = {}) {
  const mod = {};
  new Function(
    "exports",
    "navigator",
    "self",
    "window",
    "require",
    ts.transpile(fs.readFileSync("via-app/src/" + name + ".ts", "utf8"), {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    }),
  )(mod, { hid }, {}, { addEventListener() {} }, (k) =>
    k === "../platform/hid" ? { hidPort: () => hid } : deps[k] || {},
  );
  return mod;
}
(async () => {
  const log = load("utils/command-logger");
  assert.equal(log.getLog, undefined);
  assert.deepEqual(Object.keys(log.commandStats()), [
    "attempts",
    "matched",
    "timeout",
    "failed",
    "mismatch",
    "cancelled",
  ]);
  log.commandStats().attempts = 123;
  assert.equal(log.commandStats().attempts, 0);
  const shim = load("shims/node-hid"),
    { HID } = shim;
  const { usbDetect } = load("shims/usb-detection");
  for (let i = 0; i < 100; i++) usbDetect.startMonitoring();
  assert.equal(listeners.connect.length, 1);
  const { KeyboardAPI, onConnectionFailure, pauseVIA } = load(
    "utils/keyboard-api",
    {
      "../shims/node-hid": shim,
      "./usb-hid": { initAndConnectDevice: ({ path }) => new HID.HID(path) },
      "./command-logger": log,
      "../device/profiles": require("../via-app/src/device/profiles.ts"),
    },
  );
  // A full macro image reserves its final zero until the last report.
  const writer = Object.create(KeyboardAPI.prototype);
  let live = true,
    resets = 0;
  const reports = [];
  writer.getMacroBufferSize = async () => 64;
  writer.resetMacros = async () => {
    resets++;
  };
  const full = Array(63).fill(65).concat(0);
  await assert.rejects(
    writer.setMacroBytes(full, () => live, 63),
    /容量/,
  );
  assert.equal(resets, 0);
  writer.hidCommand = async (_, args) => {
    reports.push(args);
    if (args[2] === 28) live = false;
  };
  await assert.rejects(
    writer.setMacroBytes(full, () => live, 64),
    /切换/,
  );
  assert.deepEqual(
    reports.map((a) => a.slice(0, 4)),
    [
      [0, 63, 1, 255],
      [0, 0, 28, 65],
    ],
  );
  live = true;
  reports.length = 0;
  writer.hidCommand = async (_, args) => {
    reports.push(args);
    if (args[1] === 28) throw Error("lost reply");
  };
  await assert.rejects(
    writer.setMacroBytes(full, () => live, 64),
    /lost reply/,
  );
  assert.equal(reports.length, 3);
  assert.equal(reports.at(-1)[1], 28);
  reports.length = 0;
  writer.hidCommand = async (_, args) => reports.push(args);
  await writer.setMacroBytes(full, () => live, 64);
  assert.deepEqual(
    reports.map((a) => a.slice(0, 4)),
    [
      [0, 63, 1, 255],
      [0, 0, 28, 65],
      [0, 28, 28, 65],
      [0, 56, 7, 65],
      [0, 63, 1, 0],
    ],
  );
  writer.hidCommand = async (cmd, args) => [
    cmd,
    ...args,
    ...full.slice(args[1], args[1] + args[2]),
  ];
  assert.deepEqual(await writer.getMacroBytes(), full);
  writer.hidCommand = async () => [14, 0, 0, 28, 0];
  await assert.rejects(writer.getMacroBytes(), /不完整/);
  const [a, b] = await HID.devices(),
    [d, e] = devices;
  const api = new KeyboardAPI(a.path),
    other = new KeyboardAPI(b.path);
  // A logical device switch does not necessarily close the receiver.
  const mock = Object.create(KeyboardAPI.prototype);
  let blocks = 0,
    current = true;
  mock.getKeymapBuffer = async (_, size) => {
    blocks++;
    current = false;
    return Array(size).fill(0);
  };
  await assert.rejects(
    mock.readRawMatrix({ rows: 8, cols: 16 }, 0, 11, () => current),
    /切换/,
  );
  assert.equal(blocks, 1);
  blocks = 0;
  mock.getMacroBufferSize = async () => 65535;
  mock.hidCommand = async () => {
    blocks++;
    throw Error("unexpected read");
  };
  await assert.rejects(mock.getMacroBytes(), /容量/);
  assert.equal(blocks, 0);
  const step = () => new Promise((r) => setImmediate(r));
  const cmd = (api, i) => api.hidCommand(8, [3, i], undefined, false);
  await assert.rejects(cmd(api, 1), /超时/);
  const p = cmd(api, 2),
    q = cmd(other, 1);
  await step();
  d.emit([8, 3, 1, 6]);
  e.emit([8, 3, 1, 9]);
  d.emit([8, 3, 2, 5]);
  assert.deepEqual(await p, [8, 3, 2, 5]);
  assert.deepEqual(await q, [8, 3, 1, 9]);
  await assert.rejects(cmd(api, 1), /超时/);
  let repeated = 0;
  d.sendReport = async () => {
    if (++repeated === 2) d.emit([8, 3, 1, 8]);
  };
  const retry = cmd(api, 1);
  await step();
  d.emit([8, 3, 1, 2]);
  await new Promise((r) => setTimeout(r, 240));
  d.emit([8, 3, 1, 8]);
  assert.deepEqual(await retry, [8, 3, 1, 8]);
  assert.deepEqual(log.commandStats(), {
    attempts: 6,
    matched: 4,
    timeout: 2,
    failed: 0,
    mismatch: 0,
    cancelled: 0,
  });
  assert.equal(log.linkStats("USB").samples, 3);
  assert.equal(repeated, 2);
  d.sendReport = async () => {};
  assert.equal(log.linkStats("2.4G").matched, 1);
  assert.equal(log.linkStats("USB").timeout, 2);
  assert.equal(log.linkStats("2.4G").timeout, 0);
  const lost = [];
  const offFailure = onConnectionFailure((path) => lost.push(path));
  let sends = 0;
  d.sendReport = async () => {
    sends++;
    throw "设备未响应";
  };
  const rejected = await Promise.allSettled([
    cmd(api, 1),
    cmd(api, 2),
    cmd(api, 3),
  ]);
  assert(
    rejected.every((r) => r.status === "rejected" && r.reason instanceof Error),
  );
  assert.equal(sends, 1);
  assert.equal(log.commandStats().cancelled, 2);
  assert.equal(log.commandStats().timeout, 3);
  assert.deepEqual(lost, [a.path]);
  assert.equal(await api.getProtocolVersion(false), -1);
  assert.deepEqual(lost, [a.path]);
  const sent = [];
  d.sendReport = async (_, bytes) => {
    sent.push(bytes[0]);
    d.emit([255, 42, 123]);
  };
  const refused = await Promise.allSettled([
    cmd(api, 4),
    api.hidCommand(7, [3, 4, 20], undefined, false),
    api.hidCommand(9, [3], undefined, false),
  ]);
  assert(
    refused.every(
      (r) => r.status === "rejected" && /响应不匹配/.test(r.reason.message),
    ),
  );
  assert.deepEqual(sent, [8]);
  assert.deepEqual(lost, [a.path]);
  offFailure();
  assert.equal(log.linkStats("USB").cancelled, 4);
  assert.equal(log.linkStats("2.4G").cancelled, 0);
  assert.equal(log.linkStats("USB").failed, 0);
  assert.equal(log.commandStats().mismatch, 1);
  assert(!JSON.stringify(log.commandStats()).includes("123"));
  d.sendReport = async () => {
    d.emit([255, 1, 0]);
    setTimeout(() => d.emit([8, 3, 4, 31]), 10);
  };
  assert.deepEqual(await cmd(api, 4), [8, 3, 4, 31]);
  assert.equal(
    log.commandBreakdown("USB").find((row) => row.command === 8).timeout,
    3,
  );
  // A stale value arriving after the quiet window must not pass verification.
  e.sendReport = async () => {
    throw Error("设备未响应");
  };
  await assert.rejects(cmd(other, 2), /未响应/);
  let retryReads = 0;
  e.sendReport = async () => {
    e.emit([8, 3, 2, ++retryReads === 1 ? 2 : 8]);
  };
  await assert.rejects(cmd(other, 2), /两次读取不一致/);
  assert.equal(retryReads, 2);
  const order = [];
  e.sendReport = async (_, bytes) => {
    order.push(bytes[2]);
    e.emit([...bytes]);
  };
  await Promise.all([
    cmd(other, 1),
    other.getCustomMenuValue([3, 4], { background: true }),
    cmd(other, 3),
  ]);
  assert.deepEqual(order, [1, 3, 4]);
  const stale = cmd(other, 3);
  pauseVIA(true);
  pauseVIA(false);
  await assert.rejects(stale, /切换/);
  assert.equal(order.length, 3);
  // One native command per full layer. Partial data must never become a keymap.
  const matrix = { rows: 8, cols: 16 };
  let calls = 0;
  const native = async (index) => {
    calls++;
    assert.equal(index, 2);
    return {
      bytes: Array.from({ length: 256 }, (_, i) => i),
      micros: Array(10).fill(1750),
      error: null,
    };
  };
  e.readLayer = native;
  const layer = await other.readRawMatrix(matrix, 2, 11);
  assert.equal(calls, 1);
  assert.equal(layer.length, 128);
  assert.equal(layer[1], 0x0203);
  assert.equal(layer[127], 0xfeff);
  assert.equal(
    log.commandBreakdown("2.4G").find((x) => x.command === 18).matched,
    10,
  );
  let resolveLayer;
  e.readLayer = () =>
    new Promise((resolve) => {
      resolveLayer = resolve;
    });
  const later = other.readRawMatrix(matrix, 2, 11);
  await step();
  pauseVIA(true);
  pauseVIA(false);
  resolveLayer(await native(2));
  await assert.rejects(later, /切换/);
  let writes = 0;
  e.sendReport = async () => {
    writes++;
  };
  e.readLayer = async () => ({
    bytes: [],
    micros: [1000],
    error: "等待键盘响应超时",
  });
  const cancelled = await Promise.allSettled([
    other.readRawMatrix(matrix, 2, 11),
    other.hidCommand(7, [3, 1, 2], undefined, false),
  ]);
  assert(cancelled.every((x) => x.status === "rejected"));
  assert.equal(writes, 0);
  let slowBlocks = 0;
  e.sendReport = async (_, data) => {
    slowBlocks++;
    e.emit([...data]);
  };
  const retryLayer = await other.readRawMatrix(matrix, 2, 11);
  assert.equal(retryLayer.length, 128);
  assert.equal(slowBlocks, 11);
  e.readLayer = async () => ({
    bytes: [0, 1],
    micros: Array(10).fill(100),
    error: null,
  });
  await assert.rejects(other.readRawMatrix(matrix, 2, 11), /不完整/);
  delete e.readLayer;
  const traffic = [];
  e.sendReport = async (_, data) => {
    traffic.push(data[0]);
    e.emit([data[0], ...data.slice(1)]);
  };
  const meta = () => other.hidCommand(17, [], undefined, false);
  const concurrent = await Promise.all([meta(), meta(), meta()]);
  assert.deepEqual(traffic, [17]);
  assert.notEqual(concurrent[0], concurrent[1]);
  await Promise.all([
    meta(),
    other.hidCommand(7, [3, 1, 2], undefined, false),
    meta(),
  ]);
  assert.deepEqual(traffic, [17, 17, 7, 17]);
  await Promise.all([meta(), other.timeout(0), meta()]);
  assert.deepEqual(traffic.slice(-2), [17, 17]);
  let release;
  d.sendReport = () => new Promise((r) => (release = r));
  const stalled = cmd(api, 2);
  await step();
  await assert.rejects(stalled, /发送指令超时/);
  await assert.rejects(cmd(api, 3), /尚未完成/);
  release();
  await step();
  const work = Promise.allSettled([cmd(api, 1), cmd(api, 2), cmd(api, 3)]);
  await step();
  listeners.disconnect[0]({ device: d });
  assert((await work).every((r) => r.status === "rejected"));
  release();
  d.sendReport = async () => {};
  assert.equal(d.listeners.size, 0);
  assert.deepEqual(lost, [a.path]);
  assert(!HID._cache[a.path]);
  for (let i = 0; i < 100; i++) {
    let [x] = await HID.devices();
    const h = new HID.HID(x.path);
    new HID.HID(x.path);
    assert.equal(d.listeners.size, 1);
    await h.write([0, 1]);
    d.emit([1, 0, 12]);
    assert.deepEqual([...(await h.readP())], [1, 0, 12]);
    listeners.disconnect[0]({ device: d });
    assert.equal(d.listeners.size, 0);
  }
  d.opened = false;
  let opens = 0;
  d.open = () => {
    opens++;
    return new Promise(() => {});
  };
  const [fresh] = await HID.devices();
  const stuck = new HID.HID(fresh.path);
  await assert.rejects(stuck.write([0, 1]), /打开设备超时/);
  assert.equal(opens, 1);
  listeners.disconnect[0]({ device: d });
  console.log(
    "PASS: aggregate diagnostics, native string failure cancellation, single monitor, timeout and stale reply, two devices, queue cancellation, 100 reconnects, early replies",
  );
})();
