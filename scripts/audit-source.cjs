// SPDX-License-Identifier: GPL-3.0-only
// Inspect the actual Git blobs. Never echo a suspected secret in build logs.
const { execFileSync } = require("node:child_process");
function inspect(name, bytes) {
  if (
    /(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.pypirc|id_(?:rsa|ed25519)|node_modules|target|\.git)(?:\/|$)|\.(?:pfx|p12|pem|key|bin|hex|rom|uf2|dfu|exe|dll|zip|7z|rar|log|mp4|glb|otf|ttf|woff2?)$|^via-app\/src\/(?:app\.icns|assets\/images\/chippy_600\.png)$|^definitions\/Crush80-.*\.json$|^via-app\/public\/(?:fonts|images)\//i.test(
      name,
    )
  )
    throw Error("Review restricted source path: " + name);
  if (bytes.length > 8 * 1024 * 1024)
    throw Error("Review large source file: " + name);
  const text = bytes.toString("utf8");
  if (
    /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[\w]{50,}|AKIA[A-Z0-9]{16})\b|https?:\/\/[^\s/<>:]+:[^\s/<>]+@/i.test(
      text,
    )
  )
    throw Error("Review credential in " + name);
  if (
    /(?:[a-z]:[\\/]+(?:users|codex|xwechat_files)[\\/]+|\/(?:Users|home)\/)[^\s/\\]+[\\/]/i.test(
      text,
    )
  )
    throw Error("Review personal path in " + name);
}
function auditSource(revision = "HEAD") {
  const git = (args, input) =>
    execFileSync("git", args, {
      input,
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
    });
  const entries = git(["ls-tree", "-rz", revision])
    .toString()
    .split("\0")
    .filter(Boolean)
    .map((line) => {
      const m = /^100(?:644|755) blob ([a-f0-9]{40})\t([^\r\n]+)$/.exec(line);
      if (!m) throw Error("Unexpected source tree entry");
      return { hash: m[1], name: m[2] };
    });
  if (!entries.length) throw Error("Empty source tree");
  const raw = git(
    ["cat-file", "--batch"],
    entries.map((e) => e.hash + "\n").join(""),
  );
  let off = 0;
  for (const { hash, name } of entries) {
    const end = raw.indexOf(10, off);
    const header = raw.toString("ascii", off, end).split(" ");
    const size = Number(header[2]);
    if (
      end < off ||
      header[0] !== hash ||
      header[1] !== "blob" ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      raw[end + 1 + size] !== 10
    )
      throw Error("Invalid Git blob: " + name);
    inspect(name, raw.subarray(end + 1, end + 1 + size));
    off = end + 2 + size;
  }
  if (off !== raw.length) throw Error("Unexpected Git data");
  console.log("Source checks passed for " + entries.length + " files");
}
module.exports = { inspect, auditSource };
if (require.main === module) auditSource();
