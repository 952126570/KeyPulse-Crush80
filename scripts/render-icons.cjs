// Run with the development Electron binary. The desktop app has no runtime dependency on it.
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const assets = path.join(root, "via-app/public");
const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
function encodeIcon(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach((png, i) => {
    const pos = 6 + i * 16;
    const size = sizes[i];
    if (png.readUInt32BE(16) !== size || png.readUInt32BE(20) !== size)
      throw Error("Invalid icon size");
    header[pos] = header[pos + 1] = size % 256;
    header.writeUInt16LE(1, pos + 4);
    header.writeUInt16LE(32, pos + 6);
    header.writeUInt32LE(png.length, pos + 8);
    header.writeUInt32LE(offset, pos + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images]);
}
async function render(svg, sizes) {
  const img = new Image();
  img.src = svg;
  await img.decode();
  return sizes.map((size) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d");
    context.drawImage(img, 0, 0, size, size);
    return canvas.toDataURL().split(",")[1];
  });
}
app
  .whenReady()
  .then(async () => {
    const win = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, offscreen: true },
    });
    await win.loadURL("about:blank");
    const svg =
      "data:image/svg+xml;base64," +
      fs.readFileSync(path.join(assets, "keypulse.svg")).toString("base64");
    const result = await win.webContents.executeJavaScript(
      `(${render})(${JSON.stringify(svg)}, ${JSON.stringify([...sizes, 512])})`,
    );
    const images = result.map((s) => Buffer.from(s, "base64"));
    const large = images.pop();
    const ico = encodeIcon(images);
    fs.writeFileSync(path.join(root, "src/icon.png"), large);
    fs.writeFileSync(path.join(root, "src/icon.ico"), ico);
    fs.writeFileSync(path.join(assets, "favicon.ico"), ico);
    for (const size of [16, 32])
      fs.writeFileSync(
        path.join(assets, `favicon-${size}x${size}.png`),
        images[sizes.indexOf(size)],
      );
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
