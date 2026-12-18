const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const checks = require("./release.cjs");
const mode = process.argv[2];
const signing = require("./signing.cjs");
if (
  process.argv.length > 3 &&
  !(
    mode === "package" &&
    process.argv.length === 4 &&
    process.argv[3] === "--signed"
  )
)
  throw Error("Unexpected native build arguments");
const signer = process.argv[3] === "--signed" ? signing.signingConfig() : null;
const pkg = require("../package.json");
const manifest = "src-tauri/Cargo.toml";
const common = ["--locked", "--manifest-path", manifest];
// Encoded flags keep paths containing spaces intact. Keep caller flags first.
const flags =
  process.env.CARGO_ENCODED_RUSTFLAGS?.split("\x1f") ??
  (process.env.RUSTFLAGS || "").split(/\s+/).filter(Boolean);
for (const [directory, alias] of [
  [process.cwd(), "/keypulse"],
  [process.env.CARGO_HOME || path.join(os.homedir(), ".cargo"), "/cargo"],
  [process.env.RUSTUP_HOME || path.join(os.homedir(), ".rustup"), "/rustup"],
  [process.env.CARGO_TARGET_DIR || "src-tauri/target", "/target"],
])
  flags.push(`--remap-path-prefix=${path.resolve(directory)}=${alias}`);
process.env.CARGO_ENCODED_RUSTFLAGS = flags.filter(Boolean).join("\x1f");
const cargo = (args) =>
  execFileSync("cargo", args, {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
const release = path.resolve(
  process.env.CARGO_TARGET_DIR || "src-tauri/target",
  "release",
);
const exe = path.join(release, "KeyPulse.exe");
const test = ["probe", "smoke"].includes(mode);
if (
  !["package", "run", "test", "devices", "probe", "smoke", "build"].includes(
    mode,
  )
)
  throw Error("Unknown native task");
if (process.platform !== "win32")
  throw Error("The native host currently targets Windows");
if (
  require("../src-tauri/tauri.conf.json").version !== pkg.version ||
  !fs.readFileSync(manifest, "utf8").includes('version = "' + pkg.version + '"')
)
  throw Error("Version mismatch");
if (mode === "test" || mode === "devices") {
  // GNU builds load the WebView2 shim from the release directory.
  const output = cargo([
    "test",
    "--release",
    "--no-run",
    "--message-format=json",
    ...common,
  ]);
  const tests = output
    .trim()
    .split("\n")
    .map(JSON.parse)
    .filter(
      (x) => x.profile?.test && x.target?.name === "KeyPulse" && x.executable,
    );
  if (tests.length !== 1) throw Error("Missing native tests");
  // Place the GNU WebView2 shim next to the test binary, as in the portable build.
  const binary = tests[0].executable;
  const shim = path.join(release, "WebView2Loader.dll");
  const beside = path.join(path.dirname(binary), path.basename(shim));
  if (fs.existsSync(shim) && path.resolve(shim) !== path.resolve(beside))
    fs.copyFileSync(shim, beside);
  execFileSync(
    binary,
    mode === "devices"
      ? [
          "--ignored",
          "--exact",
          "hid::tests::enumerate_connected",
          "--nocapture",
        ]
      : [],
    { stdio: "inherit" },
  );
  process.exit(0);
}
if (mode === "package") {
  checks.checkUI();
  const result = cargo([
    "build",
    "--release",
    "--message-format=json-render-diagnostics",
    ...common,
  ]);
  const binary = checks.checkArtifact(
    result.trim().split("\n").map(JSON.parse),
  );
  if (path.resolve(binary) !== exe) throw Error("Unexpected Cargo binary path");
} else
  execFileSync(
    "cargo",
    ["build", "--release", ...common, ...(test ? ["--features", mode] : [])],
    { stdio: "inherit" },
  );
if (mode === "build") process.exit(0);
function notices(folder) {
  const host = execFileSync("rustc", ["-vV"], { encoding: "utf8" }).match(
    /host: (\S+)/,
  )[1];
  const graph = JSON.parse(
    cargo([
      "metadata",
      "--format-version",
      "1",
      "--filter-platform",
      host,
      ...common,
    ]),
  );
  require("./native-notices.cjs").stageNotices(folder, graph, host);
}
const out = test
  ? fs.mkdtempSync(path.join(os.tmpdir(), "keypulse-" + mode + "-"))
  : path.resolve(
      "out",
      mode === "run" ? "desktop-dev" : "KeyPulse-" + pkg.version,
    );
fs.mkdirSync(out, { recursive: true });
if (!test) checks.inventory(out, false);
const copy = (from, to = path.basename(from)) =>
  fs.copyFileSync(from, path.join(out, to));
const executable = test ? `KeyPulse-${mode}.exe` : "KeyPulse.exe";
copy(exe, executable);
const loader = path.join(release, "WebView2Loader.dll");
if (fs.existsSync(loader)) copy(loader);
else if (fs.existsSync(path.join(out, "WebView2Loader.dll")))
  throw Error("Stale WebView2 loader in output directory");
if (test) {
  const log = path.join(out, "test.log");
  try {
    if (mode === "smoke") notices(out);
    execFileSync(path.join(out, executable), [], {
      timeout: mode === "smoke" ? 85000 : 55000,
      env: { ...process.env, KEYPULSE_SMOKE_DIR: out },
    });
    if (!fs.readFileSync(log, "utf8").trim().endsWith("PASS"))
      throw Error("Native smoke failed");
  } finally {
    if (fs.existsSync(log)) console.log(fs.readFileSync(log, "utf8"));
    if (fs.existsSync(path.join(out, "timeout.log")))
      console.error("Native " + mode + " exceeded the test time limit");
    // Remove only this invocation's private WebView profile, after child exit.
    const parent = fs.realpathSync(os.tmpdir());
    const resolved = fs.realpathSync(out);
    if (
      path.dirname(resolved) !== parent ||
      path.basename(resolved) !== path.basename(out) ||
      fs.lstatSync(out).isSymbolicLink()
    )
      throw Error("Unexpected test directory");
    // WebView2 child processes can still hold profile files after host exit.
    for (let attempt = 0; attempt < 24; attempt++) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
      if (!fs.existsSync(resolved)) break;
      if (
        fs.realpathSync(resolved) !== resolved ||
        fs.lstatSync(resolved).isSymbolicLink()
      )
        throw Error("Test directory changed");
      try {
        fs.rmSync(resolved, { recursive: true, force: true });
        if (!fs.existsSync(resolved)) break;
      } catch (error) {
        if (!["EPERM", "EBUSY", "ENOTEMPTY", "EACCES"].includes(error.code))
          throw error;
      }
    }
    if (fs.existsSync(resolved))
      throw Error("Test profile still present: " + resolved);
  }
  process.exit(0);
}
notices(out);
if (mode === "run") {
  execFileSync(path.join(out, "KeyPulse.exe"), [], { stdio: "inherit" });
  process.exit(0);
}
// Keep local links in the repository. The small Windows package omits the gallery and developer docs.
const repo = "https://github.com/952126570/KeyPulse-Crush80";
const readme = fs
  .readFileSync("README.md", "utf8")
  .replace(
    /\]\((docs\/screenshots\/[\w.-]+\.png|docs\/BUILD\.md|CHANGELOG\.md|PRIVACY\.md|CONTRIBUTING\.md|SECURITY\.md)\)/g,
    (_, file) =>
      `](${repo}/${file.endsWith(".png") ? "raw" : "blob"}/v${pkg.displayVersion}/${file})`,
  );
fs.writeFileSync(path.join(out, "README.md"), readme);
fs.mkdirSync(path.join(out, "docs"), { recursive: true });
copy("docs/crush80-interfaces.md", "docs/crush80-interfaces.md");
if (signer) signing.sign(path.join(out, "KeyPulse.exe"), signer);
signing.verifyWindows("app", pkg.version, signer?.thumbprint);
checks.savePayload(signer?.thumbprint);
console.log(out);
