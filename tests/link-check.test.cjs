const { test } = require("node:test");
const assert = require("node:assert/strict");
const { checkLink } = require("../via-app/src/device/link-check.ts");
const {
  indexHardwareBindings,
} = require("../via-app/src/device/light-bindings.ts");
const {
  identify,
  firmwarePorts,
} = require("../via-app/src/components/panes/firmware-info.ts");
function response(cmd, args) {
  const data = Array(32).fill(0);
  const values = { 1: [0, 11], 17: [4], 12: [16], 13: [2, 0], 8: [7] };
  data.splice(
    0,
    1 + args.length + values[cmd].length,
    cmd,
    ...args,
    ...values[cmd],
  );
  return data;
}
test("Link check sends only five serialized reads and measures the median", async () => {
  const calls = [],
    clock = [0, 3, 4, 6, 7, 30, 31, 35, 36, 37];
  const result = await checkLink(
    async (cmd, args) => {
      calls.push([cmd, ...args]);
      return response(cmd, args);
    },
    () => true,
    11,
    () => clock.shift(),
  );
  assert.deepEqual(calls, [[1], [17], [12], [13], [8, 3, 2]]);
  assert.deepEqual(result, {
    via: 11,
    layers: 4,
    slots: 16,
    bytes: 512,
    mode: 7,
    median: 3,
  });
});
test("No success after device replacement, timeout, mismatched field or bad mode", async () => {
  let active = true,
    calls = 0;
  await assert.rejects(
    checkLink(
      async (cmd, args) => {
        active = false;
        calls++;
        return response(cmd, args);
      },
      () => active,
      11,
    ),
    /取消/,
  );
  assert.equal(calls, 1);
  await assert.rejects(
    checkLink(
      async () => {
        throw Error("timeout");
      },
      () => true,
      11,
    ),
    /协议读取失败/,
  );
  for (const [cmd, at, bad] of [
    [1, 2, 12],
    [12, 1, 0],
    [13, 1, 0],
    [17, 1, 0],
    [8, 2, 4],
    [8, 3, 19],
  ]) {
    await assert.rejects(
      checkLink(
        async (c, a) => {
          const data = response(c, a);
          if (c === cmd) data[at] = bad;
          return data;
        },
        () => true,
        11,
      ),
      /异常|不匹配/,
    );
  }
});
test("Hardware shortcuts reflect remapping and never read matrix holes", () => {
  const geometry = [0, 1, 2, 3].map((col) => ({ row: 0, col, x: col }));
  const bindings = indexHardwareBindings(
    [
      { isLoaded: true, keymap: [0x5221, 0, 0, 0] },
      { isLoaded: true, keymap: [0, 0x7f0f, 0x7f0d, 0x7f00, 0x7f01] },
    ],
    geometry,
    ["Fn", "V", "H", "4"],
  );
  assert.deepEqual(
    [...bindings],
    [
      [0x7f0f, ["Fn + V"]],
      [0x7f0d, ["Fn + H"]],
      [0x7f00, ["Fn + 4"]],
    ],
  );
});
function port(productId, crc) {
  const reports = [
    { reportId: 5, items: [{ reportSize: 8, reportCount: 63 }] },
  ];
  return Object.assign(new EventTarget(), {
    vendorId: 0x320f,
    productId,
    opened: false,
    reads: 0,
    collections: [
      {
        usagePage: 0xffef,
        usage: 0,
        inputReports: reports,
        outputReports: reports,
      },
    ],
    async open() {
      this.opened = true;
    },
    async close() {
      this.opened = false;
    },
    async sendReport(id, data) {
      assert.equal(id, 5);
      assert.deepEqual(
        [...data],
        [1, 0, 0, ...Array(29).fill(255), ...Array(31).fill(0)],
      );
      this.reads++;
      const view = new DataView(new ArrayBuffer(63));
      view.setUint8(0, 1);
      view.setUint8(1, 8);
      view.setUint32(7, crc, true);
      this.dispatchEvent(
        Object.assign(new Event("inputreport"), { reportId: 5, data: view }),
      );
    },
  });
}
test("Identity is scoped to a physical endpoint, coalesces pending reads and refreshes on demand", async () => {
  const usb = port(0x5055, 0xca2d85dc),
    receiver = port(0x5088, 0xe0ca87d4),
    another = port(0x5088, 0x11111111);
  assert.deepEqual(firmwarePorts([usb, receiver], 0x5088), [receiver]);
  assert.equal(firmwarePorts([receiver, another], 0x5088).length, 2);
  const replies = await Promise.all([
    identify(usb),
    identify(receiver),
    identify(receiver, true),
  ]);
  assert.deepEqual(
    replies.map((r) => r.crc),
    ["CA2D85DC", "E0CA87D4", "E0CA87D4"],
  );
  await identify(receiver);
  assert.equal(receiver.reads, 1);
  assert.equal(receiver.opened, false);
  await identify(receiver, true);
  assert.equal(receiver.reads, 2);
  assert.equal((await identify(another)).crc, "11111111");
  another.collections[0].outputReports = [];
  await assert.rejects(identify(another, true), /不匹配/);
  await assert.rejects(identify(another), /不匹配/);
});
