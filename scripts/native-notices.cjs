const fs = require("node:fs");
const path = require("node:path");
const { digest } = require("./release.cjs");

// These exact crates omit the license file at the root of their workspace.
// Keep the reviewed notices local so release builds never fetch mutable text.
const extra = new Map([
  [
    "alloc-stdlib 0.3.0",
    [
      "BSD-3-Clause",
      "alloc-stdlib",
      "0a81fd6928ea3b33c8cd484aa4575d50ffb98012",
    ],
  ],
  [
    "selectors 0.41.0",
    ["MPL-2.0", "MPL-2.0", "34d25f741765a0bdb894f8271852e633299352d8"],
  ],
  [
    "webview2-com 0.39.1",
    ["MIT", "webview2-rs", "edc2caf886175ccaebe86078c9cfe1ae2a187328"],
  ],
  [
    "webview2-com-sys 0.39.1",
    ["MIT", "webview2-rs", "edc2caf886175ccaebe86078c9cfe1ae2a187328"],
  ],
  [
    "webview2-com-macros 0.8.1",
    ["MIT", "webview2-rs", "dffa41a8a46d3f5565eefbff2de57d38d399f158"],
  ],
]);
function text(file) {
  const body = new TextDecoder("utf-8", { fatal: true })
    .decode(fs.readFileSync(file))
    .replaceAll("\r\n", "\n")
    .trim();
  if (!body || body.includes("\0"))
    throw Error("Invalid license text: " + file);
  return body;
}
function nativeNotices(graph, host, loader) {
  const deps = graph.packages.filter((d) => d.source);
  if (!deps.length) throw Error("Missing Rust dependency inventory");
  const parts = [
    `Cargo dependency graph for ${host} (${deps.length} packages, including build dependencies)`,
    "",
  ];
  const texts = new Map();
  for (const dep of deps) {
    const title = dep.name + " " + dep.version;
    const dir = path.dirname(dep.manifest_path);
    const files = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter(
        (f) =>
          f.isFile() &&
          /^(licen[cs]e|copying|notice|copyright)([._-].*)?$/i.test(f.name),
      )
      .map((f) => path.join(dir, f.name))
      .sort();
    let source = dep.repository || "";
    if (!files.length) {
      const supplemental = extra.get(title);
      if (
        !supplemental ||
        dep.license !== supplemental[0] ||
        JSON.parse(
          fs.readFileSync(path.join(dir, ".cargo_vcs_info.json"), "utf8"),
        ).git?.sha1 !== supplemental[2]
      )
        throw Error("Review missing Rust license: " + title);
      source += "/tree/" + supplemental[2];
      files.push(path.join(__dirname, "licenses", supplemental[1] + ".txt"));
    }
    parts.push(
      [title, dep.license || dep.license_file || "see source", source].join(
        "  ",
      ),
    );
    for (const file of files) {
      const body = text(file);
      if (!texts.has(body)) texts.set(body, new Set());
      texts.get(body).add(title);
    }
  }
  if (host === "x86_64-pc-windows-gnu" || fs.existsSync(loader)) {
    const bindings = deps.filter((d) => d.name === "webview2-com-sys");
    if (
      bindings.length !== 1 ||
      !fs.existsSync(loader) ||
      digest(loader) !==
        digest(
          path.join(
            path.dirname(bindings[0].manifest_path),
            "x64",
            "WebView2Loader.dll",
          ),
        )
    )
      throw Error("Missing or mismatched x64 WebView2 loader");
    if (
      bindings[0].version !== "0.39.1" ||
      digest(loader) !==
        "86545b66cdb0603bc26b626fb9ad610cb6e71f28d468f5ea66df23b03dda96d5"
    )
      throw Error("Review WebView2 loader version and license");
    parts.push(
      "\nMicrosoft WebView2Loader.dll (x64) from webview2-com-sys " +
        bindings[0].version +
        "  SHA-256 " +
        digest(loader),
      "Microsoft.Web.WebView2 1.0.3800.47 · LICENSE.txt",
      text(path.join(__dirname, "licenses", "webview2-loader.txt")),
    );
  }
  for (const [body, names] of texts)
    parts.push("\n" + [...names].join(", ") + "\n" + body);
  return parts.join("\n") + "\n";
}
function stageNotices(out, graph, host) {
  const rust = nativeNotices(graph, host, path.join(out, "WebView2Loader.dll"));
  const docs = {
    LICENSE: "LICENSE",
    "THIRD_PARTY_NOTICES.md": "THIRD_PARTY_NOTICES.md",
    "FONT-LICENSE.txt": "src-tauri/ui/desktop-fonts/LICENSE",
    "DEPENDENCIES.txt": "public/renderer-notices.txt",
  };
  for (const [name, from] of Object.entries(docs)) {
    text(from);
    fs.copyFileSync(from, path.join(out, name));
  }
  fs.writeFileSync(path.join(out, "RUST-NOTICES.txt"), rust);
  for (const name of [...Object.keys(docs), "RUST-NOTICES.txt"])
    if (fs.statSync(path.join(out, name)).size > 2 * 1024 * 1024)
      throw Error("Document exceeds desktop limit: " + name);
}
module.exports = { nativeNotices, stageNotices };
