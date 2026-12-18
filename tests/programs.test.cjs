const fs = require("fs"),
  assert = require("node:assert/strict"),
  ts = require("typescript");
const mods = {
  "../../device/lighting": require("../via-app/src/device/lighting.ts"),
};
for (const name of ["light-preview", "programs", "scenes", "dynamic"]) {
  const text = fs.readFileSync(
    `via-app/src/components/panes/${name}.ts`,
    "utf8",
  );
  new Function(
    "exports",
    "require",
    ts.transpile(text, {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    }),
  )((mods["./" + name] = {}), (id) => mods[id]);
}
const { frameAt, programs, sample } = mods["./programs"];
const { valid } = mods["./scenes"];
const tracks = new Set();
for (let k = 0; k < 12; k++) {
  for (const b of [0, 1, 6, 9])
    for (let s = 0; s < 5; s++)
      for (const h of [0, 255])
        for (let ms = 0; ms < 32000; ms += 125) {
          const v = sample(k, [b, 6, s, h, h], ms);
          assert(valid(v) && v[0] <= b);
        }
  if (k >= 10) continue;
  const frames = Array.from({ length: 320 }, (_, i) =>
    frameAt(k, i * 100, [9, 6, 2, 110, 210], (i * 100) % 2300),
  );
  const seq = frames.map((v) => v[0]).join("");
  console.log(programs[k], seq.slice(0, 60));
  assert(!tracks.has(seq));
  tracks.add(seq);
  assert(new Set(frames.map(String)).size > 1);
}
assert.equal(frameAt(8, 500, [9, 6, 2, 0, 255], 0)[0], 9);
global.window = { removeEventListener() {} };
const base = [6, 1, 2, 130, 200],
  device = base.slice();
let count = 0;
mods["./dynamic"].dynamic(
  1,
  base,
  {
    async setCustomMenuValue(_, i, ...a) {
      if (++count === 2) throw Error("test");
      device.splice(i - 1, a.length, ...a);
    },
  },
  () => true,
  () => assert.fail(),
  (err) => {
    assert.match(err, /重新读取/);
    assert.deepEqual(device, base);
    assert.equal(count, 3);
    console.log("PASS partial write restored");
  },
  () => [9, 6, 2, 0, 255],
);
