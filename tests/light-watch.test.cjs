const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  watchLights,
  checkLights,
} = require("../via-app/src/device/light-watch.ts");
const { ids } = require("../via-app/src/device/lighting.ts");
const {
  indexHardwareBindings,
} = require("../via-app/src/device/light-bindings.ts");
const scene = [8, 17, 0, 117, 255];
const fields = [[8], [17], [0], [117, 255]];
test("Unchanged light checks use one field, changes publish the complete scene", async () => {
  for (let field = 0; field < 4; field++) {
    const calls = [];
    const read = async (i) => {
      calls.push(i);
      return fields[i];
    };
    assert.equal(await checkLights(scene, field, read, () => true), undefined);
    assert.deepEqual(calls, [field]);
    calls.length = 0;
    const old = scene.slice();
    old[field === 3 ? 4 : field] = 1;
    const result = await checkLights(old, field, read, () => true);
    assert.equal(calls.length, field === 1 ? 5 : 4);
    assert.equal(new Set(calls).size, 4);
    assert.deepEqual(
      ids.map((id) => result[id]),
      fields,
    );
  }
});
test("Ignore background replies after a user edit or disconnect and reject malformed data", async () => {
  let current = true;
  let calls = 0;
  const result = await checkLights(
    scene,
    undefined,
    async (i) => {
      if (++calls === 2) current = false;
      return fields[i];
    },
    () => current,
  );
  assert.equal(calls, 2);
  assert.equal(result, undefined);
  for (const bad of [[19], [], [-1]])
    await assert.rejects(
      checkLights(
        scene,
        1,
        async (i) => (i === 1 ? bad : fields[i]),
        () => true,
      ),
    );
  await assert.rejects(
    checkLights(
      scene,
      3,
      async () => [117],
      () => true,
    ),
  );
});
test("Foreground watcher rotates fields, backs off on errors and never overlaps a pending read", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let release,
    fail = false,
    hold = false;
  const calls = [];
  const watcher = watchLights(
    true,
    () => true,
    async (i, active) => {
      calls.push(i);
      if (fail) throw Error("timeout");
      if (hold) {
        await new Promise((r) => (release = r));
        assert.equal(active(), false);
      }
    },
  );
  const advance = async (ms) => {
    t.mock.timers.tick(ms);
    await Promise.resolve();
    await Promise.resolve();
  };
  for (let i = 0; i < 6; i++) await advance(1000);
  assert.deepEqual(calls, [1, 0, 1, 2, 1, 3]);
  fail = true;
  await advance(1000);
  await advance(1999);
  assert.equal(calls.length, 7);
  fail = false;
  hold = true;
  await advance(1);
  await advance(30000);
  assert.equal(calls.length, 8);
  watcher.stop();
  watcher.resume();
  await advance(5000);
  assert.equal(calls.length, 8);
  hold = false;
  release();
  await advance(0);
  await advance(150);
  assert.equal(calls.length, 9);
  assert.equal(calls.at(-1), undefined);
  watcher.stop();
  await advance(5000);
  assert.equal(calls.length, 9);
});
test("Side light shortcuts reflect Fn, remapped layer keys and unbound actions", () => {
  const caps = [
    { row: 5, col: 10, x: 11 },
    { row: 3, col: 10, x: 9 },
    { row: 3, col: 11, x: 10 },
    { row: 4, col: 11, x: 11 },
  ];
  const layers = [0, 1].map(() => ({
    isLoaded: true,
    keymap: Array(128).fill(0),
  }));
  layers[0].keymap[90] = 0x5221;
  layers[1].keymap[58] = 0x7f0a;
  layers[1].keymap[59] = 0x7f0b;
  layers[1].keymap[75] = 0x7f0c;
  const keys = (code) =>
    indexHardwareBindings(layers, caps, ["Fn", ";", "'", "/"]).get(code) ?? [];
  assert.deepEqual(keys(0x7f0a), ["Fn + ;"]);
  assert.deepEqual(keys(0x7f0b), ["Fn + '"]);
  assert.deepEqual(keys(0x7f0c), ["Fn + /"]);
  layers[0].keymap[90] = 0;
  assert.deepEqual(keys(0x7f0c), ["L1 · /"]);
  layers[1].keymap[75] = 0;
  assert.deepEqual(keys(0x7f0c), []);
  layers[0].keymap[59] = 0x7f0c;
  assert.deepEqual(keys(0x7f0c), ["'"]);
});
test("Crush 80 direct effects follow the firmware table on both VIA 11 transports", () => {
  const {
    mainLight,
    mainLights,
    supportsLightKeys,
  } = require("../via-app/src/device/light-actions.ts");
  const device = { vendorId: 0x320f, productId: 0x5055, protocol: 11 };
  assert.equal(supportsLightKeys(device), true);
  assert.equal(supportsLightKeys({ ...device, productId: 0x5088 }), true);
  for (const other of [
    null,
    { ...device, vendorId: 1 },
    { ...device, productId: 0x5056 },
    { ...device, protocol: 10 },
    { ...device, protocol: 12 },
  ])
    assert.equal(supportsLightKeys(other), false);
  assert.equal(mainLights.length, 19);
  assert.equal(new Set(mainLights.map((x) => x.n)).size, 19);
  for (let i = 0; i < 19; i++) {
    const item = mainLight(0x7820 + i);
    assert.equal(item.n, 0x7820 + i);
    assert.equal(mainLight(0x5cc2 + i), item);
  }
  for (const code of [0x781f, 0x7833, 0x5cc1, 0x5cd5, 0x7f10])
    assert.equal(mainLight(code), undefined);
  assert.deepEqual(
    mainLights
      .filter((x) => x.mode !== undefined)
      .map((x) => [x.n, x.mode, x.name]),
    [
      [0x782b, 6, "常亮"],
      [0x782c, 5, "呼吸"],
      [0x782d, 1, "波浪"],
      [0x782e, 4, "混色"],
      [0x782f, 11, "花开"],
      [0x7830, 10, "星光"],
      [0x7831, 12, "横移"],
      [0x7832, 15, "雨滴"],
    ],
  );
});
test("Shortcut index resolves remapped and legacy keys, skips holes and does not suggest holding a key to press itself", () => {
  const geometry = [0, 1, 2, 3].map((col) => ({ row: 0, col, x: col * 4 }));
  const keys = indexHardwareBindings(
    [
      { isLoaded: true, keymap: [0x5221, 0x5ccf, 0x782d, 0x7f0e, 0x782b] },
      { isLoaded: true, keymap: [0x782b, 0x782c, 0x7f07, 0x7820] },
      { isLoaded: false, keymap: [0x782b] },
    ],
    geometry,
    ["Fn", "A", "Shift", "B"],
  );
  assert.deepEqual(keys.get(0x782b), ["L1 · Fn"]);
  assert.deepEqual(keys.get(0x782d), ["A", "右 Shift"]);
  assert.deepEqual(keys.get(0x782c), ["Fn + A"]);
  assert.deepEqual(keys.get(0x7f0e), ["B"]);
  assert.deepEqual(keys.get(0x7820), ["Fn + B"]);
});
test("Rapid changes only publish the newest stable mode, with a bounded retry", async () => {
  for (const last of [6, 11]) {
    const modes = [1, 6, last];
    const calls = [];
    const result = await checkLights(
      scene,
      1,
      async (i) => {
        calls.push(i);
        if (i === 1) return [modes.shift()];
        if (i === 0) return [modes.length === 1 ? 4 : 9];
        return fields[i];
      },
      () => true,
    );
    assert.deepEqual(calls, [1, 0, 2, 3, 1, 0, 2, 3, 1]);
    if (last === 6)
      assert.deepEqual(
        ids.flatMap((id) => result[id]),
        [4, 6, 0, 117, 255],
      );
    else assert.equal(result, undefined);
  }
  let calls = 0;
  assert.equal(
    await checkLights(
      scene,
      1,
      async (i) => {
        calls++;
        return i === 1 ? [calls === 1 ? 1 : 6] : fields[i];
      },
      () => calls < 6,
    ),
    undefined,
  );
  assert.equal(calls, 6);
});
