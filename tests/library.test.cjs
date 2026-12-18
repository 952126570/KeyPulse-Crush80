const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  inventory,
  serialize,
  parseLibrary,
  preview,
  commitImport,
  recoverImport,
} = require("../via-app/src/library/archive.ts");
const {
  encryptLibrary,
  decryptLibrary,
  maxFile,
} = require("../via-app/src/library/crypto.ts");
const journal = "kp.library.rollback.v1",
  usb = "kp.layouts.839864405.11.4.128",
  radio = "kp.layouts.839864456.11.4.128",
  snaps = "studio.backups.839864405";
const scene = { name: "雾霭", v: [5, 6, 2, 173, 201] },
  rule = { exe: "code.exe", scene };
const profile = {
  name: "工作",
  time: 1712600000000,
  layout: Array.from({ length: 4 }, () => Array(128).fill(4)),
};
const snapshot = (i) =>
  JSON.stringify({
    vendorProductId: 839864405,
    layers: [Array(128).fill("KC_A")],
    macros: ["private typing"],
    lighting: scene.v,
    created: new Date(i).toISOString(),
  });
function store(data = {}) {
  const values = new Map(
    Object.entries(data).map(([k, v]) => [k, JSON.stringify(v)]),
  );
  return {
    values,
    get length() {
      return values.size;
    },
    key: (i) => [...values.keys()][i],
    getItem: (k) => values.get(k) ?? null,
    setItem(k, v) {
      if (this.fail === k) throw Error("quota");
      values.set(k, v);
    },
    removeItem: (k) => values.delete(k),
  };
}
const all = {
  "kp.mine": [scene, { ...scene, name: "光影", program: 11 }],
  "kp.rules": [rule],
  [usb]: [profile],
  [radio]: [profile],
  [snaps]: [snapshot(1)],
};
const groups = inventory(store(all)).groups;
test("library captures all four categories, keeps USB and receiver separate and excludes recovery, caches and unknown fields", () => {
  const source = store({
    ...all,
    "kp.recovery.839864405": { raw: "private recovery" },
    [usb + ".auto"]: [profile],
    "kp.macroPending.v1.839864405.11": {},
    "via-app-store": {},
    "studio.theme": "light",
    "kp.rules": [{ ...rule, path: "secret directory" }],
  });
  const text = serialize(inventory(source).groups);
  assert.equal(groups.length, 5);
  assert.deepEqual(parseLibrary(text), groups);
  assert.doesNotMatch(
    text,
    /\.auto|secret directory|private recovery|macroPending|via-app-store|studio.theme/,
  );
  const target = store();
  const plan = preview(groups, target);
  assert.equal(target.length, 0);
  commitImport(plan, target);
  assert.equal(target.length, 5);
  assert.equal(JSON.parse(target.getItem("kp.rules"))[0].enabled, false);
  assert.equal(JSON.parse(target.getItem("kp.mine"))[1].program, 11);
  assert.ok(preview(groups, target).every((p) => p.added === 0));
});
test("encrypted archives are randomized, round-trip Chinese text and reject tampering, malformed files and incorrect passwords", async () => {
  const password = "雾霭 2026 资料迁移",
    text = serialize(groups);
  const first = await encryptLibrary(text, password),
    second = await encryptLibrary(text, password);
  assert.notEqual(first, second);
  assert(!first.includes(password));
  assert.doesNotMatch(first, /code\.exe|雾霭|private typing/);
  assert.equal(await decryptLibrary(first, password), text);
  await assert.rejects(decryptLibrary(first, "not-the-password"), /密码不正确/);
  await assert.rejects(
    decryptLibrary(
      first.slice(0, 80) + (first[80] === "Z" ? "A" : "Z") + first.slice(81),
      password,
    ),
    /已损坏/,
  );
  await assert.rejects(
    decryptLibrary("KeyPulse-Library-1." + "A".repeat(maxFile), password),
  );
  await assert.rejects(decryptLibrary("KeyPulse-Library-1.bad", password));
  await assert.rejects(encryptLibrary(text, "short"));
});
test("merging keeps existing names and rules, skips full snapshot lists, and is idempotent after renaming", () => {
  const old = { ...scene, v: [1, 3, 4, 5, 6] };
  const db = store({
    "kp.mine": [old],
    "kp.rules": [{ exe: "CODE.EXE", scene: old }],
    [snaps]: Array.from({ length: 8 }, (_, i) => snapshot(i + 2)),
  });
  const before = [db.getItem(snaps), db.getItem("kp.rules")];
  const plan = preview(groups, db);
  assert.equal(plan.find((p) => p.key === "kp.rules").conflicts, 1);
  assert.equal(plan.find((p) => p.key === snaps).full, 1);
  assert.equal(plan.find((p) => p.key === "kp.mine").renamed, 1);
  commitImport(plan, db);
  assert.deepEqual([db.getItem(snaps), db.getItem("kp.rules")], before);
  assert.deepEqual(
    JSON.parse(db.getItem("kp.mine")).map((x) => x.name),
    ["雾霭", "雾霭 (2)", "光影"],
  );
  assert.ok(preview(groups, db).every((p) => p.added === 0));
});
test("preview rejects unsupported destinations or invalid shapes before changes", () => {
  const bad = [
    ["kp.mine", [{ ...scene, program: 12 }]],
    ["kp.rules", [{ ...rule, exe: "C:\\temp\\a.exe" }]],
    ["kp.rules", [{ ...rule, scene: { ...scene, program: 1 } }]],
    ["kp.mine", [{ ...scene, v: [99, 1, 1, 1, 1] }]],
    [usb, [{ ...profile, layout: [[1]] }]],
    [radio, [{ ...profile, time: -1 }]],
    [snaps, [snapshot(1).replace("839864405", "839864456")]],
    ["kp.layouts.839864409.11.4.128", [profile]],
    ["kp.recovery.839864405", [snapshot(0)]],
    ["kp.macroPending.v1.839864405.11", [{}]],
    ["__proto__", [{}]],
  ];
  for (const [key, items] of bad)
    assert.throws(
      () =>
        parseLibrary(JSON.stringify({ version: 1, groups: [{ key, items }] })),
      /无法识别/,
    );
  assert.throws(() => parseLibrary(serialize([groups[0], groups[0]])));
  const db = store(all);
  db.setItem("kp.mine", "{");
  assert.deepEqual(inventory(db).damaged, ["灯光预设"]);
  assert.throws(() => preview(groups, db), /异常/);
  assert.equal(db.getItem("kp.mine"), "{");
});
test("stale plans and quota exhaustion fail without changing original lists or pending macro records", () => {
  const db = store({
    "kp.macroPending.v1.839864405.11": { key: "never touch" },
  });
  const plan = preview(groups, db);
  db.setItem(usb, "[]");
  assert.throws(() => commitImport(plan, db), /已变化/);
  for (const key of [journal, ...groups.map((g) => g.key)]) {
    const trial = store({
      "kp.mine": [{ ...scene, name: "新建" }],
      "kp.macroPending.v1.839864405.11": { key: "never touch" },
    });
    const old = new Map(trial.values);
    trial.fail = key;
    assert.throws(
      () => commitImport(preview(groups, trial), trial),
      /原有资料已保留/,
    );
    assert.deepEqual(trial.values, old);
  }
});
test("interrupted import rolls back only a verified append and never clobbers later edits", () => {
  const db = store({ "kp.mine": [{ ...scene, name: "此前" }] });
  const original = new Map(db.values);
  const groupsPlan = preview(groups, db);
  db.setItem(journal, JSON.stringify(groupsPlan));
  for (const p of groupsPlan.slice(0, 3)) db.setItem(p.key, p.after);
  assert.equal(recoverImport(db), true);
  assert.deepEqual(db.values, original);
  assert.equal(recoverImport(db), false);
  db.setItem(journal, JSON.stringify(groupsPlan));
  db.setItem(usb, "[]");
  const keys = new Map(db.values);
  assert.throws(() => recoverImport(db));
  assert.deepEqual(db.values, keys);
  db.setItem(
    journal,
    JSON.stringify([{ key: "studio.theme", before: null, after: "dark" }]),
  );
  assert.throws(() => recoverImport(db));
});
test("definition-cache persistence errors do not erase or replace personal data", async () => {
  const { Store } = require("../via-app/src/shims/via-app-store.ts");
  const db = store(all);
  const original = new Map(db.values);
  const set = db.setItem.bind(db);
  let count = 0;
  db.setItem = (key, value) => {
    count++;
    if (JSON.parse(value).definitions) throw Error("full");
    set(key, value);
  };
  global.localStorage = db;
  try {
    db.values.set("via-app-store", "{");
    const cache = new Store({ settings: { theme: "dark" }, definitions: {} });
    cache.set("definitions", { abc: 1 });
    cache.set("settings", { theme: "light" });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(count, 2);
    assert.deepEqual(JSON.parse(db.getItem("via-app-store")), {
      settings: { theme: "light" },
    });
    db.removeItem("via-app-store");
    assert.deepEqual(db.values, original);
    assert.deepEqual(cache.get("definitions"), { abc: 1 });
  } finally {
    delete global.localStorage;
  }
});

test("paused rules cannot be matched by pre-0.11 clients and restore only on an explicit toggle", () => {
  const { storeRule, loadRule } = require("../via-app/src/library/archive.ts");
  const dest = store();
  commitImport(preview(groups, dest), dest);
  const imported = JSON.parse(dest.getItem("kp.rules"))[0];
  assert(!imported.scene?.v);
  const r = loadRule(imported);
  assert.equal(r.enabled, false);
  assert.deepEqual(r.scene, scene);
  assert.deepEqual(storeRule({ ...r, enabled: true }), rule);
  const identical = store({ [usb]: [{ ...profile, time: 123 }] });
  assert.equal(preview(groups, identical).find((p) => p.key === usb).added, 0);
});
test("named snapshots retain pins through migration and a local rename does not create duplicates", () => {
  const original = JSON.parse(snapshot(1));
  const named = JSON.stringify({
    ...original,
    snapshotTitle: "写作",
    pinned: true,
  });
  const source = store({ [snaps]: [named] });
  const imported = parseLibrary(serialize(inventory(source).groups));
  const dest = store();
  const plan = preview(imported, dest);
  assert.deepEqual(plan[0].names, ["写作"]);
  commitImport(plan, dest);
  const copy = JSON.parse(JSON.parse(dest.getItem(snaps))[0]);
  assert.equal(copy.snapshotTitle, "写作");
  assert.equal(copy.pinned, true);
  dest.setItem(
    snaps,
    JSON.stringify([
      JSON.stringify({ ...copy, snapshotTitle: "日常", pinned: false }),
    ]),
  );
  const again = preview(imported, dest)[0];
  assert.equal(again.added, 0);
  assert.equal(again.skipped, 1);
  assert.equal(again.before, again.after);
  const earlier = store({ [snaps]: [snapshot(1)] });
  assert.equal(preview(imported, earlier)[0].skipped, 1);
});
