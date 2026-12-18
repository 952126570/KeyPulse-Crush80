const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createDrafts,
  compareDraft,
} = require("../via-app/src/device/drafts.ts");
const { writeChanges } = require("../via-app/src/device/keymap.ts");
const usb = { vendorProductId: 839864405, protocol: 11 };
const receiver = { vendorProductId: 839864456, protocol: 11 };
const changes = [0, 1, 2].map((col) => ({
  row: 0,
  col,
  layer: 0,
  name: "ABC"[col],
  from: 4 + col,
  to: 10 + col,
  id: `0:0:${col}`,
}));
const draft = { rows: 1, cols: 3, layers: 1, changes };
const layers = (keymap) => [{ keymap, isLoaded: true }];
test("draft protection survives unmount, aggregates transports and exposes no text to the host", () => {
  const events = [];
  const d = createDrafts((...event) => events.push(event));
  d.keys.put(usb, draft);
  d.macro.put(usb, {
    index: 5,
    text: "private",
    before: "",
    sequence: [[1, "KC_A"]],
  });
  d.keys.put(receiver, draft);
  assert.equal(d.macro.get(receiver), undefined);
  assert.equal(d.keys.get({ ...usb, protocol: 12 }), undefined);
  assert.equal(d.keys.get({ ...usb, path: "different path" }), draft);
  assert.equal(d.macro.get({ ...usb }).index, 5);
  d.keys.put(usb);
  assert(d.keys.any());
  assert.deepEqual(events, [
    ["keys", true],
    ["macro", true],
  ]);
  d.macro.put(usb);
  d.keys.put(receiver);
  assert.deepEqual(events, [
    ["keys", true],
    ["macro", true],
    ["macro", false],
    ["keys", false],
  ]);
  assert.equal(createDrafts(assert.fail).keys.get(usb), undefined);
});
test("reconnect compares each edit, skips already applied keys and names conflicts without mutating the original", () => {
  const result = compareDraft(draft, layers([10, 5, 20]), 1, 3);
  assert.equal(result.applied, 1);
  assert.deepEqual(result.conflicts, ["L0 · C"]);
  assert.deepEqual(
    result.edits.map(({ from, to }) => [from, to]),
    [
      [5, 11],
      [20, 12],
    ],
  );
  assert.equal(draft.changes[2].from, 6);
  assert.deepEqual(compareDraft(draft, layers([10, 11, 12]), 1, 3), {
    edits: [],
    applied: 3,
    conflicts: [],
  });
});
test("reconnect rejects partial, corrupted and incompatible matrices", () => {
  for (const input of [
    [],
    layers([4]),
    layers([4, -1, 5]),
    layers([4, , 5]),
    [{ keymap: [4, 5, 6], isLoaded: false }],
  ])
    assert.equal(compareDraft(draft, input, 1, 3), null);
  assert.equal(compareDraft(draft, layers([4, 5, 6]), 3, 1), null);
});
test("resumed changes still require live preflight and reject a second outside edit", async () => {
  const result = compareDraft(draft, layers([10, 11, 30]), 1, 3);
  await assert.rejects(
    writeChanges(
      { getKey: async () => 31, setKey: assert.fail },
      result.edits,
      () => true,
      assert.fail,
    ),
    /其他程序/,
  );
});
