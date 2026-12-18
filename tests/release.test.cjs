const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {
  inventory,
  checkReceipt,
  checkArtifact,
} = require("../scripts/release.cjs");

test("desktop npm dependencies have registry URLs and SHA-512 integrity, with no Git checkout", () => {
  for (const file of ["../package-lock.json", "../via-app/package-lock.json"]) {
    for (const [name, entry] of Object.entries(require(file).packages)) {
      if (!name) continue;
      assert(!entry.extraneous, name);
      assert.match(entry.resolved, /^https:\/\/registry\.npmjs\.org\//, name);
      assert.match(entry.integrity, /^sha512-[\w+/]{86}==$/, name);
    }
  }
});

test("Cargo picks exactly one production binary and rejects probe, smoke and test outputs", () => {
  const good = {
    executable: "KeyPulse.exe",
    target: { name: "KeyPulse" },
    features: ["custom-protocol", "default"],
    profile: { test: false },
  };
  assert.equal(checkArtifact([{}, good]), good.executable);
  for (const invalid of [
    [],
    [good, good],
    [{ ...good, profile: { test: true } }],
    [{ ...good, features: [] }],
    ...["smoke", "probe"].map((flag) => [
      { ...good, features: [...good.features, flag] },
    ]),
  ])
    assert.throws(() => checkArtifact(invalid), /production/);
});

test("portable inventory rejects stray documents, hard links, empty files and changed bytes", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "keypulse-release-"));
  t.after(() => {
    assert.equal(
      path.dirname(fs.realpathSync.native(root)),
      fs.realpathSync.native(os.tmpdir()),
    );
    assert.equal(fs.lstatSync(root).isSymbolicLink(), false);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const dir = path.join(root, "package");
  fs.mkdirSync(path.join(dir, "docs"), { recursive: true });
  const write = (file, body = "example") =>
    fs.writeFileSync(path.join(dir, file), body);
  for (const name of [
    "KeyPulse.exe",
    "README.md",
    "LICENSE",
    "THIRD_PARTY_NOTICES.md",
    "DEPENDENCIES.txt",
    "RUST-NOTICES.txt",
    "FONT-LICENSE.txt",
  ])
    write(name);
  assert.throws(() => inventory(dir), /Missing/);
  write("docs/crush80-interfaces.md");
  const saved = inventory(dir);
  write("KeyPulse.exe", "changed");
  assert.throws(
    () => checkReceipt(saved, inventory(dir), "portable"),
    /modified/,
  );
  write("KeyPulse.exe");
  checkReceipt(saved, inventory(dir), "portable");
  write("WebView2Loader.dll", "");
  assert.throws(() => inventory(dir), /Empty/);
  write("WebView2Loader.dll");
  assert.equal(Object.keys(inventory(dir)).length, 9);
  fs.linkSync(path.join(dir, "KeyPulse.exe"), path.join(root, "copy"));
  assert.throws(() => inventory(dir, false), /link/);
  fs.unlinkSync(path.join(root, "copy"));
  write("docs/private.keypulse");
  assert.throws(() => inventory(dir, false), /Unexpected portable/);
  assert.throws(
    () =>
      checkReceipt({ version: "0.11.0" }, { version: "0.12.0" }, "installer"),
    /modified/,
  );
});

test("desktop HTML and CSS use packaged assets, count each entry once and allow inline SVG", (t) => {
  const { inspectUI } = require("../scripts/release.cjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "keypulse-ui-"));
  t.after(() => {
    for (const name of ["index.html", "main.js", "main.css", "font.woff2"])
      fs.unlinkSync(path.join(root, name));
    fs.rmdirSync(root);
  });
  const write = (name, body) => fs.writeFileSync(path.join(root, name), body);
  const html =
    '<script src="/main.js"></script><link rel="modulepreload" href="/main.js"><link href="/main.css">';
  write("index.html", html);
  write("main.js", "test");
  write("font.woff2", "demo");
  write(
    "main.css",
    `b{background:url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>")}@font-face{src:url(./font.woff2)}`,
  );
  assert.equal(inspectUI(root).entryBytes, 4);
  for (const css of [
    '@import"https://fonts.example/a.css";',
    "@import url('//example.test/a.css')",
    "p{background:url(https://example.test/image)}",
  ]) {
    write("main.css", css);
    assert.throws(() => inspectUI(root), /External asset/);
  }
  write("main.css", "@font-face{src:url(./absent.woff2)}");
  assert.throws(() => inspectUI(root), /Missing asset/);
  write(
    "index.html",
    html + '<script src="https://example.test/a.js"></script>',
  );
  assert.throws(() => inspectUI(root), /External asset/);
});
