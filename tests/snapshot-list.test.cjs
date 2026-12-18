const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  snapshotList,
  viaSnapshot,
  validTitle,
  cleanSnapshot,
} = require("../via-app/src/library/snapshot.ts");
const id = 839864405;
const snap = (i, extra = {}) =>
  JSON.stringify({
    schemaVersion: 1,
    name: "Crush 80",
    vendorProductId: id,
    created: new Date(i * 1000).toISOString(),
    layers: [Array(128).fill("KC_SPACE")],
    macros: ["private", ""],
    lighting: [3, 7, 1, 0, 240],
    encoders: [],
    ...extra,
  });
function make(count = 0) {
  const items = Array.from({ length: count }, (_, i) => snap(i));
  const storage = {
    value: JSON.stringify(items),
    writes: 0,
    getItem() {
      return this.value;
    },
    setItem(_, v) {
      this.writes++;
      this.value = v;
    },
  };
  return { storage, items, db: snapshotList(id, storage) };
}
const add = { kind: "add", raw: snap(100), title: "  游戏  ", pinned: false };
test("full lists never evict implicitly and only the specified unpinned slot can be replaced", () => {
  for (let target = 0; target < 8; target++) {
    const { db, storage, items } = make(8);
    const archive = db.read();
    for (const replace of [undefined, -1, 8, 0.25, null, "1"])
      assert.throws(() => db.change(archive, { ...add, replace }));
    assert.equal(storage.writes, 0);
    const result = db.change(archive, { ...add, replace: target });
    assert.equal(JSON.parse(result.items[0]).snapshotTitle, "游戏");
    assert.deepEqual(
      result.items.slice(1),
      items.filter((_, i) => i !== target),
    );
    assert.deepEqual(db.read(), result);
    assert.equal(storage.writes, 1);
  }
  const { db, storage } = make(7);
  assert.throws(() => db.change(db.read(), { ...add, replace: 2 }), /无需替换/);
  assert.equal(storage.writes, 0);
});
test("pin protects against deletion and replacement, including full lists with every slot pinned", () => {
  const { db, items } = make(8);
  let state = db.read();
  for (let index = 0; index < 8; index++)
    state = db.change(state, {
      kind: "edit",
      index,
      title: "我的方案 " + index,
      pinned: true,
    });
  for (let index = 0; index < 8; index++) {
    assert.throws(() => db.change(state, { kind: "delete", index }), /置顶/);
    assert.throws(() => db.change(state, { ...add, replace: index }), /置顶/);
    assert.deepEqual(
      JSON.parse(viaSnapshot(state.items[index])),
      JSON.parse(items[index]),
    );
  }
  state = db.change(state, {
    kind: "edit",
    index: 3,
    title: "",
    pinned: false,
  });
  assert.equal(state.items[3], items[3]);
  state = db.change(state, { kind: "delete", index: 3 });
  assert.deepEqual(
    state.items.map((item) => JSON.parse(viaSnapshot(item))),
    items.filter((_, i) => i !== 3).map((item) => JSON.parse(item)),
  );
});
test("editing a legacy snapshot preserves unknown local fields, VIA files omit private labels and normalize old format", () => {
  const { db, storage } = make();
  const legacy = snap(1, {
    schemaVersion: undefined,
    other: "private local field",
  });
  storage.value = JSON.stringify([legacy]);
  const [saved] = db.change(db.read(), {
    kind: "edit",
    index: 0,
    title: "⌨️ 工作 🐱",
    pinned: true,
  }).items;
  assert.equal(JSON.parse(saved).other, "private local field");
  assert.deepEqual(JSON.parse(viaSnapshot(saved)), JSON.parse(snap(1)));
  assert.equal(JSON.parse(saved).snapshotTitle, "⌨️ 工作 🐱");
  assert.equal(validTitle("你".repeat(32)), true);
  for (const snapshotTitle of [
    "",
    "a\n",
    " x",
    42,
    null,
    "a\u202eb",
    "a\ud800",
    "x".repeat(33),
  ])
    assert.throws(() => cleanSnapshot(snap(1, { snapshotTitle }), id));
  for (const extra of [
    { pinned: 1 },
    { vendorProductId: 839864456 },
    { layers: [[]] },
    { schemaVersion: 2 },
    { lighting: [-1] },
  ])
    assert.throws(() => db.change(db.read(), { ...add, raw: snap(4, extra) }));
  assert.equal(storage.writes, 1);
});
test("stale edits, a change during confirmation, and inaccessible storage never replace live records", () => {
  const { db, storage } = make(2);
  const prior = db.read();
  storage.value = JSON.stringify([snap(4)]);
  for (const change of [
    add,
    { kind: "delete", index: 1 },
    { kind: "edit", index: 0, title: "", pinned: false },
    { kind: "repair" },
  ])
    assert.throws(() => db.change(prior, change), /变化/);
  const current = db.read();
  let reads = 0;
  storage.getItem = () => (++reads === 1 ? current.source : "[]");
  assert.throws(() => db.change(current, add), /变化/);
  storage.getItem = () => {
    throw Error("denied");
  };
  assert.equal(db.read().source, undefined);
  assert.throws(() => db.change(db.read(), { kind: "repair" }), /无法读取/);
  assert.equal(storage.writes, 0);
});
test("quota errors and silent storage failures do not report a successful save", () => {
  const { db, storage } = make(8);
  const prior = db.read();
  storage.setItem = () => {
    throw Error("quota");
  };
  assert.throws(() => db.change(prior, { ...add, replace: 3 }), /quota/);
  storage.setItem = () => {};
  assert.throws(() => db.change(prior, { ...add, replace: 3 }), /确认保存/);
  assert.deepEqual(prior, db.read());
});
test("legacy lists over capacity remain fully visible and deletions never trim valid siblings", () => {
  const { db, items, storage } = make(10);
  assert.deepEqual(db.read().items, items);
  assert.throws(() => db.change(db.read(), add), /上限/);
  assert.equal(storage.writes, 0);
  assert.deepEqual(
    db.change(db.read(), { kind: "delete", index: 8 }).items,
    items.filter((_, i) => i !== 8),
  );
});
