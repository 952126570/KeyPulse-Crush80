import { packageNotices } from "./scripts/package-notices";
import fs from "fs";
import path from "path";
import { defineConfig, type Plugin } from "vite";

function bundleFontsPlugin(): Plugin {
  return {
    name: "bundle-fontsource-fonts",
    writeBundle(options) {
      const outDir = options.dir;
      if (!outDir) return;

      require("./scripts/desktop-fonts.cjs")(outDir);
    },
  };
}

// https://vitejs.dev/config
export default defineConfig({
  publicDir: false,
  plugins: [
    bundleFontsPlugin(),
    {
      name: "keypulse-desktop-files",
      writeBundle(options, bundle) {
        if (!options.dir) throw Error("Missing main output directory");
        const modules = Object.values(bundle).flatMap((file) =>
          file.type === "chunk" ? Object.keys(file.modules) : [],
        );
        const notices = [
          "KeyPulse desktop",
          packageNotices(modules),
          "KeyPulse renderer",
          fs.readFileSync("public/renderer-notices.txt", "utf8"),
        ].join("\n\n");
        fs.writeFileSync(path.join(options.dir, "DEPENDENCIES.txt"), notices);
        // Include only this renderer build, even if older assets remain on disk.
        const files: string[] = JSON.parse(
          fs.readFileSync("public/desktop-files.json", "utf8"),
        );
        for (const required of ["index.html", "favicon.ico", "keypulse.svg"]) {
          if (!files.includes(required))
            throw Error("Missing renderer file: " + required);
        }
        for (const file of files) {
          if (
            !file
              .split("/")
              .every((part) => /^[A-Za-z0-9_@-][A-Za-z0-9_@.-]*$/.test(part))
          )
            throw Error("Invalid asset name");
          const target = path.join(options.dir, "public", file);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.copyFileSync(path.join("public", file), target);
        }
        fs.copyFileSync(
          "pulse-preload.cjs",
          path.join(options.dir, "pulse-preload.cjs"),
        );
      },
    },
  ],
  build: {
    rollupOptions: {
      input: {
        main: "src/main.ts",
      },
      output: {
        entryFileNames: "[name].js",
      },
    },
  },
});
