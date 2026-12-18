const { inspect } = require("../scripts/audit-source.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
test("source checks reject private assets and credentials without echoing their contents", () => {
  for (const file of [
    "definitions/Crush80-RGB-USB.json",
    "via-app/public/fonts/font.glb",
    "test.otf",
    "via-app/src/app.icns",
    "via-app/src/assets/images/chippy_600.png",
    "models/board.glb",
    "update.EXE",
    "legacy/a.bin",
    "local.env.pfx",
    ".env.local",
    "build/secret.key",
  ])
    assert.throws(() => inspect(file, Buffer.alloc(0)), /restricted/);
  for (const text of [
    "ghp_" + "a".repeat(36),
    "https://" + ["user", "password"].join(":") + "@example.org",
    ["C:", "Users", "example", "file"].join("\\"),
    ["-----BEGIN", "PRIVATE KEY-----"].join(" "),
  ])
    assert.throws(
      () => inspect("notes.md", Buffer.from(text)),
      (e) => e.message.includes("notes.md") && !e.message.includes(text),
    );
  assert.doesNotThrow(() =>
    inspect("definitions/devices.json", Buffer.from("[]")),
  );
});
