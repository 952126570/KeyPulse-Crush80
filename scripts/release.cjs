// Local build receipts catch stale or mixed outputs. They are not signatures.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { verifyWindows } = require("./signing.cjs");
const { version } = require("../package.json");
const payload = `out/KeyPulse-${version}`;
const installer = `${payload}-x64-Setup.exe`;
const required = [
  "KeyPulse.exe",
  "README.md",
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
  "DEPENDENCIES.txt",
  "RUST-NOTICES.txt",
  "FONT-LICENSE.txt",
  "docs/crush80-interfaces.md",
];
const shim = "WebView2Loader.dll";
function digest(file) {
  const info = fs.lstatSync(file);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1)
    throw Error("Unexpected file or link: " + file);
  return crypto
    .createHash("sha256")
    .update(fs.readFileSync(file))
    .digest("hex");
}
function files(root, accept, relative = "") {
  const dir = path.join(root, relative);
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw Error("Unexpected directory or link: " + dir);
  for (const item of fs
    .readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const name = relative ? `${relative}/${item.name}` : item.name;
    if (item.isSymbolicLink()) throw Error("Unexpected link: " + name);
    accept(name, item.isDirectory());
    if (item.isDirectory()) files(root, accept, name);
  }
}
function inventory(root, complete = true) {
  const result = {};
  files(root, (name, dir) => {
    if (dir ? name !== "docs" : !required.includes(name) && name !== shim)
      throw Error("Unexpected portable entry: " + name);
    if (!dir) {
      const file = path.join(root, name);
      result[name] = digest(file);
      if (!fs.statSync(file).size) throw Error("Empty portable file: " + name);
    }
  });
  if (complete)
    for (const name of required)
      if (!result[name]) throw Error("Missing portable file: " + name);
  return result;
}
function fingerprint(inputs) {
  const hash = crypto.createHash("sha256");
  const add = (name) => hash.update(name + "\0" + digest(name) + "\n");
  for (const input of inputs) {
    if (fs.lstatSync(input).isDirectory())
      files(input, (name, dir) => {
        if (!dir) add(`${input}/${name}`);
      });
    else add(input);
  }
  return hash.digest("hex");
}
const uiInputs = [
  "package.json",
  "package-lock.json",
  "definitions",
  "via-app/package.json",
  "via-app/package-lock.json",
  "via-app/index.html",
  "via-app/vite.config.ts",
  "via-app/src",
  "via-app/types",
  "via-app/public/keypulse.svg",
  "via-app/public/favicon.ico",
  "via-app/public/favicon-16x16.png",
  "via-app/public/favicon-32x32.png",
  "scripts/build-definitions.cjs",
  "scripts/desktop-validators.ts",
  "scripts/package-notices.ts",
  "scripts/desktop-fonts.cjs",
  "scripts/stage-native.cjs",
  "src-tauri/ui",
  "public/renderer-notices.txt",
];
const nativeInputs = [
  "src-tauri/src",
  "src-tauri/Cargo.toml",
  "src-tauri/Cargo.lock",
  "src-tauri/build.rs",
  "src-tauri/tauri.conf.json",
  "src/icon.ico",
  "scripts/native.cjs",
  "scripts/native-notices.cjs",
  "scripts/licenses",
  "scripts/release.cjs",
  "scripts/signing.cjs",
  "scripts/verify-windows.ps1",
  "README.md",
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
  "docs/crush80-interfaces.md",
];
// Audit the emitted HTML and styles, including CSS created after Vite runs.
// Inline SVG namespace URLs are data, not requests. CSP still applies at runtime.
function inspectUI(root) {
  const sizes = new Map(),
    styles = [];
  files(root, (name, dir) => {
    if (dir) return;
    sizes.set(name, fs.statSync(path.join(root, name)).size);
    if (name.endsWith(".css")) styles.push(name);
  });
  const read = (name) => fs.readFileSync(path.join(root, name), "utf8");
  function local(file, raw) {
    const url = raw.trim();
    if (/^(?:data:|#)/i.test(url)) return;
    if (/^(?:[a-z][\w+.-]*:|\/\/)|\\/i.test(url))
      throw Error("External asset in " + file);
    const clean = url.split(/[?#]/)[0];
    const relative = path.posix.normalize(
      clean.startsWith("/")
        ? clean.slice(1)
        : path.posix.join(path.posix.dirname(file), clean),
    );
    if (!sizes.has(relative))
      throw Error("Missing asset in " + file + ": " + relative);
    return relative;
  }
  const entries = new Set();
  for (const [, url] of read("index.html").matchAll(
    /\b(?:href|src)\s*=\s*["']([^"']+)["']/gi,
  )) {
    const name = local("index.html", url);
    if (name?.endsWith(".js")) entries.add(name);
  }
  if (!entries.size) throw Error("Missing desktop scripts");
  for (const name of styles) {
    const css = read(name);
    for (const [, url] of css.matchAll(/@import\s*["']([^"']+)["']/gi))
      local(name, url);
    for (const m of css.matchAll(
      /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi,
    ))
      local(name, m[1] ?? m[2] ?? m[3]);
  }
  return {
    files: sizes.size,
    bytes: [...sizes.values()].reduce((a, b) => a + b, 0),
    entryBytes: [...entries].reduce((n, key) => n + sizes.get(key), 0),
  };
}
const stamp = "out/ui.sha256";
function saveUI() {
  const stats = inspectUI("src-tauri/ui");
  console.log(
    "Desktop UI:",
    stats.files,
    "files,",
    stats.bytes,
    "bytes, HTML-linked scripts:",
    stats.entryBytes,
    "bytes",
  );
  fs.mkdirSync("out", { recursive: true });
  fs.writeFileSync(stamp, fingerprint(uiInputs));
}
function checkUI() {
  const ui = fingerprint(uiInputs);
  if (fs.readFileSync(stamp, "utf8") !== ui)
    throw Error("Stale UI: run npm run build:ui");
  return ui;
}
function checkX64(bytes) {
  if (bytes.length < 64 || bytes.readUInt16LE(0) !== 0x5a4d)
    throw Error("Expected a Windows executable");
  const header = bytes.readUInt32LE(60);
  if (
    header < 64 ||
    header + 26 > bytes.length ||
    bytes.readUInt32LE(header) !== 0x4550 ||
    bytes.readUInt16LE(header + 4) !== 0x8664 ||
    bytes.readUInt16LE(header + 24) !== 0x20b
  )
    throw Error("Expected a Windows x64 PE32+ binary");
}
function buildReceipt(publisher = "") {
  if (
    typeof publisher !== "string" ||
    (publisher && !/^[0-9A-F]{40}$/.test(publisher))
  )
    throw Error("Invalid publisher fingerprint");
  const payloadFiles = inventory(payload);
  for (const file of ["KeyPulse.exe", shim]) {
    if (payloadFiles[file]) checkX64(fs.readFileSync(path.join(payload, file)));
  }
  return {
    version,
    publisher,
    ui: checkUI(),
    native: fingerprint(nativeInputs),
    files: payloadFiles,
  };
}
function checkReceipt(expected, actual, label) {
  if (JSON.stringify(expected) !== JSON.stringify(actual))
    throw Error(`Stale or modified ${label}. Run npm run installer again.`);
}
function savePayload(publisher) {
  fs.writeFileSync(
    `${payload}.json`,
    JSON.stringify(buildReceipt(publisher), null, 2),
  );
}
function checkPayload() {
  const saved = JSON.parse(fs.readFileSync(`${payload}.json`, "utf8"));
  const actual = buildReceipt(saved.publisher);
  checkReceipt(saved, actual, "portable build");
  return actual;
}
function setupReceipt() {
  return {
    build: checkPayload(),
    recipe: fingerprint(["installer", "scripts/installer.cjs"]),
    sha256: digest(installer),
    uninstaller: digest(`${payload}-Uninstall.exe`),
  };
}
function saveInstaller() {
  fs.writeFileSync(
    `${installer}.json`,
    JSON.stringify(setupReceipt(), null, 2),
  );
}
function checkArtifact(artifacts) {
  const binaries = artifacts.filter(
    (a) => a.executable && a.target?.name === "KeyPulse",
  );
  if (
    binaries.length !== 1 ||
    binaries[0].profile?.test ||
    !binaries[0].features?.includes("custom-protocol") ||
    binaries[0].features.some((x) => ["probe", "smoke"].includes(x))
  )
    throw Error("Expected one production KeyPulse executable");
  return binaries[0].executable;
}
module.exports = {
  verifyRelease,
  checkX64,
  digest,
  inspectUI,
  inventory,
  checkReceipt,
  checkArtifact,
  saveUI,
  checkUI,
  savePayload,
  checkPayload,
  saveInstaller,
};
if (require.main === module) {
  process.chdir(path.resolve(__dirname, ".."));
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== "--require-signed"))
    throw Error("Expected --require-signed or no arguments");
  verifyRelease(args.length > 0);
}
function verifyRelease(strict = false) {
  const actual = setupReceipt();
  checkReceipt(
    JSON.parse(fs.readFileSync(`${installer}.json`, "utf8")),
    actual,
    "installer",
  );
  verifyWindows("all", version, actual.build.publisher, strict);
  if (strict && !actual.build.publisher) throw Error("No signed build receipt");
  console.log(
    `Verified ${Object.keys(actual.build.files).length} files. Setup SHA256 ${actual.sha256}`,
  );
  return actual;
}
