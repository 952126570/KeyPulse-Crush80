const { test } = require("node:test"),
  assert = require("node:assert/strict");
const { snapshots } = require("../via-app/src/components/panes/snapshots.ts");
const { resourceURL } = require("../src/resources.ts");
const map = new Map(),
  storage = {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, v) => map.set(key, v),
  },
  db = snapshots(1, storage);
const raw = JSON.stringify({
  vendorProductId: 1,
  layers: [Array(128).fill("KC_A")],
  created: new Date().toISOString(),
});
test("Legacy backups survive malformed siblings and cleanup requires explicit authorization", () => {
  const key = "studio.backups.1";
  map.set(key, "{");
  assert.equal(db.read().damaged, true);
  const mixed = JSON.stringify([null, "{", raw]);
  map.set(key, mixed);
  const archive = db.read();
  assert.deepEqual(archive, { source: mixed, items: [raw], damaged: true });
  assert.throws(
    () => db.change(archive, { kind: "delete", index: 0 }),
    /异常记录/,
  );
  assert.equal(map.get(key), mixed);
  const cleaned = db.change(archive, { kind: "repair" });
  assert.deepEqual(cleaned.items, [raw]);
  assert.equal(cleaned.damaged, false);
  assert.throws(() => db.change(archive, { kind: "repair" }), /变化/);
  assert.throws(() => db.change(cleaned, { kind: "repair" }), /清理/);
});
test("Interrupted restore retains original snapshot and storage failures abort", () => {
  db.checkpoint(raw, "键位");
  const next = raw + " ";
  assert.equal(db.checkpoint(next, "宏").raw, raw);
  assert.equal(db.recovery().stage, "宏");
  db.checkpoint(next, "完成");
  assert.equal(db.checkpoint(next, "键位").raw, next);
  assert.throws(
    () =>
      snapshots(1, {
        ...storage,
        setItem() {
          throw Error();
        },
      }).checkpoint(raw, "灯光"),
    /保存失败/,
  );
});
test("Bundled assets are limited to local scheme, device definitions and font directory", () => {
  const url = (s) => resourceURL(s, "public", "fonts");
  const root = "crush80://index.html";
  assert.match(url(root), /public\/index.html$/);
  assert.match(url(root + "/desktop-fonts/fonts.css"), /fonts\/fonts.css$/);
  assert.match(
    url(root + "/definitions/v3/839864405.json?v=1"),
    /839864405.json$/,
  );
  for (const path of [
    "https://index.html",
    root + ".example/",
    root + "/definitions/v3/1.json",
    root + "/%2fsecret",
    root + "/C:/data",
    root + "//outside",
  ])
    assert.equal(url(path), undefined);
});
