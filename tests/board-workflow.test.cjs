const test = require("node:test");
const assert = require("node:assert/strict");
const {
  boardLayout,
  requiredMask,
  visibleMask,
  switches,
  switchIndex,
  assertSwitches,
  testCoverage,
} = require("../via-app/src/device/board.ts");
const {
  diffBoard,
  library,
  readProfiles,
} = require("../via-app/src/components/panes/key-profiles.ts");
const {
  editPhysical,
} = require("../via-app/src/components/panes/studio-edits.ts");
const { restoreScope } = require("../via-app/src/device/key-safety.ts");
const {
  stepHistory,
  historyOf,
} = require("../via-app/src/components/panes/edit-history.ts");
const {
  editRange,
  macroSteps,
} = require("../via-app/src/device/macro-plan.ts");
const { watchLights } = require("../via-app/src/device/light-watch.ts");
const {
  cleanSnapshot,
  viaSnapshot,
} = require("../via-app/src/library/snapshot.ts");
const cell = (k) => 16 * k.row + k.col;
const fresh = () => Array.from({ length: 4 }, () => Array(128).fill(44));
test("64 split layout pairs preserve the copied addresses and every hidden edit in review", () => {
  for (let from = 0; from < 8; from++)
    for (let to = 0; to < 8; to++) {
      const g = boardLayout(from).geometry,
        addresses = g.map(cell);
      const data = fresh(),
        other = fresh();
      other[2] = editPhysical(data[2], addresses, {
        paste: addresses.map((v) => v + 100),
      });
      const changes = diffBoard(data, other);
      assert.equal(changes.length, addresses.length);
      assert.equal(requiredMask(changes), from);
      const mask =
        visibleMask(boardLayout(to).geometry) | requiredMask(changes);
      const review = new Set(boardLayout(mask).geometry.map(cell));
      for (const c of changes) {
        assert(review.has(cell(c)));
        assert.equal(c.to, cell(c) + 100);
      }
      assertSwitches(changes, 4, 8, 16);
    }
});
test("all 36 matrix holes and duplicate, fractional or out of range writes are rejected before IO", () => {
  const base = fresh(),
    after = fresh();
  let holes = 0;
  for (let i = 0; i < 128; i++) {
    const c = { row: i >> 4, col: i % 16, from: 44, to: 35, layer: 0 };
    if (switchIndex(c) < 0) {
      holes++;
      after[0][i] = 35;
      assert.throws(() => assertSwitches([c], 4, 8, 16));
    }
  }
  assert.equal(holes, 36);
  assert.deepEqual(diffBoard(base, after), []);
  const c = { row: 5, col: 4, from: 44, to: 35, layer: 0 };
  for (const invalid of [
    [c, c],
    [{ ...c, row: 2.5 }],
    [{ ...c, layer: 4 }],
    [{ ...c, to: 65536 }],
  ])
    assert.throws(() => assertSwitches(invalid, 4, 8, 16));
});
test("restoring Q or one other layer retains previously staged split edits", () => {
  const base = fresh(),
    edited = fresh(),
    saved = fresh();
  [84, 88, 79, 65].forEach((i, l) => (edited[l][i] = 41));
  saved[0][33] = 42;
  const diff = diffBoard(base, restoreScope(edited, saved, 0, 33));
  assert.deepEqual(
    diff.map((c) => c.name),
    ["Q", "左空格", "右空格", "左退格", "ISO"],
  );
  assert.equal(diffBoard(base, restoreScope(edited, saved, 0)).length, 4);
});
test("OS test can complete independently of Fn and unnamed switches for every layout", () => {
  for (let mask = 0; mask < 8; mask++) {
    const codes = boardLayout(mask).geometry.map((k) => k.code);
    const status = codes.map((c) => (c && c !== "Fn" ? 1 : 0));
    const os = testCoverage(codes, status, false),
      matrix = testCoverage(codes, status, true);
    assert.equal(os.total, 87 + Number(!!(mask & 4)));
    assert.equal(os.tested, os.total);
    assert.equal(os.missing.length, 0);
    assert.equal(matrix.total, codes.length);
    assert.equal(matrix.missing.length, codes.length - os.total);
  }
});
test("old profiles remain readable, layout metadata stays local and initial backup survives automatic rotation", () => {
  const map = new Map(),
    store = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
    };
  const db = library(1, 11, 4, 128, store);
  db.remember(fresh(), 7);
  db.save("old", fresh());
  db.save("new", fresh(), false, 2);
  assert.deepEqual(
    db.read().map((x) => x.splits),
    [2, undefined],
  );
  for (let i = 0; i < 7; i++) {
    const x = fresh();
    x[1][65] = i;
    db.save("before", x, true, 4);
    db.remember(x, 4);
  }
  assert.equal(db.baseline().splits, 7);
  assert.deepEqual(db.baseline().layout, fresh());
  for (const splits of [-1, 8, 1.2, null, "1"])
    assert.throws(() =>
      readProfiles(JSON.stringify([{ ...db.read()[0], splits }]), 4, 128),
    );
  const raw = JSON.stringify({
    vendorProductId: 1,
    splits: 6,
    layers: [Array(128).fill("KC_A")],
    created: new Date().toISOString(),
  });
  assert.equal(JSON.parse(cleanSnapshot(raw, 1)).splits, 6);
  assert.equal(JSON.parse(viaSnapshot(raw)).splits, undefined);
});
test("atomic edit history is bounded and discards redo after new edits and writes", () => {
  let state = historyOf(0);
  const run = (kind, value) => (state = stepHistory(state, { kind, value }));
  for (let i = 1; i <= 120; i++) run("push", i);
  assert.equal(state.past.length, 100);
  run("undo");
  assert.equal(state.current, 119);
  run("redo");
  assert.equal(state.current, 120);
  run("undo");
  run("push", 31);
  run("redo");
  assert.equal(state.current, 31);
  run("reset", 0);
  assert.deepEqual(state, historyOf(0));
});
test("macro range copy preserves complete tokens and rejects altered escaping", () => {
  const steps = macroSteps("{+KC_A}{100}{-KC_A}");
  assert.equal(
    editRange(
      steps,
      3,
      3,
      steps.map((s) => s.raw),
    ),
    "{+KC_A}{100}{-KC_A}{+KC_A}{100}{-KC_A}",
  );
  assert.equal(editRange(steps, 0, 3), "");
  assert.throws(() => editRange(steps, 0, 0, ["\\"]));
  assert.throws(() => editRange(steps, -1, 2));
});
test("wireless idle uses 32 checks in 60 seconds, activity speeds up and stop silences all polling", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  const watcher = watchLights(
    true,
    () => true,
    async (field) => {
      calls.push(field);
      return false;
    },
  );
  const advance = async (ms) => {
    t.mock.timers.tick(ms);
    await Promise.resolve();
    await Promise.resolve();
  };
  for (let i = 0; i < 60; i++) await advance(1000);
  assert.equal(calls.length, 32);
  watcher.activity();
  watcher.activity();
  await advance(150);
  assert.equal(calls.length, 33);
  assert.equal(calls.at(-1), 1);
  await advance(1000);
  assert.equal(calls.length, 34);
  watcher.stop();
  watcher.activity();
  await advance(60000);
  assert.equal(calls.length, 34);
});
test("generated desktop definitions cover all and only the 92 valid switches", () => {
  for (const connection of ["USB", "2.4G"]) {
    const def = require("../definitions/crush80.cjs").definition(connection);
    const keys = def.layouts.keymap.flat().filter((k) => typeof k === "string");
    assert.deepEqual(
      keys,
      switches.geometry.map((k) => [k.row, k.col].join(",")),
    );
  }
});

test("snapshot timeline compares adjacent captures, ignores holes and never leaks macro content", () => {
  const { snapshotHistory } = require("../via-app/src/library/snapshot.ts");
  const before = {
    created: "2026-01-01",
    layers: fresh(),
    macros: ["private"],
    splits: 0,
    lighting: [0, 1, 2, 3, 4],
  };
  const after = {
    ...before,
    created: "2026-01-02",
    layers: fresh(),
    macros: ["secret"],
    splits: 1,
    lighting: [1, 1, 2, 3, 4],
  };
  after.layers[0][84] = 25;
  after.layers[2][96] = 23;
  const rows = snapshotHistory({
    items: [before, after].map((v) => JSON.stringify(v)),
  });
  assert.equal(rows[0].index, 1);
  assert.equal(rows[0].delta, "1 处键位 · 1 个宏槽 · 灯光变化 · 分键变化");
  assert.equal(rows[1].delta, "最早记录");
});
test("aggregate reports exclude raw inputs and matrix reports do not reuse OS measurements", () => {
  const {
    testReport,
  } = require("../via-app/src/components/panes/test-report.ts");
  const stats =
    require("../via-app/src/components/panes/key-stats.ts").keyStats();
  const input = {
    stats,
    pid: 0x5088,
    matrix: false,
    tested: 1,
    total: 87,
    missing: 86,
    held: 0,
    rate: "回报率估算",
    limit: 30,
    hits: [{ hits: 3, code: "KeyX" }],
  };
  const report = testReport(input);
  assert.match(report, /回报率估算/);
  assert.doesNotMatch(report, /KeyX/);
  assert.doesNotMatch(
    testReport({ ...input, matrix: true }),
    /回报率|延迟|复按/,
  );
});
test("history shortcuts leave IME, AltGr and handled events alone", () => {
  const {
    historyShortcut,
  } = require("../via-app/src/components/panes/edit-history.ts");
  const e = { ctrlKey: true, code: "KeyZ" };
  assert.equal(historyShortcut(e), "undo");
  assert.equal(historyShortcut({ ...e, shiftKey: true }), "redo");
  for (const flag of ["isComposing", "altKey", "metaKey", "defaultPrevented"])
    assert.equal(historyShortcut({ ...e, [flag]: true }), undefined);
});
