// Start with a clean commit. Build and test before making the distribution visible.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const {
  version: buildVersion,
  displayVersion: version,
} = require("../package.json");
if (
  !/^\d+\.\d{2,}\.\d+$/.test(version) ||
  version.split(".").map(Number).join(".") !== buildVersion
)
  throw Error("Display and build versions must agree");
const {
  digest,
  inventory,
  checkReceipt,
  verifyRelease,
} = require("./release.cjs");
const { signingConfig } = require("./signing.cjs");
const base = `KeyPulse-${version}`;
const root = `out/KeyPulse-${buildVersion}`;
const folder = "KeyPulse-win32-x64";
const setup = `${base}-x64-Setup.exe`;
const portableName = `${folder}-${version}.zip`;
const sourceName = `${base}-source.zip`;
const manifest = "release.json";
const sums = "SHA256SUMS.txt";
const names = [setup, portableName, sourceName, manifest];
const git = (...args) =>
  execFileSync("git", args, {
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
function cleanRevision() {
  if (git("status", "--porcelain", "--untracked-files=all").trim())
    throw Error("Release requires a clean commit");
  const revision = git("rev-parse", "--verify", "HEAD").trim();
  if (!/^[0-9a-f]{40}$/.test(revision))
    throw Error("Expected Git SHA-1 commit");
  return revision;
}
function sourceFiles(tree) {
  const seen = new Set();
  return tree
    .split("\0")
    .filter(Boolean)
    .flatMap((line) => {
      const match =
        /^100(?:644|755) blob ([a-f0-9]{40}) +([0-9]+)\t([^\r\n]+)$/.exec(line);
      if (!match) throw Error("Expected a regular source file");
      const [, hash, size, name] = match;
      if (name.startsWith("via-app/public/fonts/")) return [];
      if (
        name
          .split("/")
          .some(
            (p) => !p || p === "." || p === ".." || /[\\:\x00-\x1f]/.test(p),
          ) ||
        seen.has(name.toLowerCase())
      )
        throw Error("Unexpected or duplicate source path");
      seen.add(name.toLowerCase());
      return [{ name: `${base}/${name}`, size: Number(size), hash }];
    });
}
function archivePlan(revision, receipt) {
  const source = sourceFiles(git("ls-tree", "-rlz", revision));
  if (!source.length) throw Error("Missing source files");
  const portable = Object.entries(receipt.build.files).map(([name, hash]) => ({
    name: `${folder}/${name}`,
    hash,
    size: fs.statSync(path.join(root, name)).size,
  }));
  return { source, portable, sourceName, portableName };
}
function inspectArchives(dir, plan, create = false) {
  execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-File",
      "scripts/archive.ps1",
      "-Directory",
      dir,
      ...(create ? ["-CreatePortable"] : []),
    ],
    {
      input: JSON.stringify(plan),
      stdio: ["pipe", "inherit", "pipe"],
      windowsHide: true,
    },
  );
}
function metadata(revision, receipt) {
  return {
    version,
    revision,
    platform: "windows-x64",
    publisherThumbprint: receipt.build.publisher || null,
    setupSHA256: receipt.sha256,
    uninstallerSHA256: receipt.uninstaller,
    portableFiles: receipt.build.files,
  };
}
function checksums(dir) {
  return names
    .map((name) => `${digest(path.join(dir, name))}  ${name}\n`)
    .join("");
}
function checkBundle(dir, revision, receipt, create = false) {
  const find = (name) => path.join(dir, name);
  const entries = new Set([...names, sums, folder]);
  if (
    fs.lstatSync(dir).isSymbolicLink() ||
    fs.readdirSync(dir).some((name) => !entries.has(name))
  )
    throw Error("Unexpected distribution entry");
  checkReceipt(receipt.build.files, inventory(find(folder)), "portable copy");
  if (digest(find(setup)) !== receipt.sha256)
    throw Error("Installer copy mismatch");
  if (!create)
    for (const name of [sourceName, portableName, manifest]) digest(find(name));
  const plan = archivePlan(revision, receipt);
  inspectArchives(dir, plan, create);
  const info = JSON.stringify(metadata(revision, receipt), null, 2) + "\n";
  if (create) {
    fs.writeFileSync(find(manifest), info, { flag: "wx" });
    fs.writeFileSync(find(sums), checksums(dir), { flag: "wx" });
  }
  digest(find(sums));
  if (
    fs.readFileSync(find(manifest), "utf8") !== info ||
    fs.readFileSync(find(sums), "utf8") !== checksums(dir)
  )
    throw Error("Distribution metadata or checksum mismatch");
}
function stage(dir, revision, receipt) {
  fs.copyFileSync(
    `out/KeyPulse-${buildVersion}-x64-Setup.exe`,
    path.join(dir, setup),
    fs.constants.COPYFILE_EXCL,
  );
  for (const name of Object.keys(receipt.build.files)) {
    const to = path.join(dir, folder, name);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(root, name), to, fs.constants.COPYFILE_EXCL);
  }
  git(
    "-c",
    "core.autocrlf=false",
    "-c",
    "core.eol=lf",
    "archive",
    "--format=zip",
    `--prefix=${base}/`,
    `--output=${path.join(dir, sourceName)}`,
    revision,
  );
  checkBundle(dir, revision, receipt, true);
}
function build(signed) {
  const run = (...args) =>
    execFileSync(process.execPath, args, {
      stdio: "inherit",
      windowsHide: true,
    });
  const npm = process.env.npm_execpath;
  if (!npm) throw Error("Run this command through npm");
  run(npm, "run", "build:ui");
  run(npm, "test");
  for (const mode of ["test", "smoke"]) run("scripts/native.cjs", mode);
  const args = signed ? ["--signed"] : [];
  run("scripts/native.cjs", "package", ...args);
  run("scripts/installer.cjs", ...args);
  run("scripts/installer.cjs", "--test");
}
// Rebuild only this clean commit's checked bundle. Never run a user-supplied ZIP.
function rebuild(dir, revision, receipt) {
  const npm = process.env.npm_execpath;
  if (!npm) throw Error("Run this command through npm");
  const temp = fs.realpathSync(require("node:os").tmpdir());
  const scratch = fs.mkdtempSync(path.join(temp, "kp-source-"));
  const cwd = path.join(scratch, base);
  try {
    inspectArchives(dir, {
      ...archivePlan(revision, receipt),
      extract: scratch,
    });
    const env = {
      ...process.env,
      CARGO_TARGET_DIR: path.join(scratch, "target"),
      INIT_CWD: cwd,
    };
    // Do not satisfy missing dependencies from the original checkout.
    delete env.NODE_PATH;
    for (const key of Object.keys(env)) {
      if (key.toLowerCase() === "path")
        env[key] = env[key]
          .split(path.delimiter)
          .filter((item) => !/[\\/]node_modules[\\/]\.bin[\\/]?$/i.test(item))
          .join(path.delimiter);
    }
    const run = (...args) =>
      execFileSync(process.execPath, [npm, ...args], {
        cwd,
        env,
        windowsHide: true,
        stdio: "inherit",
      });
    const ci = [
      "ci",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--prefer-offline",
    ];
    run(...ci);
    run("--prefix", "via-app", ...ci);
    fs.mkdirSync(path.join(cwd, "out"), { recursive: true });
    const tools = "out/nsis-3.13.zip";
    if (fs.existsSync(tools))
      fs.copyFileSync(tools, path.join(cwd, tools), fs.constants.COPYFILE_EXCL);
    run("run", "installer");
    run("run", "verify:release");
    const entries = (root) =>
      fs
        .readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((item) => item.isFile())
        .map((item) =>
          path.relative(root, path.join(item.parentPath, item.name)),
        )
        .sort();
    const ui = "src-tauri/ui";
    const assets = entries(ui);
    checkReceipt(assets, entries(path.join(cwd, ui)), "rebuilt UI inventory");
    for (const item of assets) {
      const file = path.join(ui, item);
      if (digest(file) !== digest(path.join(cwd, file)))
        throw Error("Rebuilt asset differs: " + item);
    }
    const rebuilt = inventory(path.join(cwd, root));
    checkReceipt(
      Object.keys(receipt.build.files),
      Object.keys(rebuilt),
      "rebuilt file list",
    );
    for (const name of Object.keys(rebuilt)) {
      if (name === "KeyPulse.exe") continue; // Build timestamps and signatures can differ.
      if (name === "WebView2Loader.dll") {
        if (rebuilt[name] !== receipt.build.files[name])
          throw Error("Rebuilt loader differs");
      } else {
        const text = (file) =>
          fs.readFileSync(file, "utf8").replaceAll("\r\n", "\n");
        if (text(path.join(root, name)) !== text(path.join(cwd, root, name)))
          throw Error("Rebuilt document differs: " + name);
      }
    }
    if (cleanRevision() !== revision)
      throw Error("Source changed while rebuilding");
    console.log(
      `Source rebuild verified ${assets.length} desktop assets and package documents at ${revision}`,
    );
  } finally {
    if (
      path.dirname(scratch) !== temp ||
      !/^kp-source-[\w-]{6}$/.test(path.basename(scratch)) ||
      fs.lstatSync(scratch).isSymbolicLink() ||
      fs.realpathSync(scratch) !== scratch
    )
      throw Error("Unexpected rebuild directory");
    fs.rmSync(scratch, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 300,
    });
    if (fs.existsSync(scratch))
      throw Error("Rebuild directory still present: " + scratch);
  }
}
function main(args) {
  const [mode, flag, destination] = args;
  if (
    !["--local", "--signed", "--verify", "--rebuild"].includes(mode) ||
    !(
      args.length === 1 ||
      (args.length === 3 && flag === "--dest" && destination)
    )
  )
    throw Error(
      "Expected --local, --signed, --verify or --rebuild, optionally followed by --dest <parent>",
    );
  const signed = mode === "--signed";
  const signer = signed ? signingConfig() : null;
  if (signer && !fs.statSync(signer.tool).isFile())
    throw Error("Missing Windows SDK SignTool");
  const expected = signer?.thumbprint || "";
  const revision = cleanRevision();
  require("./audit-source.cjs").auditSource(revision);
  const parent = path.resolve(destination || "out/distribution");
  const dir = path.join(parent, base);
  if (mode === "--verify" || mode === "--rebuild") {
    const receipt = verifyRelease();
    checkBundle(dir, revision, receipt);
    if (mode === "--rebuild") rebuild(dir, revision, receipt);
    console.log(`Verified ${dir} at ${revision}`);
    return;
  }
  if (fs.existsSync(dir)) throw Error("Distribution already exists: " + dir);
  if (destination && !fs.statSync(parent).isDirectory())
    throw Error("Expected an existing destination directory");
  build(signed);
  const receipt = verifyRelease(signed);
  if (receipt.build.publisher !== expected || cleanRevision() !== revision)
    throw Error("Publisher or source changed during build");
  if (!destination) fs.mkdirSync(parent, { recursive: true });
  const pending = fs.mkdtempSync(path.join(parent, `.${base}-staging-`));
  try {
    stage(pending, revision, receipt);
    if (cleanRevision() !== revision || fs.existsSync(dir))
      throw Error("Source or destination changed while bundling");
    fs.renameSync(pending, dir);
  } catch (error) {
    console.error(`Unpublished staging directory: ${pending}`);
    throw error;
  }
  console.log(`Verified ${dir} at ${revision}`);
}
module.exports = { sourceFiles, inspectArchives, checkBundle, stage, metadata };
if (require.main === module) {
  process.chdir(path.resolve(__dirname, ".."));
  main(process.argv.slice(2));
}
