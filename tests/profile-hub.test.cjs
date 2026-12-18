const test = require("node:test");
const assert = require("node:assert/strict");
const {
  contentKey,
  matchingSnapshot,
  shareLayout,
  identity,
  linkBook,
  validApp,
  localProfiles,
  resolveLink,
} = require("../via-app/src/library/profile-hub");
const base = {
  schemaVersion: 1,
  name: "Crush 80",
  vendorProductId: 0x320f5088,
  snapshotProtocol: 11,
  snapshotTitle: "天青",
  pinned: true,
  created: "2026-12-17T04:10:11.000Z",
  layers: [Array(128).fill("KC_A")],
  macros: ["private-demo", ""],
  lighting: [5, 1, 2, 88, 99],
  encoders: [],
};
const raw = JSON.stringify(base);
const alt = (patch) => JSON.stringify({ ...base, ...patch });
test("current match requires every feature and correct product and protocol, ignoring local decorations", () => {
  const key = contentKey(raw);
  assert.ok(
    matchingSnapshot(
      alt({ created: "2026-12-18", snapshotTitle: "另存", pinned: false }),
      key,
      11,
    ),
  );
  for (const change of [
    { vendorProductId: 3 },
    { snapshotProtocol: 12 },
    { lighting: [4, 1, 2, 88, 99] },
    { macros: undefined },
    { macros: ["a", ""] },
    { layers: [Array(128).fill("KC_B")] },
  ])
    assert.equal(matchingSnapshot(alt(change), key, 11), false);
  assert.equal(matchingSnapshot(raw, "", 11), false);
});
test("sharing strips macro contents, rule and local metadata without changing its source", () => {
  const file = shareLayout(alt({ unknown: "do not share" }));
  assert.deepEqual(Object.keys(JSON.parse(file)).sort(), [
    "encoders",
    "layers",
    "lighting",
    "name",
    "schemaVersion",
    "vendorProductId",
  ]);
  assert.equal(file.includes("private-demo"), false);
  assert.deepEqual(JSON.parse(file).lighting, base.lighting);
  assert.equal(JSON.parse(raw).macros[0], "private-demo");
  assert.throws(() => shareLayout(alt({ layers: [[]] })));
});
test("suggestions survive rename, never use reused shelf positions or ambiguous sources", () => {
  const token = identity(raw);
  const rows = (items) =>
    localProfiles({ items, source: "x", damaged: false }, 11);
  const renamed = alt({ snapshotTitle: "副本", pinned: false });
  assert.equal(identity(renamed), token);
  assert.equal(resolveLink(rows([renamed]), token).title, "副本");
  assert.equal(resolveLink(rows([raw, renamed]), token), undefined);
  assert.equal(
    resolveLink(rows([alt({ macros: ["changed"] })]), token),
    undefined,
  );
  assert.equal(
    resolveLink(rows([alt({ snapshotProtocol: 12 })]), token),
    undefined,
  );
});
test("app links are local, isolated, validated and stale writes fail closed", () => {
  const store = new Map(),
    db = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
    };
  const book = linkBook(5, 11, db),
    before = book.read();
  const target = identity(raw);
  const next = book.change(before, "code.exe", target);
  assert.deepEqual(next.items, [{ exe: "code.exe", target }]);
  assert.ok(!next.source.includes("private-demo"));
  assert.equal(linkBook(6, 11, db).read().items.length, 0);
  assert.equal(linkBook(5, 12, db).read().items.length, 0);
  assert.throws(() => book.change(before, "abc.exe", target));
  for (const bad of [
    "keypulse.exe",
    "x/y.exe",
    "x.exe ",
    "x",
    "C:\\x.exe",
    "x\n.exe",
  ])
    assert.equal(validApp(bad), false);
  assert.equal(book.change(next, "code.exe").items.length, 0);
  store.set([...store.keys()][0], "{");
  assert.equal(book.read().source, undefined);
  assert.throws(() => book.change(book.read(), "x.exe", target));
});
