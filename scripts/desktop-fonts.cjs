const fs = require("fs"),
  path = require("path");
const FONT_BUNDLES = [
  { pkg: "@fontsource/fira-sans", weights: [300, 400, 500, 700] },
  { pkg: "@fontsource/fira-sans-condensed", weights: [300, 400, 500] },
];

module.exports = function bundleFonts(outDir, folder = "fonts") {
  const fontsDir = path.join(outDir, folder);
  const filesDir = path.join(fontsDir, "files");
  fs.mkdirSync(filesDir, { recursive: true });

  const cssChunks = [];
  const licenses = new Set();

  for (const { pkg, weights } of FONT_BUNDLES) {
    const pkgDir = path.dirname(require.resolve(`${pkg}/package.json`));

    const body = fs.readFileSync(path.join(pkgDir, "LICENSE"), "utf8");
    if (!body.trim()) throw Error("Missing font license for " + pkg);
    licenses.add(body);
    for (const weight of weights) {
      const rawCss = fs.readFileSync(
        path.join(pkgDir, `${weight}.css`),
        "utf8",
      );
      // The Windows shell uses Segoe UI / YaHei. Keep Fira for the legacy
      // controls' Latin labels, with OS fallback for other scripts.
      const css =
        folder === "desktop-fonts"
          ? rawCss
              .split(/(?=\/\* fira-)/)
              .filter((block) =>
                /-latin(?:-ext)?-\d+-normal\.woff2/.test(block),
              )
              .join("")
          : rawCss;
      if (!css.includes(".woff2"))
        throw Error("Missing font subset for " + pkg);
      const woff2OnlyCss = css.replace(
        /,\s*url\(\.\/files\/[^)]+\.woff\)\s*format\(['"]woff['"]\)/g,
        "",
      );
      cssChunks.push(woff2OnlyCss);

      for (const match of woff2OnlyCss.matchAll(
        /url\(\.\/files\/([^)]+\.woff2)\)/g,
      )) {
        const fileName = match[1];
        fs.copyFileSync(
          path.join(pkgDir, "files", fileName),
          path.join(filesDir, fileName),
        );
      }
    }
  }

  fs.writeFileSync(path.join(fontsDir, "LICENSE"), [...licenses].join("\n\n"));
  fs.writeFileSync(path.join(fontsDir, "fonts.css"), cssChunks.join("\n"));
};
