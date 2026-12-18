const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  capabilities,
  available,
  requiredReads,
} = require("../via-app/src/device/capabilities.ts");
const {
  bufferedKeyIO,
  writeChanges,
} = require("../via-app/src/device/keymap.ts");
const {
  keyRisks,
  restoreScope,
  macroIndex,
} = require("../via-app/src/device/key-safety.ts");
const {
  ids,
  lighting,
  hasLighting,
} = require("../via-app/src/device/lighting.ts");
const keys = require("../via-app/src/utils/key-to-byte/v11.ts").default;
const positions = [0, 1, 3].map((col) => ({ row: 0, col }));
function risks(layers, edits, macros, previous) {
  return keyRisks(
    layers,
    edits.map(([layer, col, to]) => ({
      layer,
      row: 0,
      col,
      name: `K${col}`,
      from: layers[layer][col],
      to,
    })),
    positions,
    4,
    keys,
    macros,
    previous,
  ).join("\n");
}
const blank = () => [0, 0, 0, 0];
const device = (productId) => ({ vendorId: 0x320f, productId, protocol: 11 });
test("wireless failures can retry and never imply keyboard firmware or battery support", () => {
  const c = capabilities(
    device(0x5088),
    true,
    "failed",
    "unverified",
    "supported",
  );
  assert.equal(c.keyboardFirmware, "unverified");
  assert.equal(c.receiverFirmware, "supported");
  assert.equal(c.battery, "unverified");
  assert.ok(available(c.macros));
  assert.deepEqual(requiredReads("macros", c, false), ["macros"]);
  assert.deepEqual(requiredReads("macros", c, true), []);
  assert.deepEqual(requiredReads("backup", c, false), ["macros", "lighting"]);
});
test("USB firmware ownership and warm page versus backup reads", () => {
  const c = capabilities(
    device(0x5055),
    true,
    "supported",
    "supported",
    "supported",
  );
  assert.equal(c.keyboardFirmware, "supported");
  assert.equal(c.receiverFirmware, "unsupported");
  assert.deepEqual(requiredReads("macros", c, false), []);
  assert.deepEqual(requiredReads("backup", c, false), ["macros", "lighting"]);
  const missing = capabilities(
    device(0x9999),
    true,
    "supported",
    "supported",
    "supported",
  );
  assert.equal(available(missing.macros), false);
  assert.deepEqual(requiredReads("backup", missing, false), []);
});
test("lights require exact channels and complete values", () => {
  const commands = Object.fromEntries(ids.map((id, i) => [id, [3, i + 1]]));
  const data = Object.fromEntries(
    ids.map((id, i) => [id, [[9], [18], [4], [255, 128]][i]]),
  );
  assert.deepEqual(lighting(data, commands), [9, 18, 4, 255, 128]);
  data[ids[3]] = [1];
  assert.deepEqual(lighting(data, commands), []);
  commands[ids[1]] = [99, 2];
  assert.equal(hasLighting(commands), false);
});
test("Fn removal detects transitive loss and ignores holes and pre-existing orphans", () => {
  const layout = [[0x5221, 0, 0x5221, 0], [0x5263, 0, 0, 0], blank(), blank()];
  const msg = risks(layout, [[0, 0, 4]]);
  assert.match(msg, /最后一个 Fn/);
  assert.match(msg, /无法切换到 L1/);
  assert.match(msg, /无法切换到 L3/);
  assert.doesNotMatch(msg, /无法切换到 L2/);
  assert.equal(
    risks(layout, [
      [0, 0, 4],
      [0, 1, 0x4104],
    ]),
    "",
  );
  assert.equal(layout[0][0], 0x5221);
});
test("secondary base layer, layer mod, alternate path and target bounds", () => {
  const layout = [blank(), blank(), [0x5061, 0x5283, 0, 0], blank()];
  const msg = risks(layout, [[2, 0, 4]]);
  assert.match(msg, /最后一个 Fn/);
  assert.doesNotMatch(msg, /无法切换/);
  assert.match(
    risks(layout, [
      [2, 0, 4],
      [2, 1, 5],
    ]),
    /从 L2 将无法切换到 L3/,
  );
  assert.match(risks(layout, [[0, 0, 0x5224]]), /不存在的 L4/);
});
test("critical vendor mappings, empty and missing slots, macro-only restores", () => {
  const layout = [[0x7f00, 0x7f0f, 0, keys._QK_MACRO]];
  const msg = risks(
    layout,
    [
      [0, 0, keys._QK_MACRO],
      [0, 1, keys._QK_MACRO + 1],
    ],
    [""],
  );
  for (const label of ["2.4G 模式", "显示电量", "空宏", "M1 不存在"])
    assert.ok(msg.includes(label));
  assert.match(risks(layout, [], [""], ["x"]), /空宏/);
  assert.match(risks(layout, [[0, 0, keys._QK_MACRO]]), /未能核对/);
  assert.equal(macroIndex(0x7701, keys), undefined);
  assert.equal(macroIndex(0x7711, keys), 15);
});
test("partial restore clones rows and keeps unrelated staged changes", () => {
  const current = [
      [1, 2],
      [3, 4],
    ],
    source = [
      [5, 6],
      [7, 8],
    ];
  const single = restoreScope(current, source, 0, 0);
  assert.deepEqual(single, [
    [5, 2],
    [3, 4],
  ]);
  const layer = restoreScope(current, source, 1);
  assert.deepEqual(layer, [
    [1, 2],
    [7, 8],
  ]);
  single[1][0] = 9;
  layer[1][1] = 10;
  assert.equal(current[1][0], 3);
  assert.equal(source[1][1], 8);
  assert.throws(() => restoreScope(current, source, 0, 2));
  assert.throws(() => restoreScope(current, [[1]], 0));
});
test("verify key changes via big-endian buffer words across all four layers", async () => {
  let word = 0x5221;
  const reads = [];
  const io = bufferedKeyIO(
    {
      async getKeymapBuffer(offset, length) {
        reads.push([offset, length]);
        return [word >> 8, word & 255];
      },
      async setKey(l, r, c, v) {
        word = v;
        return v;
      },
    },
    { rows: 8, cols: 16 },
    4,
  );
  for (let i = 0; i < 4; i++) assert.equal(await io.getKey(i, 5, 10), 0x5221);
  assert.deepEqual(reads, [
    [180, 2],
    [436, 2],
    [692, 2],
    [948, 2],
  ]);
  let done = 0;
  await writeChanges(
    io,
    [{ layer: 3, row: 7, col: 15, from: word, to: 0x7f0f }],
    () => true,
    () => done++,
  );
  assert.equal(done, 1);
  assert.deepEqual(reads.slice(-2), [
    [1022, 2],
    [1022, 2],
  ]);
  await assert.rejects(io.getKey(4, 0, 0));
  await assert.rejects(io.getKey(0, 8, 0));
  await assert.rejects(io.getKey(0, 0, -1));
});
test("truncated readback prevents writes", async () => {
  let writes = 0;
  const io = bufferedKeyIO(
    {
      async getKeymapBuffer() {
        return [0];
      },
      async setKey() {
        writes++;
      },
    },
    { rows: 8, cols: 16 },
    4,
  );
  await assert.rejects(
    writeChanges(
      io,
      [{ layer: 0, row: 0, col: 0, from: 0, to: 4 }],
      () => true,
      () => {},
    ),
    /不完整/,
  );
  assert.equal(writes, 0);
});
