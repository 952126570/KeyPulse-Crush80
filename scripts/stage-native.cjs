const fs = require("node:fs");
const path = require("node:path");
const bundleFonts = require("./desktop-fonts.cjs");
const out = path.resolve(__dirname, "../src-tauri/ui");
const files = JSON.parse(fs.readFileSync("public/desktop-files.json", "utf8"));
for (const name of ["index.html", "keypulse.svg", "definitions/hash.json"]) {
  if (!files.includes(name)) throw Error("Missing desktop resource " + name);
}
if (fs.existsSync(out) && fs.lstatSync(out).isSymbolicLink())
  throw Error("Unsafe output directory");
// Clear only the generated directory. Node on Windows may leave a stale tree
// when recursive removal encounters non-ASCII paths.
if (fs.existsSync(out)) {
  for (const entry of fs
    .readdirSync(out, { recursive: true, withFileTypes: true })
    .reverse()) {
    const item = path.join(entry.parentPath, entry.name);
    if (entry.isSymbolicLink()) throw Error("Unexpected link in generated UI");
    if (entry.isFile()) fs.unlinkSync(item);
    else if (entry.isDirectory()) fs.rmdirSync(item);
    else throw Error("Unexpected resource");
  }
}
for (const name of files) {
  if (
    !name
      .split("/")
      .every((part) => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(part))
  )
    throw Error("Invalid resource path");
  const dest = path.join(out, name);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(path.join("public", name), dest);
}
bundleFonts(out, "desktop-fonts");
require("./release.cjs").saveUI();
