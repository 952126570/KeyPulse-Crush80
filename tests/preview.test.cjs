const { test } = require("node:test");
const assert = require("node:assert/strict");
const { codes } = require("../via-app/src/components/panes/physical-codes.ts");
const {
  travel,
  triggerTab,
} = require("../via-app/src/components/panes/light-preview.ts");
const { paint } = require("../via-app/src/components/panes/scenes.ts");
test("Crush 80 trigger groups preserve wired and receiver mode IDs", () => {
  for (const connection of ["USB", "2.4G"]) {
    const def = require("../definitions/crush80.cjs").definition(connection);
    let modes;
    JSON.stringify(def, (_, item) => {
      if (item?.content?.[0] === "id_qmk_rgb_matrix_effect")
        modes = item.options;
      return item;
    });
    assert.deepEqual(
      modes.map((pair) => pair[1]),
      Array.from({ length: 19 }, (_, i) => i),
    );
    assert.deepEqual(
      modes.filter(([, id]) => triggerTab(id)).map(([name]) => name),
      ["渐灭", "涟漪", "激光", "触发变色"],
    );
    for (const [, id] of modes.slice(1)) {
      const style = paint([6, id, 2, 110, 210], 4, 3, 9);
      assert.equal(style["--idle-power"] === 0, triggerTab(id) && id !== 17);
      assert.equal(style["--motion"] === "none", triggerTab(id) || id === 6);
    }
  }
  assert.equal(codes.length, 88);
  assert.equal(new Set(codes).size, 88);
  assert.deepEqual(
    Array.from({ length: 12 }, (_, i) => i).filter((i) => triggerTab(6, i)),
    [8],
  );
});
test("Pressed key, radial ripple and horizontal laser have distinct footprints", () => {
  const a = { x: 3, y: 3, w: 1 },
    b = { x: 4, y: 3, w: 1 },
    c = { x: 3, y: 2, w: 1 },
    d = { x: 2, y: 3, w: 1 };
  for (const id of [7, 8, 9]) assert.equal(travel(id, a, a, 2), 0);
  assert.equal(travel(7, a, b, 2), null);
  assert.equal(travel(8, a, b, 2), travel(8, a, c, 2));
  assert.equal(travel(9, a, c, 2), null);
  assert(travel(9, a, b, 2) > 0);
  assert(travel(9, a, { ...b, x: 14 }, 2) > travel(9, a, b, 2));
  assert.equal(travel(9, a, b, 2), travel(9, a, d, 2));
  assert(travel(8, a, c, 4) < travel(8, a, c, 0));
});
test("Trigger color stays lit and varies saturation without changing the device", () => {
  const {
    attachPreview,
  } = require("../via-app/src/components/panes/light-preview.ts");
  const old = global.matchMedia;
  global.matchMedia = () => ({ matches: false });
  const style = new Map();
  const root = {
    style: {
      setProperty: (k, v) => style.set(k, v),
      removeProperty: (k) => style.delete(k),
    },
  };
  const preview = attachPreview(root, [{ x: 1, y: 1, w: 1 }], 17, 2);
  try {
    const output = paint([6, 17, 2, 110, 210], 1, 1, 1);
    assert.equal(output["--idle-power"], undefined);
    assert(output["--power"] > 0);
    assert.match(output["--led"], /var\(--trigger-sat/);
    preview.press(0);
    const first = +style.get("--trigger-sat");
    assert(first > 0.35);
    preview.press(0);
    assert(+style.get("--trigger-sat") > first);
  } finally {
    preview.dispose();
    global.matchMedia = old;
  }
  assert.equal(style.size, 0);
});
test("Each speed step shortens preview timing and keeps the current key alive", () => {
  const {
    timing,
    attachPreview,
  } = require("../via-app/src/components/panes/light-preview.ts");
  const cap = { x: 1, y: 1, w: 1 };
  for (let i = 1; i < 5; i++) {
    for (const mode of [7, 8, 9]) assert(timing(mode, i) < timing(mode, i - 1));
    const period = (s) =>
      parseFloat(paint([6, 1, s, 120, 200], 0, 0, 0)["--motion"].split(" ")[1]);
    assert(period(i) < period(i - 1));
  }
  const old = global.matchMedia;
  global.matchMedia = () => ({ matches: false });
  let canceled = false;
  const animation = {
    playbackRate: 1,
    cancel() {
      canceled = true;
    },
  };
  const key = {
    style: { getPropertyValue: () => "1" },
    animate: () => animation,
  };
  const root = { children: [key], style: { removeProperty() {} } };
  const handler = attachPreview(root, [cap], 7, 2);
  try {
    handler.press(0);
    handler.setSpeed(4);
    assert(animation.playbackRate > 1);
    handler.setSpeed(0);
    assert(animation.playbackRate < 1);
    assert.equal(canceled, false);
  } finally {
    handler.dispose();
    global.matchMedia = old;
  }
  assert(canceled);
});
test("Laser timing matches two filmed sweeps per speed across G through Enter", () => {
  const {
    laserEnvelope,
  } = require("../via-app/src/components/panes/light-preview.ts");
  const slopes = [
    [30.06, 30.36],
    [23.76, 23.7],
    [18, 17.06],
    [11.35, 11.81],
    [5.4, 5.48],
  ];
  for (const [speed, samples] of slopes.entries()) {
    const delay = travel(9, { x: 0, y: 3, w: 1 }, { x: 7, y: 3, w: 1 }, speed);
    for (const slope of samples) assert(Math.abs(delay - 7 * slope) < 4);
    for (let d = 0; d <= 15; d++) {
      const { half, low, end } = laserEnvelope(speed, d);
      assert(half > 0 && half < low && low < end);
    }
  }
});
test("Ripple fronts match the five filmed six-step spans within one frame", () => {
  const {
    rippleEnvelope,
  } = require("../via-app/src/components/panes/light-preview.ts");
  const g = { x: 5, y: 3, w: 1 };
  for (const [speed, observed] of [215, 166, 122, 83, 50].entries()) {
    const step = travel(8, g, { ...g, x: 6 }, speed);
    assert(Math.abs(step * 6 - observed) < 1000 / 60);
    assert.equal(travel(8, g, { x: 4.75, y: 2, w: 1 }, speed), step);
    assert.equal(travel(8, g, { x: 3.75, y: 2, w: 1 }, speed), 2 * step);
    const { half, low, end } = rippleEnvelope(speed);
    assert.equal(half, [187, 152, 114, 72, 40][speed]);
    assert(half < low && low < end);
  }
});
test("Rapid previews limit animation count and read brightness once per press", () => {
  const {
    attachPreview,
  } = require("../via-app/src/components/panes/light-preview.ts");
  const previous = global.matchMedia;
  global.matchMedia = () => ({ matches: false });
  const caps = Array.from({ length: 88 }, (_, i) => ({
    x: i % 16,
    y: Math.floor(i / 16),
    w: 1,
  }));
  try {
    for (const [mode, expected] of [
      [7, 1],
      [8, 264],
      [9, 64],
    ]) {
      let reads = 0,
        active = 0,
        peak = 0;
      const children = caps.map(() => ({
        style: {
          getPropertyValue: () => {
            reads++;
            return "0.85";
          },
        },
        animate: () => {
          active++;
          peak = Math.max(peak, active);
          return { playbackRate: 1, cancel: () => active-- };
        },
      }));
      const h = attachPreview(
        { children, style: { removeProperty() {} } },
        caps,
        mode,
        1,
      );
      for (let n = 0; n < 100; n++) h.press(4);
      assert.equal(reads, 100);
      assert.equal(peak, expected);
      h.dispose();
      assert.equal(active, 0);
    }
  } finally {
    global.matchMedia = previous;
  }
});
