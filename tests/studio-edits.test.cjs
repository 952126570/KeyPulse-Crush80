const test = require("node:test");
const assert = require("node:assert/strict");
const {
  editPhysical,
  comboSide,
  macroNames,
} = require("../via-app/src/components/panes/studio-edits");
const { macroSteps, editStep } = require("../via-app/src/device/macro-plan");
test("physical edits leave reserved matrix words and original layer untouched", () => {
  const src = [7, 65535, 8, 9],
    pos = [0, 2, 3];
  const change = (from, target, copy = false) =>
    editPhysical(src, pos, { from, target, copy });
  assert.deepEqual(change({ key: 1 }, 0), [8, 65535, 7, 9]);
  assert.deepEqual(change({ key: 1 }, 0, true), [8, 65535, 8, 9]);
  assert.deepEqual(change({ code: 0 }, 2), [7, 65535, 8, 0]);
  assert.deepEqual(
    editPhysical(src, pos, { paste: [3, 2, 1] }),
    [3, 65535, 2, 1],
  );
  assert.deepEqual(src, [7, 65535, 8, 9]);
  for (const invalid of [
    () => change({ key: 3 }, 1),
    () => change({ code: 65536 }, 0),
    () => change({ code: 1 }, -1),
    () => editPhysical(src, [0, 0], { paste: [1, 2] }),
    () => editPhysical(src, pos, { paste: [1] }),
  ])
    assert.throws(invalid);
});
test("combo sides and macro reordering preserve VIA semantics", () => {
  assert.equal(comboSide(["ControlRight", "AltRight"]), true);
  assert.equal(comboSide(["ShiftLeft"]), false);
  assert.throws(() => comboSide(["ControlLeft", "AltRight"]));
  const steps = macroSteps("x{KC_B}{100}");
  assert.deepEqual(editStep(steps, 0, "move", "2"), {
    text: "{KC_B}{100}x",
    index: 2,
  });
  assert.throws(() => editStep(steps, 0, "move", "99"));
  assert.throws(() => editStep(macroSteps("{KC_B}x\\"), 0, "move", "1"));
});
test("local slot labels are bounded and isolated by product and protocol", () => {
  const data = new Map();
  global.localStorage = {
    getItem: (k) => data.get(k),
    setItem: (k, v) => data.set(k, v),
  };
  try {
    macroNames(1, 11).set(4, " 复制 ");
    assert.equal(macroNames(1, 11).read()[4], "复制");
    assert.deepEqual(macroNames(2, 11).read(), []);
    assert.deepEqual(macroNames(1, 12).read(), []);
    assert.throws(() => macroNames(1, 11).set(-1, "x"));
  } finally {
    delete global.localStorage;
  }
});
