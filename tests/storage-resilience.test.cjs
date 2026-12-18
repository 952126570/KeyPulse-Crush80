const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  createPreferences,
  nextTheme,
} = require("../via-app/src/library/preferences.ts");
const {
  macroStatus,
  macroJournal,
} = require("../via-app/src/device/macro-journal.ts");
const { snapshots } = require("../via-app/src/components/panes/snapshots.ts");
const { library } = require("../via-app/src/components/panes/key-profiles.ts");
const { Store } = require("../via-app/src/shims/via-app-store.ts");
const { journal } = require("../via-app/src/library/local.ts");
const {
  commitImport,
  recoverImport,
  preview,
} = require("../via-app/src/library/archive.ts");
const device = { vendorProductId: 839864405, protocol: 11 };
const scene = { name: "星光", v: [5, 10, 3, 125, 200] };
const groups = [
  { key: "kp.mine", label: "灯光预设", items: [scene] },
  { key: "kp.rules", label: "应用联动", items: [{ exe: "code.exe", scene }] },
];
function memory(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    writes: [],
    getItem(k) {
      return data.get(k) ?? null;
    },
    setItem(k, v) {
      this.writes.push(k);
      data.set(k, v);
    },
    removeItem(k) {
      data.delete(k);
    },
  };
}
test("all three desktop themes persist, cycle and ignore unknown stored names", () => {
  const db = memory();
  let theme = "dark";
  for (const expected of ["light", "miku", "dark"]) {
    theme = nextTheme(theme);
    assert.equal(theme, expected);
    createPreferences(db).set("theme", theme);
    const reopened = createPreferences(db);
    reopened.refresh();
    assert.equal(reopened.get().theme, expected);
  }
  db.setItem("studio.theme", "constructor");
  const fallback = createPreferences(db);
  fallback.refresh();
  assert.equal(fallback.get().theme, "dark");
  assert.equal(db.getItem("studio.theme"), "constructor");
});
const denied = () => {
  throw new DOMException("denied", "SecurityError");
};
test("storage getter may throw before startup, no implicit empty database or fabricated macro recovery", () => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    get: denied,
    configurable: true,
  });
  try {
    const prefs = createPreferences();
    prefs.refresh();
    assert.equal(prefs.get().unavailable, true);
    assert.equal(prefs.get().recovery, null);
    const layouts = library(1, 11, 1, 2);
    assert.throws(() => layouts.read());
    const store = snapshots(1);
    assert.deepEqual(store.inspectRecovery(), {
      source: undefined,
      invalid: false,
      record: undefined,
    });
    assert.equal(store.read().source, undefined);
    assert.equal(macroStatus(device), "unavailable");
    assert.equal(macroStatus(null), "clear");
    assert.throws(() => macroJournal(device).source(), /无法读取/);
  } finally {
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else delete globalThis.localStorage;
  }
});
test("desktop always uses packaged definitions, reads the legacy boolean only, and keeps the cache intact", async () => {
  const saved = JSON.stringify({
    definitionIndex: { hash: "wrong" },
    definitions: { id: { v3: {} } },
    settings: {
      themeName: "constructor",
      macroEditor: { recordDelaysEnabled: true },
    },
  });
  const db = memory({ "via-app-store": saved });
  const prefs = createPreferences(db);
  prefs.refresh();
  assert.equal(prefs.get().delays, true);
  prefs.set("delays", false);
  assert.equal(db.getItem("via-app-store"), saved);
  const fresh = createPreferences(db);
  fresh.refresh();
  assert.equal(fresh.get().delays, false);
  assert.deepEqual(db.writes, ["studio.recordDelays"]);
  for (const value of [
    "{",
    "null",
    JSON.stringify({
      settings: { macroEditor: { recordDelaysEnabled: "yes" } },
    }),
  ]) {
    const trial = createPreferences(memory({ "via-app-store": value }));
    trial.refresh();
    assert.equal(trial.get().delays, false);
  }
  const defaults = { definitions: {}, settings: { themeName: "OLIVIA_DARK" } };
  global.localStorage = db;
  try {
    const cache = new Store(defaults, true);
    assert.deepEqual(cache.get("definitions"), {});
    assert.equal(cache.get("settings").themeName, "OLIVIA_DARK");
    cache.set("definitions", { id: 123 });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(db.getItem("via-app-store"), saved);
    assert.deepEqual(db.writes, ["studio.recordDelays"]);
  } finally {
    delete global.localStorage;
  }
});
test("preference retries keep only failed choices, respect untouched values and notify without stale snapshots", () => {
  const db = memory({
    "studio.theme": "light",
    "studio.keyLang": "en",
    "kp.mine": "[]",
  });
  const prefs = createPreferences(db);
  let changes = 0;
  const unsub = prefs.subscribe(() => changes++);
  const get = db.getItem,
    set = db.setItem;
  db.getItem = denied;
  db.setItem = denied;
  prefs.refresh();
  const base = prefs.get();
  prefs.set("language", "zh");
  prefs.set("delays", true);
  assert.equal(base.unsaved, false);
  assert.equal(prefs.get().unsaved, true);
  assert.equal(prefs.get().delays, true);
  db.getItem = get;
  db.setItem = function (k, v) {
    if (!k.includes("recordDelays")) set.call(this, k, v);
  };
  prefs.refresh();
  assert.equal(prefs.get().theme, "light");
  assert.equal(prefs.get().unsaved, true);
  assert.equal(prefs.get().unavailable, false);
  db.setItem = set;
  db.data.set("studio.keyLang", "en");
  prefs.refresh();
  assert.equal(prefs.get().language, "en");
  assert.equal(prefs.get().unsaved, false);
  assert.deepEqual(db.writes, ["studio.keyLang", "studio.recordDelays"]);
  assert.equal(changes, 5);
  unsub();
  prefs.refresh();
  assert.equal(changes, 5);
});
test("silent profile and automatic backup failures are detected, and pending imports lock only user lists", () => {
  const db = memory(),
    layouts = library(1, 11, 1, 2, db);
  const set = db.setItem;
  db.setItem = () => {};
  for (const auto of [false, true])
    assert.throws(() => layouts.save("test", [[4, 5]], auto), /无法确认/);
  db.setItem = set;
  db.setItem(journal, "broken");
  assert.throws(() => layouts.save("test", [[4, 5]]), /导入/);
  assert.throws(
    () => snapshots(1, db).change({ items: [] }, { kind: "repair" }),
    /导入/,
  );
  layouts.save("test", [[4, 5]], true);
  assert.equal(layouts.read(true).length, 1);
  const prefs = createPreferences(db);
  prefs.refresh();
  assert.equal(prefs.get().recovery, "failed");
  assert.equal(db.getItem(journal), "broken");
});
test("rollback only clears its marker after verifying all rows, with explicit retry after silent refusal", () => {
  const db = memory();
  const plan = preview(groups, db);
  db.setItem(journal, JSON.stringify(plan));
  for (const p of plan) db.setItem(p.key, p.after);
  const remove = db.removeItem;
  db.removeItem = () => {};
  const prefs = createPreferences(db);
  prefs.refresh();
  assert.equal(prefs.get().recovery, "failed");
  assert.ok(db.getItem(journal));
  db.removeItem = remove;
  prefs.refresh();
  assert.equal(prefs.get().recovery, "restored");
  assert.equal(db.data.size, 0);
});
test("ignored journal creation, group writes and journal removal never report a successful import", () => {
  for (const ignore of [journal, "kp.mine", "kp.rules", "cleanup"]) {
    const db = memory();
    const set = db.setItem;
    db.setItem = function (k, v) {
      if (k !== ignore) set.call(this, k, v);
    };
    if (ignore === "cleanup")
      db.removeItem = function (k) {
        if (k !== journal) this.data.delete(k);
      };
    assert.throws(() => commitImport(preview(groups, db), db));
    assert.equal(db.getItem("kp.mine"), null);
    assert.equal(db.getItem("kp.rules"), null);
    if (ignore === "cleanup") assert.ok(db.getItem(journal));
    else assert.equal(db.data.size, 0);
  }
  const db = memory();
  db.setItem = () => {};
  assert.throws(
    () => commitImport(preview(groups.slice(0, 1), db), db),
    /原有资料已保留/,
  );
});
test("rollback rechecks each target after validation and keeps newer user data intact", () => {
  const db = memory();
  const plan = preview(groups, db);
  const record = JSON.stringify(plan);
  db.setItem(journal, record);
  for (const p of plan) db.setItem(p.key, p.after);
  const get = db.getItem;
  let reads = 0;
  db.getItem = function (k) {
    if (k === "kp.rules" && ++reads === 2) this.data.set(k, "[]");
    return get.call(this, k);
  };
  assert.throws(() => recoverImport(db));
  assert.equal(db.getItem("kp.rules"), "[]");
  assert.equal(db.getItem(journal), record);
});
test("corrupt recovery cleanup is bound to the inspected bytes and never offered on I/O failure", () => {
  const db = memory({ "kp.recovery.1": "{" });
  const list = snapshots(1, db);
  const initial = list.inspectRecovery();
  assert.equal(initial.invalid, true);
  db.setItem("kp.recovery.1", "[");
  assert.throws(() => list.clearInvalid(initial.source), /变化/);
  assert.equal(db.getItem("kp.recovery.1"), "[");
  db.getItem = denied;
  assert.equal(list.inspectRecovery().invalid, false);
});
test("macro recovery cannot delete a different journal or write after the pending record changes during preflight", async () => {
  const db = memory(),
    j = macroJournal(device, db);
  const key = "kp.macroPending.v1.839864405.11";
  const before = { count: 1, size: 3, bytes: [65, 0] },
    original = JSON.stringify({ key, before });
  db.setItem(key, original);
  let writes = 0;
  const io = {
    active: () => true,
    read: async () => {
      db.setItem(key, "new");
      return { ...before, bytes: [66, 0, 0] };
    },
    write: async () => writes++,
  };
  await assert.rejects(j.restore(io, before), /变化/);
  assert.equal(writes, 0);
  assert.throws(() => j.clear(original), /变化/);
  assert.equal(db.getItem(key), "new");
  db.removeItem = () => {};
  assert.throws(() => j.clear("new"), /未能清除/);
});
test("deleting a stale or duplicate profile cannot erase a newer layout with the same name", () => {
  const db = memory(),
    layouts = library(1, 11, 1, 2, db);
  layouts.save("工作", [[1, 2]]);
  const [selected] = layouts.read();
  const other = { ...selected, layout: [[3, 4]] };
  for (const list of [[other], [selected, other]]) {
    db.setItem("kp.layouts.1.11.1.2", JSON.stringify(list));
    assert.throws(() => layouts.remove("工作", selected), /变化/);
    assert.deepEqual(layouts.read(), list);
  }
});
test("a replaced macro journal is preserved after a keyboard write has been verified", async () => {
  const db = memory(),
    j = macroJournal(device, db);
  const key = "kp.macroPending.v1.839864405.11";
  const before = { count: 1, size: 3, bytes: [65, 0] };
  let writes = 0;
  const io = {
    active: () => true,
    read: async () => ({ ...before, bytes: [writes ? 66 : 65, 0, 0] }),
    write: async () => {
      writes++;
      db.setItem(key, "newer");
    },
  };
  await assert.rejects(j.save(io, before, [66, 0]), /变化/);
  assert.equal(writes, 1);
  assert.equal(db.getItem(key), "newer");
});
