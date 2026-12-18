import fs from "node:fs";
import path from "node:path";

// Collect notices from the module graph, not every package in node_modules.
export function packageNotices(files: string[]) {
  const roots = new Set<string>();
  for (const file of files) {
    const match = file
      .replaceAll("\\", "/")
      .replace(/^\0/, "")
      .match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//);
    if (match && fs.existsSync(path.join(match[1], "package.json")))
      roots.add(match[1]);
  }
  const entries = new Map<string, string>();
  for (const dir of roots) {
    const info = JSON.parse(
      fs.readFileSync(path.join(dir, "package.json"), "utf8"),
    );
    const title = `${info.name} ${info.version}`;
    const files = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter(
        (file) =>
          file.isFile() &&
          /^(licen[cs]e|copying|notice)([.-].*)?$/i.test(file.name),
      );
    const texts = files.map((file) =>
      fs.readFileSync(path.join(dir, file.name), "utf8").trim(),
    );
    const license =
      typeof info.license === "string"
        ? info.license
        : info.license?.type || "See package";
    // These two tarballs declare MIT in package.json and README only.
    if (
      !texts.length &&
      license === "MIT" &&
      ["react-select 5.8.1", "html-parse-stringify 3.0.1"].includes(title)
    ) {
      const credit =
        info.name === "react-select"
          ? "Copyright (c) Jed Watson 2022."
          : "Author: Henrik Joreteg and contributors";
      const mit = fs.readFileSync(path.join(dir, "../react/LICENSE"), "utf8");
      if (!mit.includes("Permission is hereby granted"))
        throw Error("Missing MIT text");
      texts.push(
        credit +
          "\n\n" +
          mit.slice(mit.indexOf("Permission is hereby granted")),
      );
    }
    if (!texts.some(Boolean)) throw Error("No local license text: " + title);
    entries.set(title, [title, license, ...texts].join("\n\n"));
  }
  if (!entries.size) throw Error("Missing dependency inventory");
  return (
    [...entries.values()].sort().join("\n\n" + "=".repeat(72) + "\n\n") + "\n"
  );
}
