const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
const via = require("node:module").createRequire(
  path.resolve("via-app/package.json"),
);
const warn = console.warn;
let reader;
try {
  console.warn = (...args) => {
    if (!/^(strict mode:|DEPRECATED: option unicode)/.test(String(args[0])))
      warn(...args);
  };
  reader = via("@the-via/reader");
} finally {
  console.warn = warn;
}
const dir = "via-app/public/definitions";
fs.mkdirSync(dir + "/v3", { recursive: true });
const write = (file, value) =>
  fs.writeFileSync(`${dir}/${file}.json`, JSON.stringify(value));
require("ts-node/register/transpile-only");
const { definition } = require("../definitions/crush80.cjs");
const profiles = require("../definitions/devices.json");
const expected = profiles.map((p) => {
  if (
    !/^[a-fA-F0-9]{4}$/.test(p.vendorId) ||
    !/^[a-fA-F0-9]{4}$/.test(p.productId)
  )
    throw Error("Invalid device profile");
  return parseInt(p.vendorId + p.productId, 16);
});
if (!expected.length || new Set(expected).size !== expected.length)
  throw Error("Empty or duplicate device profile");
const defs = profiles.map((p) =>
  reader.keyboardDefinitionV3ToVIADefinitionV3(definition(p.connection)),
);
const ids = defs.map((d) => d.vendorProductId);
if (ids.join() !== expected.join())
  throw Error("Unexpected Crush 80 device IDs");
// Cross-connection review assumes the same physical positions, keycodes and
// menu semantics. Never ship that assumption after either definition diverges.
const pair = [0x320f5055, 0x320f5088].map((id) =>
  defs.find((d) => d.vendorProductId === id),
);
if (
  pair.some((d) => !d) ||
  !require("node:util").isDeepStrictEqual(
    { ...pair[0], vendorProductId: 0 },
    { ...pair[1], vendorProductId: 0 },
  )
)
  throw Error(
    "Crush 80 USB and 2.4G definitions must be reviewed before transferring configurations",
  );
for (const def of defs) write("v3/" + def.vendorProductId, def);
write(
  "keyboard_names",
  Object.fromEntries(defs.map((d) => [d.vendorProductId, d.name])),
);
write("supported_kbs", {
  // Desktop uses the content hash. Do not invalidate an identical build by time.
  generatedAt: 0,
  version: "0.1.0",
  theme: reader.getTheme(),
  vendorProductIds: { v2: [], v3: ids },
});
write(
  "hash",
  crypto.createHash("sha256").update(JSON.stringify(defs)).digest("hex"),
);
