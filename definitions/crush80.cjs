// SPDX-License-Identifier: GPL-3.0-only
// KeyPulse device model. Derive the VIA representation from the same tested
// physical addresses, command IDs and actions used by the desktop editor.
const { switches } = require("../via-app/src/device/board.ts");
const { effects } = require("../via-app/src/device/light-actions.ts");
const { ids } = require("../via-app/src/device/lighting.ts");
const { actions } = require("../via-app/src/device/board-actions.ts");
const profiles = require("./devices.json");
const actionNames = [
  "Radio",
  "Pair 1",
  "Pair 2",
  "Pair 3",
  "Connection",
  "Windows lock",
  "OS mode",
  "Logo effect",
  "Logo hue",
  "Logo toggle",
  "Strip effect",
  "Strip hue",
  "Strip toggle",
  "Low latency",
  "Lighting toggle",
  "Battery",
];
function definition(connection) {
  const p = profiles.find((item) => item.connection === connection);
  if (!p || actions.length !== actionNames.length || effects.length !== 19)
    throw Error("Review device mapping");
  const masks = Array(8).fill(0);
  for (const k of switches.geometry) masks[k.row] |= 1 << k.col;
  if (
    !require("node:util").isDeepStrictEqual(
      masks,
      require("./switch-masks.json"),
    )
  )
    throw Error("Native and UI switch maps differ");
  const keymap = [];
  for (const y of new Set(switches.geometry.map((k) => k.y))) {
    const line = [];
    let x = 0;
    for (const k of switches.geometry.filter((k) => k.y === y)) {
      const size = {};
      if (k.w !== 1) size.w = k.w;
      if (k.x !== x) size.x = k.x - x;
      if (!line.length && keymap.length === 1) size.y = 0.35;
      if (Object.keys(size).length) line.push(size);
      line.push([k.row, k.col].join(","));
      x = k.x + k.w;
    }
    keymap.push(line);
  }
  const fields = ["Brightness", "Effect", "Speed", "Color"];
  const options = [[0, 9], effects.map((name, id) => [name, id]), [0, 4]];
  return {
    name: "Crush 80",
    vendorId: "0x" + p.vendorId,
    productId: "0x" + p.productId,
    matrix: { rows: 8, cols: 16 },
    keycodes: ["qmk_lighting"],
    layouts: { keymap },
    customKeycodes: actions.map(([title, shortName], i) => ({
      name: actionNames[i],
      title,
      shortName,
    })),
    menus: [
      {
        label: "Lighting",
        content: [
          {
            label: "RGB",
            content: ids.map((id, i) => ({
              label: fields[i],
              type: ["range", "dropdown", "range", "color"][i],
              content: [id, 3, i + 1],
              ...(options[i] ? { options: options[i] } : {}),
            })),
          },
        ],
      },
    ],
  };
}
module.exports = { definition };
