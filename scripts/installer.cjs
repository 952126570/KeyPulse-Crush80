const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { version, displayVersion } = require("../package.json");
const root = path.resolve(__dirname, "..");
process.chdir(root);
if (process.platform !== "win32" || !/^\d+\.\d+\.\d+$/.test(version))
  throw Error("Windows and a stable version are required");
const archive = "out/nsis-3.13.zip";
const expected =
  "ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8";
const url =
  "https://github.com/tauri-apps/binary-releases/releases/download/nsis-3.13/nsis-3.13.zip";
const run = (exe, args) =>
  execFileSync(exe, args, {
    stdio: "inherit",
    windowsHide: true,
    timeout: 300000,
  });
const payload = `out/KeyPulse-${version}`;
if (!fs.existsSync(`${payload}/KeyPulse.exe`))
  throw Error("Run npm run package first");
const checks = require("./release.cjs");
const signing = require("./signing.cjs");
const test = process.argv[2] === "--test";
if (
  process.argv.length > 3 ||
  (process.argv.length === 3 && !test && process.argv[2] !== "--signed")
)
  throw Error("Unknown installer option");
const signer = process.argv[2] === "--signed" ? signing.signingConfig() : null;
const build = checks.checkPayload();
if (!test && build.publisher !== (signer?.thumbprint || ""))
  throw Error("Inconsistent signing mode or publisher");
if (!fs.existsSync(archive))
  run("curl.exe", [
    "--proto",
    "=https",
    "--proto-redir",
    "=https",
    "-fLsS",
    "--retry",
    "2",
    url,
    "-o",
    archive,
  ]);
if (
  crypto.createHash("sha256").update(fs.readFileSync(archive)).digest("hex") !==
  expected
)
  throw Error(
    "NSIS checksum mismatch. Check out/nsis-3.13.zip before rebuilding.",
  );
// On Windows recursive rm can silently leave trees in non-ASCII paths.
function cleanStage(dir, prefix) {
  const parent = path.join(root, "out");
  if (
    path.dirname(dir) !== parent ||
    !path.basename(dir).startsWith(prefix) ||
    fs.realpathSync(dir) !== dir
  )
    throw Error("Unexpected NSIS staging path");
  function removeTree(current) {
    if (
      fs.lstatSync(current).isSymbolicLink() ||
      fs.realpathSync(current) !== current
    )
      throw Error("Unexpected link in NSIS staging");
    for (const item of fs.readdirSync(current, { withFileTypes: true })) {
      const name = path.join(current, item.name);
      if (item.isFile()) fs.unlinkSync(name);
      else if (item.isDirectory()) removeTree(name);
      else throw Error("Unexpected entry in NSIS staging");
    }
    fs.rmdirSync(current);
  }
  removeTree(dir);
}
const tools = fs.mkdtempSync(path.resolve("out/nsis-build-"));
const id = crypto.randomUUID();
const folder = test ? fs.mkdtempSync(path.resolve("out/安装验证-")) : "out";
const compile = (v) => {
  const output = path.join(folder, `KeyPulse-${v}-x64-Setup.exe`);
  const uninstaller = `KeyPulse-${v}-Uninstall.exe`;
  const copy = path.join(tools, uninstaller);
  run(path.join(tools, "nsis-3.13/Bin/makensis.exe"), [
    "/V2",
    "/WX",
    "/NOCD",
    "/INPUTCHARSET",
    "UTF8",
    `/DVERSION=${v}`,
    `/DDISPLAY_VERSION=${v === version ? displayVersion : v}`,
    `/DPAYLOAD=${path.normalize(payload)}`,
    `/DOUTPUT=${output}`,
    `/DNODE_EXE=${process.execPath}`,
    `/DSIGN_MODE=${signer ? "--signed" : "--local"}`,
    `/DUNINSTALL_COPY=${copy}`,
    ...(test ? [`/DTEST_ROOT=${folder}`, `/DTEST_ID=${id}`] : []),
    "installer/keypulse.nsi",
  ]);
  fs.copyFileSync(copy, path.join(folder, uninstaller));
  if (signer) signing.sign(output, signer);
  console.log(output);
};
try {
  run("tar.exe", ["-xf", archive, "-C", tools]);
  compile(version);
  if (!test) {
    signing.verifyWindows("all", version, signer?.thumbprint);
    checks.saveInstaller();
  }
  if (test) {
    compile("0.0.1");
    run("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-File",
      "scripts/test-installer.ps1",
      "-Folder",
      folder,
      "-Id",
      id,
      "-Version",
      version,
    ]);
    cleanStage(folder, "安装验证-");
  }
} finally {
  cleanStage(tools, "nsis-build-");
}
