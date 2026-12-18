const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");

const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const {
  displayVersion: version,
  version: buildVersion,
} = require("../package.json");
test("public version follows the same release as npm, Cargo and Tauri", () => {
  const [major, minor, patch] = buildVersion.split(".");
  assert.equal(version, [major, minor.padStart(2, "0"), patch].join("."));
  assert.equal(require("../src-tauri/tauri.conf.json").version, buildVersion);
  assert.equal(
    require("../package-lock.json").packages[""].version,
    buildVersion,
  );
  for (const file of ["Cargo.toml", "Cargo.lock"]) {
    const content = fs.readFileSync(
      path.resolve(__dirname, "../src-tauri", file),
      "utf8",
    );
    assert.equal(
      content.match(/name = "keypulse"\s+version = "([^"]+)"/)[1],
      buildVersion,
    );
  }
});
const { signingConfig, sign } = require("../scripts/signing.cjs");
const { checkX64 } = require("../scripts/release.cjs");
const {
  sourceFiles,
  metadata,
  inspectArchives,
} = require("../scripts/distribute.cjs");
const env = {
  KEYPULSE_SIGN_SHA1: "ab".repeat(20),
  KEYPULSE_SIGNTOOL: "C:\\Windows Kits\\x64\\signtool.exe",
  KEYPULSE_TIMESTAMP_URL: "https://timestamp.example/clock",
};
test("release signing requires a chosen certificate, Windows SDK executable and HTTPS timestamp", () => {
  for (const key of Object.keys(env))
    assert.throws(() => signingConfig({ ...env, [key]: "" }), /KEYPULSE_/);
  for (const url of [
    "http://example.org",
    "file:///clock",
    new URL("https://" + ["user", "password"].join(":") + "@example.org").href,
    "https://example.org/?key=secret",
    "https://example.org/#token",
  ])
    assert.throws(
      () => signingConfig({ ...env, KEYPULSE_TIMESTAMP_URL: url }),
      /TIMESTAMP/,
    );
  for (const tool of [
    "signtool.exe",
    ".\\signtool.exe",
    "C:\\other.exe",
    "\\\\host\\share\\signtool.exe",
  ])
    assert.throws(
      () => signingConfig({ ...env, KEYPULSE_SIGNTOOL: tool }),
      /SIGNTOOL/,
    );
  assert.throws(
    () => signingConfig({ ...env, KEYPULSE_SIGN_SHA1: "a".repeat(39) }),
    /SHA1/,
  );
});
test("SignTool receives separate arguments, signs SHA256, verifies all signatures, and stops on error", () => {
  const config = signingConfig(env),
    file = path.resolve("folder with spaces", "键脉.exe");
  const calls = [];
  sign(file, config, (tool, args) => {
    assert.equal(tool, env.KEYPULSE_SIGNTOOL);
    calls.push(args);
  });
  assert.deepEqual(calls, [
    [
      "sign",
      "/s",
      "My",
      "/sha1",
      "AB".repeat(20),
      "/fd",
      "SHA256",
      "/tr",
      env.KEYPULSE_TIMESTAMP_URL,
      "/td",
      "SHA256",
      file,
    ],
    ["verify", "/pa", "/all", "/tw", file],
  ]);
  for (const fail of ["sign", "verify"]) {
    const done = [];
    assert.throws(
      () =>
        sign(file, config, (_, args) => {
          done.push(args[0]);
          if (args[0] === fail) throw Error("failed " + fail);
        }),
      /failed/,
    );
    assert.deepEqual(done, fail === "sign" ? ["sign"] : ["sign", "verify"]);
  }
});
test("a signed release with no certificate never starts building or falls back to unsigned", () => {
  const result = require("node:child_process").spawnSync(
    process.execPath,
    ["scripts/distribute.cjs", "--signed"],
    { env: { ...process.env, KEYPULSE_SIGN_SHA1: "" }, encoding: "utf8" },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Expected KEYPULSE_SIGN_SHA1/);
  assert.equal(result.stdout, "");
});
test("x64 release rejects truncated, 32-bit and ARM binaries", () => {
  const pe = Buffer.alloc(160);
  pe.write("MZ");
  pe.writeUInt32LE(80, 60);
  pe.write("PE", 80);
  pe.writeUInt16LE(0x8664, 84);
  pe.writeUInt16LE(0x20b, 104);
  checkX64(pe);
  for (const length of [0, 62, 64, 90, 105])
    assert.throws(() => checkX64(pe.subarray(0, length)), /Windows/);
  for (const [offset, value] of [
    [0, 0],
    [60, 0xffffffff],
    [80, 55],
    [84, 0x14c],
    [84, 0xaa64],
    [104, 0x10b],
  ]) {
    const broken = Buffer.from(pe);
    broken.writeUInt32LE(value, offset);
    assert.throws(() => checkX64(broken), /Windows/);
  }
});
test("source distribution inventory omits unused font binaries and rejects collisions and symlinks", () => {
  const hash = "c".repeat(40);
  const item = (name) => `100644 blob ${hash}    102\t${name}\0`;
  assert.deepEqual(
    sourceFiles(item("docs/空 格.md") + item("via-app/public/fonts/test.ttf")),
    [{ name: `KeyPulse-${version}/docs/空 格.md`, size: 102, hash }],
  );
  for (const bad of [
    item("a") + item("A"),
    item("a/b") + item("a/b"),
    item("a/../b"),
    item("C:/other"),
    item("link").replace("100644", "120000"),
  ])
    assert.throws(() => sourceFiles(bad));
  const receipt = {
    build: { publisher: "", files: { "KeyPulse.exe": "exe" } },
    sha256: "setup",
    uninstaller: "remove",
  };
  assert.equal(metadata(hash, receipt).publisherThumbprint, null);
  receipt.build.publisher = env.KEYPULSE_SIGN_SHA1;
  assert.deepEqual(metadata(hash, receipt), {
    version,
    revision: hash,
    platform: "windows-x64",
    publisherThumbprint: env.KEYPULSE_SIGN_SHA1,
    setupSHA256: "setup",
    uninstallerSHA256: "remove",
    portableFiles: { "KeyPulse.exe": "exe" },
  });
});
test(
  "ZIP inspection distinguishes same-length edits, extra and missing files without extracting them",
  { skip: process.platform !== "win32" },
  (t) => {
    fs.mkdirSync("out", { recursive: true });
    const dir = fs.mkdtempSync(path.resolve("out/keypulse-dist-"));
    t.after(() => {
      for (const f of ["a.txt", "portable.zip", "source.zip"]) {
        const file = path.join(dir, f);
        if (fs.existsSync(file)) fs.unlinkSync(file);
      }
      fs.rmdirSync(dir);
    });
    fs.writeFileSync(path.join(dir, "a.txt"), "abc");
    execFileSync(
      "tar.exe",
      ["-a", "-cf", path.join(dir, "source.zip"), "-C", dir, "a.txt"],
      { windowsHide: true },
    );
    const member = {
      name: "a.txt",
      size: 3,
      hash: crypto.createHash("sha256").update("abc").digest("hex"),
    };
    const plan = {
      sourceName: "source.zip",
      portableName: "portable.zip",
      source: [
        {
          ...member,
          hash: crypto.createHash("sha1").update("blob 3\0abc").digest("hex"),
        },
      ],
      portable: [member],
    };
    inspectArchives(dir, plan, true);
    const extract = path.join(dir, "verified");
    const output = path.join(extract, "a.txt");
    try {
      inspectArchives(dir, { ...plan, extract });
      assert.equal(fs.readFileSync(output, "utf8"), "abc");
      fs.writeFileSync(output, "keep");
      assert.throws(() => inspectArchives(dir, { ...plan, extract }));
      assert.equal(fs.readFileSync(output, "utf8"), "keep");
    } finally {
      if (fs.existsSync(output)) fs.unlinkSync(output);
      if (fs.existsSync(extract)) fs.rmdirSync(extract);
    }
    for (const [change, reason] of [
      [
        { portable: [{ ...member, hash: "b".repeat(64) }] },
        /ZIP content mismatch/,
      ],
      [
        { source: [{ ...member, hash: "b".repeat(40) }] },
        /ZIP content mismatch/,
      ],
      [{ portable: [] }, /Unexpected or duplicate/],
      [
        { source: [...plan.source, { ...member, name: "absent" }] },
        /Missing entries/,
      ],
    ]) {
      assert.throws(
        () => inspectArchives(dir, { ...plan, ...change }),
        (error) => reason.test(String(error.stderr).replace(/\r?\n\s*/g, "")),
      );
    }
  },
);
