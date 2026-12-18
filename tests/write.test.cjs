const ts = require("typescript"),
  assert = require("node:assert/strict");
const mod = {};
new Function(
  "exports",
  ts.transpile(
    require("fs").readFileSync(
      "via-app/src/device/keymap.ts",
      "utf8",
    ),
    { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  ),
)(mod);
(async () => {
  const cs = [0, 2].map((layer) => ({
    layer,
    row: 3,
    col: 0,
    from: 57,
    to: 224,
  }));
  let done = [],
    writes = [],
    keys = [57, 0, 57];
  const io = {
    getKey: async (l) => keys[l],
    setKey: async (l, r, c, v) => {
      writes.push([l, r, c, v]);
      keys[l] = v;
      return v;
    },
  };
  const run = () =>
    mod.writeChanges(
      io,
      cs,
      () => true,
      (c) => done.push(c.layer),
    );
  await run();
  assert.deepEqual(writes, [
    [0, 3, 0, 224],
    [2, 3, 0, 224],
  ]);
  await run();
  assert.equal(writes.length, 2);
  keys = [57, 0, 55];
  done = [];
  await assert.rejects(run(), /其他程序/);
  assert.deepEqual(done, [0]);
  keys = [57, 0, 57];
  io.setKey = async () => 0;
  await assert.rejects(run(), /不一致/);
  await assert.rejects(
    mod.writeChanges(
      io,
      cs,
      () => false,
      () => {},
    ),
    /断开/,
  );
  console.log(
    "PASS: layers, idempotent retry, partial commit, conflict, bad readback, disconnect",
  );
})();
