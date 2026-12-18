const { test } = require("node:test"),
  assert = require("node:assert/strict");
const dir = "../via-app/src/components/panes/";
const { library, validLayout, actions, diffLayout } = require(
  dir + "key-profiles.ts",
);
const { keyStats } = require(dir + "key-stats.ts");
const { parseInfo, firmwareMatch, readFirmware } = require(
  dir + "firmware-info.ts",
);
test("Official v11 actions and both profile stores", () => {
  for (const mode of ["USB", "2.4G"]) {
    const raw = require("../definitions/crush80.cjs").definition(mode);
    assert.equal(raw.customKeycodes.length, actions.length);
    assert.equal(raw.customKeycodes[13].title, "超低延迟模式");
    assert.equal(actions[13][0], "超低延迟模式");
  }
  const map = new Map(),
    storage = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
    };
  const db = library(1, 11, 1, 2, storage);
  db.save("办公", [[1, 2]]);
  assert.throws(() => db.save(" 办公 ", [[1, 2]]));
  assert.throws(() => db.save("测试", [[1, -1]]));
  for (let i = 0; i < 5; i++) db.save("自动", [[1, i]], true);
  db.save("自动", [[1, 4]], true);
  assert.deepEqual(
    db.read(true).map((x) => x.layout[0][1]),
    [4, 3, 2],
  );
  assert.equal(db.read().length, 1);
  assert.equal(library(2, 11, 1, 2, storage).read().length, 0);
  db.remove("办公");
  assert.equal(db.read().length, 0);
  assert.equal(db.read(true).length, 3);
});
test("Profile diff only touches physical keys and rejects invalid layers", () => {
  assert.equal(validLayout([[1, 65536]], 1, 2), false);
  const diff = diffLayout(
    [
      [1, 2],
      [3, 4],
    ],
    [
      [9, 2],
      [8, 0x7f0d],
    ],
    [{ row: 0, col: 1 }],
    2,
    () => "H",
  );
  assert.deepEqual(diff, [
    { layer: 1, row: 0, col: 1, id: "1:0:1", name: "H", from: 4, to: 0x7f0d },
  ]);
  assert.throws(() => diffLayout([[1]], [], [], 1, () => ""));
});
test("Key counts exclude repeats and blur separates rapid presses", () => {
  const k = keyStats();
  assert.equal(k.press(1, 20).total, 1);
  assert.equal(k.press(1, 22), undefined);
  k.release(1);
  assert.equal(k.press(1, 34).rapid, 1);
  k.blur();
  assert.equal(k.press(1, 39).quick, false);
  assert.equal(k.count(1), 3);
});
test("Firmware CRC labels are target specific and malformed reports rejected", async () => {
  const d = new DataView(new ArrayBuffer(63));
  assert.equal(parseInfo(d), undefined);
  d.setUint8(0, 1);
  d.setUint8(1, 8);
  d.setUint32(7, 0xca2d85dc, true);
  assert.equal(parseInfo(d).crc, "CA2D85DC");
  assert.equal(firmwareMatch(0x5088, "CA2D85DC"), "未匹配");
  assert.equal(firmwareMatch(0x5055, "E0CA87D4"), "未匹配");
  assert.match(firmwareMatch(0x5055, parseInfo(d).crc), /2026/);
  await assert.rejects(readFirmware(0x5056));
});

test("Macro parsing round-trips key actions, delays and escaped braces", () => {
  const {
    expressionToSequence,
    sequenceToExpression,
  } = require("../via-app/src/utils/macro-api/macro-api.common.ts");
  for (const expression of [
    "{KC_A}bcd{KC_E}",
    "{+KC_LCTL}{KC_C}{-KC_LCTL}{120}",
    String.raw`\{KC_A}`,
  ]) {
    assert.equal(
      sequenceToExpression(expressionToSequence(expression)),
      expression,
    );
  }
});
