const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  boardLayout,
} = require("../via-app/src/components/panes/split-layout.ts");
const { codes } = require("../via-app/src/components/panes/physical-codes.ts");
const {
  diffLayout,
} = require("../via-app/src/components/panes/key-profiles.ts");
const { createPreferences } = require("../via-app/src/library/preferences.ts");
const cell = (k) => k.row * 16 + k.col;
test("all split combinations preserve keyboard outline and unique switch addresses", () => {
  const base = boardLayout(0).geometry;
  assert.deepEqual(
    base.map((k) => k.code),
    codes,
  );
  for (let mask = 0; mask < 8; mask++) {
    const { geometry: g, printed } = boardLayout(mask);
    assert.equal(
      g.length,
      88 + (mask & 1 ? 2 : 0) + (mask & 2 ? 1 : 0) + (mask & 4 ? 1 : 0),
    );
    assert.equal(g.length, printed.length);
    assert.equal(new Set(g.map(cell)).size, g.length);
    assert.deepEqual(
      g.filter((k) => k.primary).map((k) => k.code),
      codes,
    );
    for (const old of base) {
      const parts = g.filter((k) =>
        old.bit ? k.bit === old.bit : cell(k) === cell(old),
      );
      let x = old.x;
      for (const part of parts) {
        assert.equal(part.x, x);
        assert.equal(part.y, old.y);
        x += part.w;
      }
      assert.equal(x, old.x + old.w);
      assert.equal(parts.find((k) => k.primary).code, old.code);
    }
  }
});
test("split switches resolve independent raw matrix cells on every layer", () => {
  const { geometry, physical } = boardLayout(7);
  assert.deepEqual(
    geometry.filter((k) => k.bit).map(cell),
    [79, 29, 64, 65, 84, 85, 88],
  );
  assert.deepEqual(geometry.filter((k) => k.code === "Space").map(cell), [85]);
  const before = Array.from({ length: 4 }, () => Array(128).fill(44));
  const after = before.map((row, i) => {
    const next = row.slice();
    next[[84, 88, 79, 65][i]] = 41;
    return next;
  });
  const changes = diffLayout(before, after, geometry, 16, physical);
  assert.deepEqual(
    changes.map((c) => c.id),
    ["0:5:4", "1:5:8", "2:4:15", "3:4:1"],
  );
  assert.deepEqual(
    changes.map((c) => c.name),
    ["左空格", "右空格", "左退格", "ISO"],
  );
});
test("layout preference survives reopening and ignores damaged values", () => {
  const data = new Map();
  const db = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
  };
  const read = () => {
    const prefs = createPreferences(db);
    prefs.refresh();
    return prefs.get().splits;
  };
  assert.equal(read(), 0);
  createPreferences(db).set("splits", 5);
  assert.equal(read(), 5);
  assert.deepEqual([...data.keys()], ["studio.splits"]);
  for (const invalid of ["8", "-1", "null", "2.1", "77"]) {
    data.set("studio.splits", invalid);
    assert.equal(read(), 0);
  }
});
