const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  readShelf,
  changeShelf,
  activeRules,
  sameScene,
  limit,
} = require("../via-app/src/library/lighting-store.ts");
const {
  inventory,
  serialize,
  parseLibrary,
  preview,
  commitImport,
} = require("../via-app/src/library/archive.ts");
const mine = "kp.mine",
  rules = "kp.rules";
const first = { name: "日间", v: [9, 6, 2, 10, 165] },
  second = { name: "晚间", v: [3, 7, 1, 40, 255] },
  soft = { name: "音频", v: [3, 6, 3, 76, 200], program: 10 };
const live = { exe: "editor.exe", scene: first },
  paused = { exe: "music.exe", pausedScene: second, enabled: false };
function setup(a = [first, second, soft], b = [live, paused]) {
  const values = new Map([
    [mine, JSON.stringify(a)],
    [rules, JSON.stringify(b)],
  ]);
  return {
    values,
    get length() {
      return values.size;
    },
    key(i) {
      return Array.from(values.keys())[i];
    },
    getItem: (k) => values.get(k) ?? null,
    setItem: (k, t) => values.set(k, t),
    removeItem: (k) => values.delete(k),
    read: (key) => JSON.parse(values.get(key)),
  };
}
test("import while lighting is mounted invalidates earlier edits and never loses a new preset", () => {
  const db = setup([first], []),
    previous = readShelf(mine, db);
  const incoming = parseLibrary(serialize(inventory(setup()).groups));
  commitImport(preview(incoming, db), db);
  const original = new Map(db.values);
  for (const edit of [
    { kind: "save", scene: second },
    { kind: "remove", index: 0 },
    { kind: "save", index: 0, scene: soft },
  ])
    assert.throws(() => changeShelf(previous, edit, db), /变化/);
  assert.deepEqual(db.values, original);
  const fresh = readShelf(mine, db);
  changeShelf(fresh, { kind: "save", scene: { ...first, name: "读书" } }, db);
  assert.deepEqual(
    db.read(mine).map((s) => s.name),
    ["读书", "日间", "晚间", "音频"],
  );
});
test("rename, replacement and removal keep independent rule copies and unrelated metadata", () => {
  const other = { ...second, legacy: "keep me" };
  const db = setup([first, other]);
  const links = db.getItem(rules);
  const replace = (scene) =>
    changeShelf(readShelf(mine, db), { kind: "save", index: 0, scene }, db);
  replace({ ...first, name: "早上" });
  assert.deepEqual(db.read(mine)[0].v, first.v);
  replace(soft);
  assert.deepEqual(db.read(mine), [soft, other]);
  assert(!sameScene(soft, { ...soft, program: 0 }));
  changeShelf(readShelf(mine, db), { kind: "remove", index: 0 }, db);
  assert.deepEqual(db.read(mine), [other]);
  assert.equal(db.getItem(rules), links);
});
test("partial presets and duplicate names require an explicit repair and preserve the first valid sibling", () => {
  const db = setup([
    null,
    first,
    { ...second, name: first.name },
    soft,
    {},
    false,
  ]);
  const before = db.getItem(mine);
  const state = readShelf(mine, db);
  assert.equal(state.issue, "partial");
  assert.equal(state.skipped, 4);
  assert.throws(
    () => changeShelf(state, { kind: "save", scene: second }, db),
    /异常/,
  );
  assert.throws(
    () => changeShelf(state, { kind: "remove", index: 1 }, db),
    /异常/,
  );
  assert.equal(db.getItem(mine), before);
  changeShelf(state, { kind: "repair" }, db);
  assert.deepEqual(db.read(mine), [first, soft]);
  assert.throws(() => changeShelf(state, { kind: "repair" }, db), /变化/);
  assert.throws(
    () => changeShelf(readShelf(mine, db), { kind: "repair" }, db),
    /没有/,
  );
});
test("invalid, missing, and inaccessible shelves are distinct and inaccessible data is never reset", () => {
  const db = setup();
  db.setItem(mine, "{");
  const bad = readShelf(mine, db);
  assert.equal(bad.issue, "invalid");
  assert.throws(
    () => changeShelf(bad, { kind: "save", scene: first }, db),
    /异常/,
  );
  assert.equal(db.getItem(mine), "{");
  changeShelf(bad, { kind: "repair" }, db);
  assert.deepEqual(db.read(mine), []);
  db.removeItem(mine);
  assert.equal(readShelf(mine, db).issue, null);
  const denied = readShelf(mine, {
    getItem() {
      throw Error("denied");
    },
  });
  assert.equal(denied.issue, "unavailable");
  assert.throws(() => changeShelf(denied, { kind: "repair" }, db), /无法读取/);
  assert.equal(db.getItem(mine), null);
});
test("editing an imported rule never enables it, aliases by executable are rejected, and only built-in modes are eligible", () => {
  const db = setup(),
    presets = readShelf(mine, db);
  const set = (index, exe, preset) =>
    changeShelf(
      readShelf(rules, db),
      { kind: "assign", index, exe, preset, presets },
      db,
    );
  set(1, "  MUSIC.EXE ", 0);
  assert.deepEqual(db.read(rules)[1], { ...paused, pausedScene: first });
  assert.deepEqual(
    activeRules(readShelf(rules, db)).map((x) => x.exe),
    [live.exe],
  );
  assert.throws(() => set(1, "EDITOR.exe", 1), /已有/);
  assert.throws(() => set(undefined, "MUSIC.exe", 1), /已有/);
  for (const [exe, index] of [
    ["x.exe", 2],
    ["x.exe", -1],
    ["x.exe", 1.1],
    ["x.exe", 5],
    ["C:\\path.exe", 0],
    ["x.exe\n.exe", 0],
    ["a\u202e.exe", 0],
  ])
    assert.throws(() => set(undefined, exe, index));
  set(undefined, "GAME.exe", 1);
  assert.deepEqual(db.read(rules)[0], { exe: "game.exe", scene: second });
  changeShelf(
    readShelf(rules, db),
    { kind: "toggle", index: 2, enabled: true },
    db,
  );
  assert.deepEqual(db.read(rules)[2], { exe: paused.exe, scene: first });
  changeShelf(
    readShelf(rules, db),
    { kind: "toggle", index: 2, enabled: false },
    db,
  );
  assert(!db.read(rules)[2].scene);
  changeShelf(readShelf(rules, db), { kind: "remove", index: 2 }, db);
  assert.equal(db.read(rules).length, 2);
});
test("an ambiguous rule list cannot drive the monitor and recovery cannot silently activate rules", () => {
  const db = setup(
    [],
    [live, { ...live, exe: "EDITOR.EXE", scene: second }, null, paused],
  );
  const state = readShelf(rules, db);
  assert.deepEqual(activeRules(state), []);
  assert.equal(state.skipped, 2);
  assert.throws(
    () => changeShelf(state, { kind: "toggle", index: 0, enabled: true }, db),
    /异常/,
  );
  changeShelf(state, { kind: "repair" }, db);
  assert.deepEqual(db.read(rules), [
    { exe: live.exe, pausedScene: first, enabled: false },
    paused,
  ]);
  assert.deepEqual(activeRules(readShelf(rules, db)), []);
  assert.deepEqual(inventory(db).damaged, []);
});
test("changed preset selection, interrupted library imports, quota, index errors and lost writes cannot report success", () => {
  const db = setup();
  const state = readShelf(rules, db),
    presets = readShelf(mine, db);
  const before = db.getItem(rules);
  db.setItem(mine, "[]");
  assert.throws(
    () =>
      changeShelf(
        state,
        { kind: "assign", index: 0, exe: live.exe, presets, preset: 0 },
        db,
      ),
    /变化/,
  );
  const remove = () => changeShelf(state, { kind: "remove", index: 0 }, db);
  db.setItem("kp.library.rollback.v1", "bad");
  assert.throws(remove, /导入/);
  db.removeItem("kp.library.rollback.v1");
  for (const index of [-1, 1.3, 2, NaN])
    assert.throws(() => changeShelf(state, { kind: "remove", index }, db));
  db.setItem = () => {
    throw Error("quota");
  };
  assert.throws(remove, /quota/);
  db.setItem = () => {};
  assert.throws(remove, /确认保存/);
  assert.equal(db.getItem(rules), before);
});
test("invalid presets and full lists reject insertion without implicit eviction, overflow allows targeted deletion", () => {
  const db = setup();
  const original = db.getItem(mine);
  for (const scene of [
    { ...first, name: " " },
    { ...first, name: "01234567891234567" },
    { ...first, name: "a\u202e" },
    { ...first, name: "b", program: 12 },
    { ...first, name: "b", v: [9, 99, 1, 2, 3] },
    second,
  ])
    assert.throws(() =>
      changeShelf(readShelf(mine, db), { kind: "save", scene }, db),
    );
  assert.equal(db.getItem(mine), original);
  const all = Array.from({ length: limit }, (_, i) => ({
    ...first,
    name: `S${i}`,
  }));
  db.setItem(mine, JSON.stringify(all));
  assert.throws(
    () => changeShelf(readShelf(mine, db), { kind: "save", scene: first }, db),
    /上限/,
  );
  db.setItem(mine, JSON.stringify([...all, first]));
  const large = readShelf(mine, db);
  assert.equal(large.issue, "overflow");
  changeShelf(large, { kind: "remove", index: limit }, db);
  assert.deepEqual(db.read(mine), all);
});
