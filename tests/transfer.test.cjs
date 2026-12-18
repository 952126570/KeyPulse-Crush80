const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  transferPair,
  restoreRoute,
  transferWarnings,
} = require("../via-app/src/device/transfer.ts");
const { transferItems } = require("../via-app/src/library/transfer.ts");
const {
  cleanSnapshot,
  viaSnapshot,
} = require("../via-app/src/library/snapshot.ts");
const {
  getBasicKeyDict,
} = require("../via-app/src/utils/key-to-byte/dictionary-store.ts");
const { parseSnapshotKey } = require("../via-app/src/utils/advanced-keys.ts");
const { bindingError } = require("../via-app/src/device/key-safety.ts");
const usb = 0x320f5055,
  radio = 0x320f5088;
const matrix = { rows: 8, cols: 16 };
const pair = transferPair(radio, 11, matrix);
const make = (extra = {}) =>
  JSON.stringify({
    vendorProductId: usb,
    created: "2026-01-02T12:00:00Z",
    layers: Array.from({ length: 4 }, () => Array(128).fill("KC_A")),
    macros: ["secret"],
    lighting: [2, 6, 1, 0, 255],
    ...extra,
  });
const profile = {
  name: "日常",
  time: 2345,
  layout: Array.from({ length: 4 }, () => Array(128).fill(4)),
};
const snaps = `studio.backups.${usb}`,
  layouts = `kp.layouts.${usb}.11.4.128`;
function fixture(data = {}) {
  const records = new Map(Object.entries(data));
  const reads = [];
  return {
    reads,
    records,
    getItem(key) {
      reads.push(key);
      return records.get(key) ?? null;
    },
    setItem() {
      throw Error("must not alter peer data");
    },
  };
}
test("only the two reviewed definitions differ solely by product ID and use VIA 11 8x16 transfer routes", () => {
  const a = require("../definitions/crush80.cjs").definition("USB"),
    b = require("../definitions/crush80.cjs").definition("2.4G");
  assert.deepEqual({ ...a, productId: b.productId }, b);
  assert.deepEqual(a.matrix, matrix);
  assert.equal(a.customKeycodes.length, 16);
  for (const [source, destination, label] of [
    [usb, radio, "USB → 2.4G"],
    [radio, usb, "2.4G → USB"],
  ]) {
    const target = { vendorProductId: destination, protocol: 11 };
    const route = transferPair(destination, 11, matrix);
    assert.equal(restoreRoute(source, target, route), label);
    assert.equal(restoreRoute(source, target, route, 11), label);
    assert.equal(restoreRoute(destination, target, route), undefined);
    assert.throws(() => restoreRoute(destination, target, route, 12));
    assert.throws(() =>
      restoreRoute(source, { ...target, protocol: 12 }, route),
    );
    for (const other of [11.1, 12, 10, 0, null, "11"])
      assert.throws(() => restoreRoute(source, target, route, other));
    for (const other of [
      0x320f1111,
      0x320e5055,
      `${source}`,
      null,
      undefined,
      false,
    ])
      assert.throws(() => restoreRoute(other, target, route));
    for (const wrong of [
      { rows: 16, cols: 8 },
      { rows: 7, cols: 16 },
      undefined,
    ])
      assert.equal(transferPair(destination, 11, wrong), undefined);
    for (const wrong of [10, 12, 13, NaN, undefined])
      assert.equal(transferPair(destination, wrong, matrix), undefined);
    assert.throws(() => restoreRoute(source, target, undefined));
  }
  assert.equal(transferPair(0x320f1111, 11, matrix), undefined);
});
test("preview only queries manual peer snapshots and the exact protocol, layer count and matrix layout", () => {
  const raw = make();
  const db = fixture({
    [snaps]: JSON.stringify([
      raw,
      make({ pinned: true, snapshotTitle: "家庭", snapshotProtocol: 11 }),
    ]),
    [layouts]: JSON.stringify([profile]),
    [layouts + ".auto"]: "not manual",
    [`kp.recovery.${usb}`]: "never transfer",
    [`kp.layouts.${usb}.12.4.128`]: "other protocol",
  });
  const { items, issues } = transferItems(pair, 4, db);
  assert.deepEqual(issues, []);
  assert.deepEqual(db.reads, [snaps, layouts]);
  assert.deepEqual(
    items.map((i) => [i.kind, i.title]),
    [
      ["snapshot", "家庭"],
      ["snapshot", "未命名"],
      ["layout", "日常"],
    ],
  );
  assert.equal(items[1].read(), raw);
  assert.equal(
    items.every((i) => i.current()),
    true,
  );
  const source = JSON.parse(items[2].read());
  assert.equal(source.vendorProductId, usb);
  assert.equal(source.layers[0][0], "0x0004");
  assert.equal(source.macros, undefined);
  assert.equal(source.lighting, undefined);
  db.records.delete(snaps);
  assert.equal(items[0].current(), false);
  assert.equal(items[2].current(), true);
  db.records.set(layouts, "[]");
  assert.equal(items[2].current(), false);
  db.getItem = () => {
    throw Error("blocked");
  };
  assert.equal(items[2].current(), false);
  assert.equal(transferItems(pair, 4, db).issues.length, 2);
});
test("same-second snapshot numbers remain stable across pin sorting and protocol filtering", () => {
  const db = fixture({
    [snaps]: JSON.stringify([
      make({ snapshotTitle: "工作" }),
      make({ snapshotTitle: "工作", snapshotProtocol: 12 }),
      make({ snapshotTitle: "工作", pinned: true }),
    ]),
  });
  const { items } = transferItems(pair, 4, db);
  assert.equal(items.length, 2);
  assert.match(items[0].time, / · #3$/);
  assert.match(items[1].time, / · #1$/);
});
test("corrupt and incompatible inputs do not silently replace another connection or conceal valid siblings", () => {
  const db = fixture({
    [snaps]: JSON.stringify([
      "{",
      make(),
      make({ vendorProductId: radio }),
      make({ snapshotProtocol: 10 }),
      make({ layers: [Array(128).fill("KC_A")] }),
    ]),
    [layouts]: JSON.stringify([{ ...profile, layout: [[1]] }]),
  });
  const { items, issues } = transferItems(pair, 4, db);
  assert.equal(items.length, 1);
  assert.equal(issues.length, 3);
  assert.equal(items[0].read(), make());
  assert.equal(transferItems(pair, 4, fixture()).items.length, 0);
  assert.deepEqual(
    transferItems(transferPair(usb, 11, matrix), 4, db).items,
    [],
  );
});
test("manual key profiles keep 16-bit codes lossless and remain subject to target binding checks", () => {
  const values = [0, 1, 0x3129, 0x5221, 0x5224, 0x7f0d, 0x7f10, 65535];
  const sample = structuredClone(profile);
  sample.layout[0].splice(0, values.length, ...values);
  const source = transferItems(
    pair,
    4,
    fixture({ [layouts]: JSON.stringify([sample]) }),
  ).items[0];
  const keys = getBasicKeyDict(11),
    limits = { layers: 4, macros: 16, custom: 16 };
  const decoded = JSON.parse(source.read())
    .layers[0].slice(0, values.length)
    .map((x) => parseSnapshotKey(x, keys).value);
  assert.deepEqual(decoded, values);
  assert.match(bindingError(decoded[4], keys, limits), /L4/);
  assert.match(bindingError(decoded[6], keys, limits), /自定义/);
});
test("snapshot protocol survives encrypted library normalization and stays out of plain VIA exports", () => {
  const raw = make({
    snapshotProtocol: 11,
    snapshotTitle: "测试",
    pinned: true,
  });
  assert.equal(JSON.parse(cleanSnapshot(raw, usb)).snapshotProtocol, 11);
  assert.equal(JSON.parse(viaSnapshot(raw)).snapshotProtocol, undefined);
  assert.equal(viaSnapshot(raw), viaSnapshot(make()));
  for (const value of [0, 256, NaN, "11", 11.1])
    assert.throws(() => cleanSnapshot(make({ snapshotProtocol: value }), usb));
});
test("cross-connection macro references warn when selected bindings use different existing slot contents", () => {
  const codes = getBasicKeyDict(11);
  const s = {
    keys: [{ to: 4 }, { to: codes._QK_MACRO }, { to: codes._QK_MACRO }],
    slots: [],
    fields: [],
  };
  assert.deepEqual(transferWarnings(s, codes, ["a"], ["b"]), [
    "M0 将使用当前键盘的宏内容",
  ]);
  assert.deepEqual(transferWarnings(s, codes, ["a"], ["a"]), []);
  assert.equal(transferWarnings(s, codes, undefined, ["a"]).length, 1);
  assert.deepEqual(
    transferWarnings({ ...s, slots: [0] }, codes, ["a"], ["b"]),
    [],
  );
});
