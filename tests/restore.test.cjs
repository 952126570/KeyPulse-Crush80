const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  restoreGroups,
  selectRestore,
  executeRestore,
  progressText,
  validProgress,
} = require("../via-app/src/device/restore.ts");
const { snapshots } = require("../via-app/src/components/panes/snapshots.ts");
const { planMacros } = require("../via-app/src/device/macro-plan.ts");
const {
  getBasicKeyDict,
} = require("../via-app/src/utils/key-to-byte/dictionary-store.ts");
const { getMacroAPI } = require("../via-app/src/utils/macro-api/index.ts");
const macros = Object.freeze(["a", "b", "c"]);
const lights = Object.freeze([2, 4, 1, 10, 20]);
const diff = [0, 1, 2].map((i) => ({
  id: `${i % 2}:${i}`,
  layer: i % 2,
  row: 0,
  col: i,
  from: 4,
  to: 5,
  name: `K${i}`,
}));
const source = {
  name: "test",
  baseline: "",
  diff,
  macros: ["", "b", "new"],
  lights: [9, 6, 1, 10, 55],
};
const groups = restoreGroups(source, macros, lights);
const select = (...ids) => selectRestore(groups, new Set(ids), macros, lights);
const whole = select(...groups.flatMap((g) => g.items.map((i) => i.id)));
function harness(patch = {}) {
  const events = [],
    marks = [];
  return {
    events,
    marks,
    io: {
      active: () => true,
      checkpoint: (stage, p) => {
        marks.push({ stage, ...p });
      },
      keys: async (list, done) => {
        for (const item of list) {
          events.push(item.id);
          done();
        }
      },
      macros: async (list) => events.push(list.slice()),
      lights: async (list) => events.push(list.slice()),
      ...patch,
    },
  };
}
test("group and individual differences preserve untouched keys, macro slots, and full color pairs", () => {
  assert.deepEqual(
    groups.map((g) => [g.name, g.items.length]),
    [
      ["L0 键位", 2],
      ["L1 键位", 1],
      ["宏", 2],
      ["灯光", 3],
    ],
  );
  assert.deepEqual(select("key:0:2", "macro:0", "light:3"), {
    keys: [diff[2]],
    slots: [0],
    fields: [3],
    macros: ["", "b", "c"],
    lights: [2, 4, 1, 10, 55],
  });
  assert.deepEqual(select("macro:1", "light:2", "missing"), {
    keys: [],
    slots: [],
    fields: [],
  });
  assert.deepEqual(whole.lights, source.lights);
  assert.deepEqual(whole.macros, source.macros);
  assert.deepEqual(
    restoreGroups({ ...source, diff: [], macros, lights }, macros, lights),
    [],
  );
  assert.throws(
    () => restoreGroups({ ...source, macros: ["x"] }, macros, lights),
    /槽位/,
  );
  assert.throws(
    () =>
      restoreGroups({ ...source, lights: [4, 19, 0, 0, 1] }, macros, lights),
    /灯光/,
  );
});
test("selective macro merge rechecks bank capacity, including a deselected deletion", () => {
  const codec = getMacroAPI(11, undefined, {}),
    keys = getBasicKeyDict(11);
  const bank = ["123456", "", ""];
  const ast = codec.decode([49, 50, 51, 52, 53, 54, 0, 0, 0], 3);
  const parts = restoreGroups(
    { ...source, macros: ["", "", "abcdef"] },
    bank,
    lights,
  );
  const check = (...ids) =>
    planMacros(
      selectRestore(parts, new Set(ids), bank, lights).macros,
      bank,
      ast,
      9,
      keys,
      true,
      codec,
    );
  assert.equal(check("macro:0", "macro:2").bytes.length, 9);
  assert.throws(() => check("macro:2"), /超出 6 字节/);
  assert.equal(check("macro:0").bytes.length, 3);
});
test("all 256 restore subsets only dispatch selected groups and acknowledge verified values", async () => {
  const ids = groups.flatMap((g) => g.items.map((i) => i.id));
  assert.equal(ids.length, 8);
  for (let mask = 0; mask < 256; mask++) {
    const s = select(...ids.filter((id, i) => mask & (1 << i)));
    const { events, marks, io } = harness();
    if (!mask) {
      await assert.rejects(executeRestore(s, io), /先选择/);
      assert.deepEqual(marks, []);
      assert.deepEqual(events, []);
      continue;
    }
    const p = await executeRestore(s, io);
    assert.deepEqual(events, [
      ...s.keys.map((k) => k.id),
      ...(s.macros ? [s.macros] : []),
      ...(s.lights ? [s.lights] : []),
    ]);
    assert.deepEqual(marks.at(-1), { stage: "完成", ...p });
    assert.equal(marks[0].verifiedKeys, 0);
    assert.equal(p.verifiedKeys, s.keys.length);
    assert.equal(p.verifiedSlots, s.slots.length);
    assert.equal(p.verifiedFields, s.fields.length);
    assert(validProgress(p));
  }
});
test("partial or failed readback cannot be reported as complete and stops later stages", async () => {
  for (const fault of ["keys", "macros", "lights"]) {
    const { io, events, marks } = harness({
      [fault]: async (_, done) => {
        done?.();
        throw Error("readback");
      },
    });
    await assert.rejects(executeRestore(whole, io), /readback/);
    const last = marks.at(-1);
    assert.equal(last.verifiedKeys, fault === "keys" ? 1 : 3);
    assert.equal(last.verifiedSlots, fault === "lights" ? 2 : 0);
    assert.equal(last.verifiedFields, 0);
    assert.notEqual(last.stage, "完成");
    assert.equal(
      events.length,
      fault === "keys" ? 0 : fault === "macros" ? 3 : 4,
    );
  }
  const { io, events } = harness({ keys: async () => {} });
  await assert.rejects(executeRestore(whole, io), /回读不完整/);
  assert.deepEqual(events, []);
});
test("device switches and checkpoint failures prevent subsequent writes", async () => {
  let active = true;
  const { io, events } = harness({
    active: () => active,
    checkpoint(stage) {
      if (stage === "宏") active = false;
    },
  });
  await assert.rejects(executeRestore(whole, io), /设备已切换/);
  assert.equal(events.length, 3);
  const blocked = harness({
    checkpoint() {
      throw Error("disk full");
    },
  });
  await assert.rejects(executeRestore(whole, blocked.io), /disk full/);
  assert.deepEqual(blocked.events, []);
  const disconnected = harness({ active: () => false });
  await assert.rejects(executeRestore(whole, disconnected.io), /切换/);
  assert.deepEqual(disconnected.marks, []);
});
test("interrupted checkpoint retains original snapshot, validates counters and detects silent storage loss", async () => {
  let stored = null,
    refuse = false;
  const db = snapshots(123, {
    getItem: () => stored,
    setItem: (_, s) => {
      if (!refuse) stored = s;
    },
  });
  const raw = JSON.stringify({
    vendorProductId: 123,
    created: new Date().toISOString(),
    layers: [],
  });
  const { io } = harness({
    checkpoint: (stage, p) => db.checkpoint(raw, stage, p),
    lights: async () => {
      throw Error("fail");
    },
  });
  await assert.rejects(executeRestore(whole, io), /fail/);
  const previous = db.recovery();
  assert.equal(previous.raw, raw);
  assert.equal(previous.stage, "灯光");
  assert.equal(progressText(previous.progress), "键位 3/3 · 宏 2/2 · 灯光 0/3");
  refuse = true;
  assert.throws(() => db.checkpoint(raw, "完成"), /保存失败/);
  refuse = false;
  assert.equal(db.checkpoint(raw + " ", "宏").raw, raw);
  for (const verifiedKeys of [-1, 4, 0.5, "3", null]) {
    stored = JSON.stringify({
      ...previous,
      progress: { ...previous.progress, verifiedKeys },
    });
    assert.throws(() => db.recovery(), /异常/);
  }
});
test("keeping the current layout resolves only a matching interrupted record and retains its restore point", () => {
  const raw = JSON.stringify({
    vendorProductId: 123,
    layers: [],
    created: "2026-12-16",
  });
  let stored = null;
  const db = snapshots(123, {
    getItem: () => stored,
    setItem: (_, s) => (stored = s),
    removeItem: () => (stored = null),
  });
  const interrupted = db.checkpoint(raw, "键位");
  const changed = db.checkpoint(raw, "宏");
  assert.throws(() => db.keep(interrupted), /记录已变化/);
  assert.throws(
    () => db.checkpoint(raw, "完成", undefined, interrupted),
    /保存失败/,
  );
  assert.deepEqual(db.recovery(), changed);
  assert.deepEqual(db.keep(changed), { raw, stage: "完成", accepted: true });
  assert.throws(() => db.keep(changed), /记录已变化/);
  assert.equal(db.checkpoint(raw + " ", "键位").raw, raw + " ");
  assert.throws(() => db.clearInvalid(), /已变化/);
  assert.equal(db.recovery().raw, raw + " ");
  stored = "{";
  db.clearInvalid();
  assert.equal(db.recovery(), null);
});
test("a failed storage read or a newly valid record cannot trigger removal", () => {
  const raw = JSON.stringify({
    vendorProductId: 123,
    layers: [],
    created: "2026-12-16",
  });
  const valid = JSON.stringify({ raw, stage: "宏" });
  let removed = false;
  const fake = { removeItem: () => (removed = true), setItem: () => {} };
  assert.throws(
    () =>
      snapshots(123, {
        ...fake,
        getItem() {
          throw Error("storage blocked");
        },
      }).clearInvalid(),
    /storage blocked/,
  );
  const values = ["bad", valid];
  assert.throws(
    () =>
      snapshots(123, { ...fake, getItem: () => values.shift() }).clearInvalid(),
    /记录已变化/,
  );
  assert.equal(removed, false);
});
