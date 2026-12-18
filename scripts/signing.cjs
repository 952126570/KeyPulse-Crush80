// Only explicit signed builds use the current user's Windows certificate store.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
function signingConfig(env = process.env) {
  const thumbprint = (env.KEYPULSE_SIGN_SHA1 || "").toUpperCase();
  if (!/^[0-9A-F]{40}$/.test(thumbprint))
    throw Error("Expected KEYPULSE_SIGN_SHA1 certificate thumbprint");
  const tool = env.KEYPULSE_SIGNTOOL || "";
  if (
    !/^[a-z]:[\\/]/i.test(tool) ||
    path.win32.basename(tool).toLowerCase() !== "signtool.exe"
  )
    throw Error(
      "Set KEYPULSE_SIGNTOOL to the absolute Windows SDK SignTool path",
    );
  const timestamp = URL.parse(env.KEYPULSE_TIMESTAMP_URL || "");
  if (
    timestamp?.protocol !== "https:" ||
    timestamp.username ||
    timestamp.password ||
    timestamp.search ||
    timestamp.hash
  )
    throw Error("Set KEYPULSE_TIMESTAMP_URL to an HTTPS RFC 3161 service");
  return { thumbprint, tool, timestamp: timestamp.href };
}
function sign(file, config, run = execFileSync) {
  const { tool, thumbprint, timestamp } = config;
  const options = { stdio: "inherit", windowsHide: true, timeout: 120000 };
  const target = path.resolve(file);
  run(
    tool,
    [
      "sign",
      "/s",
      "My",
      "/sha1",
      thumbprint,
      "/fd",
      "SHA256",
      "/tr",
      timestamp,
      "/td",
      "SHA256",
      target,
    ],
    options,
  );
  run(tool, ["verify", "/pa", "/all", "/tw", target], options);
}
function verifyWindows(files, version, publisher = "", strict = false) {
  execFileSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-File",
      "scripts/verify-windows.ps1",
      "-Version",
      version,
      "-Scope",
      files,
      ...(publisher ? ["-ExpectedPublisher", publisher] : []),
      ...(strict || publisher ? ["-RequireSigned"] : []),
    ],
    { stdio: "inherit", windowsHide: true, timeout: 120000 },
  );
}
module.exports = { signingConfig, sign, verifyWindows };
// NSIS runs this on its temporary uninstaller before embedding those bytes.
if (require.main === module) {
  const [mode, source, output] = process.argv.slice(2);
  if (
    process.argv.length !== 5 ||
    !["--signed", "--local"].includes(mode) ||
    !/^KeyPulse-\d+\.\d+\.\d+-Uninstall\.exe$/.test(path.basename(output)) ||
    !/^nsis-build-[a-zA-Z0-9]+$/.test(path.basename(path.dirname(output))) ||
    path.dirname(path.dirname(path.resolve(output))) !== path.resolve("out")
  )
    throw Error("Expected NSIS staging paths");
  if (mode === "--signed") sign(source, signingConfig());
  fs.copyFileSync(source, output, fs.constants.COPYFILE_EXCL);
}
