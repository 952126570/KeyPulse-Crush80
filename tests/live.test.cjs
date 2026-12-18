const fs = require("fs"),
  assert = require("node:assert/strict"),
  ts = require("typescript"),
  mod = {};
new Function(
  "exports",
  ts.transpile(
    fs.readFileSync("via-app/src/components/panes/live-lights.ts", "utf8"),
    { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  ),
)(mod);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const a = [4, 1, 2, 100, 200];
  let sends = [],
    saves = 0,
    active = true,
    result;
  const reads = [];
  const io = {
    active: () => active,
    send: async (i, v) => {
      sends.push([i, ...v]);
      await wait(15);
      a.splice(i, v.length, ...v);
    },
    save: async () => {
      saves++;
    },
    read: async (group) => {
      reads.push(group);
      return a;
    },
    finish: (v) => (result = v),
  };
  let live = mod.liveLights(a, io);
  live.change(0, 3);
  assert.equal(sends.length, 1);
  for (let i = 0; i < 155; i++) live.change(3, i);
  live.change(4, 188);
  live.change(0, 9);
  await wait(245);
  assert.deepEqual(a, [9, 1, 2, 154, 188]);
  assert.equal(saves, 0);
  await wait(360);
  assert.equal(saves, 1);
  assert.equal(result, true);
  assert.equal(sends.length, 3);
  live = mod.liveLights(a, io);
  live.change(1, 5);
  live.flush();
  await wait(80);
  assert.equal(saves, 2);
  assert.deepEqual(reads, [undefined, undefined]);
  live = mod.liveLights(a, io);
  live.change(4, 129);
  live.flush();
  await wait(80);
  assert.deepEqual(reads, [undefined, undefined, 3]);
  live = mod.liveLights(a, io);
  live.change(0, 1);
  active = false;
  await wait(60);
  assert.equal(result, false);
  assert.equal(saves, 3);
  console.log(
    "PASS: live, coalescing, hue/saturation, auto-save, navigation, disconnect",
  );
})();
