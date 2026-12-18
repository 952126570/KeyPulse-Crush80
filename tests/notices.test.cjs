const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { nativeNotices } = require("../scripts/native-notices.cjs");
const { packageNotices } = require("../scripts/package-notices.ts");
function temporary(t) {
  fs.mkdirSync("out", { recursive: true });
  const root = fs.mkdtempSync(path.resolve("out/kp-notice-"));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(root)), fs.realpathSync("out"));
    assert.equal(fs.lstatSync(root).isSymbolicLink(), false);
    fs.rmSync(root, { recursive: true, force: true });
  });
  return root;
}
function crate(root, name) {
  return {
    source: "registry",
    name,
    version: "1",
    license: "MIT",
    manifest_path: path.join(root, "Cargo.toml"),
  };
}
test("Rust notices require text and match reviewed exceptions to the published revision", (t) => {
  const root = temporary(t);
  const dep = crate(root, "example");
  const run = () =>
    nativeNotices({ packages: [dep] }, "msvc", path.join(root, "absent"));
  assert.throws(run, /Review missing/);
  const license = path.join(root, "LICENSE");
  fs.writeFileSync(license, " \n");
  assert.throws(run, /Invalid license/);
  fs.writeFileSync(license, "Copyright Example");
  assert.match(run(), /Copyright Example/);
  fs.unlinkSync(license);
  dep.name = "webview2-com";
  dep.version = "0.39.1";
  const vcs = (sha1) =>
    fs.writeFileSync(
      path.join(root, ".cargo_vcs_info.json"),
      JSON.stringify({ git: { sha1 } }),
    );
  vcs("wrong");
  assert.throws(run, /Review missing/);
  vcs("edc2caf886175ccaebe86078c9cfe1ae2a187328");
  assert.match(run(), /Copyright \(c\) 2021 Bill Avery/);
  dep.version = "0.39.2";
  assert.throws(run, /Review missing/);
});
test("Windows GNU matches its loader to the x64 file in the selected crate", (t) => {
  const root = temporary(t);
  const loader = path.join(root, "WebView2Loader.dll");
  const run = () =>
    nativeNotices(
      { packages: [crate(root, "webview2-com-sys")] },
      "x86_64-pc-windows-gnu",
      loader,
    );
  fs.writeFileSync(path.join(root, "LICENSE"), "License");
  fs.mkdirSync(path.join(root, "x64"));
  fs.writeFileSync(path.join(root, "x64", "WebView2Loader.dll"), "original");
  assert.throws(run, /loader/);
  fs.writeFileSync(loader, "unrelated");
  assert.throws(run, /loader/);
  fs.writeFileSync(loader, "original");
  assert.throws(run, /Review WebView2 loader/);
  assert.match(
    fs.readFileSync("scripts/licenses/webview2-loader.txt", "utf8"),
    /Copyright \(C\) Microsoft Corporation/,
  );
});
test("renderer notices fail on missing or empty license text", (t) => {
  const dir = path.join(temporary(t), "node_modules", "example");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "example", version: "1", license: "MIT" }),
  );
  const run = () => packageNotices([path.join(dir, "index.js")]);
  assert.throws(run, /No local license/);
  fs.writeFileSync(path.join(dir, "LICENSE"), " ");
  assert.throws(run, /No local license/);
  fs.writeFileSync(path.join(dir, "LICENSE"), "Copyright Example");
  assert.match(run(), /Copyright Example/);
});
