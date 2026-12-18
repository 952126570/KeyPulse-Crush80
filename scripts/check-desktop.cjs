// Run with a matching Electron binary and the path to the packaged app.asar.
const { app, Tray, dialog } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const temp = fs.mkdtempSync(path.join(app.getPath("temp"), "keypulse-check-"));
app.setPath("appData", temp);
app.setPath("userData", temp);
app.setPath("sessionData", temp);
const log = (text) => {
  if (process.env.KEYPULSE_SMOKE_LOG)
    fs.appendFileSync(process.env.KEYPULSE_SMOKE_LOG, text + "\n");
  else console.log(text);
};
function fail(e) {
  log(String(e.stack || e));
  app.exit(1);
}
process.on("unhandledRejection", fail);
process.on("uncaughtException", fail);
const measure = process.argv.includes("--metrics");
setTimeout(() => fail("Timed out waiting for exit"), measure ? 75000 : 25000);
const archive = path.resolve(process.argv[2]);
const build = path.join(archive, ".vite", "build");
const publicDir = path.join(build, "public");
const source = path.resolve(__dirname, "..");
const manifest = JSON.parse(
  fs.readFileSync(path.join(source, "public", "desktop-files.json"), "utf8"),
);
function list(directory) {
  return fs.readdirSync(directory).flatMap((name) => {
    const item = path.join(directory, name);
    if (fs.statSync(item).isDirectory()) return list(item);
    return [path.relative(publicDir, item).split(path.sep).join("/")];
  });
}
const files = list(publicDir);
assert.deepEqual(files.sort(), manifest.sort());
for (const file of files)
  assert.ok(
    fs
      .readFileSync(path.join(publicDir, file))
      .equals(fs.readFileSync(path.join(source, "public", file))),
    file,
  );
assert.ok(
  fs
    .readFileSync(path.join(build, "pulse-preload.cjs"))
    .equals(fs.readFileSync(path.join(source, "pulse-preload.cjs"))),
);
for (const file of ["LICENSE", "THIRD_PARTY_NOTICES.md", "DEPENDENCIES.txt"])
  assert.ok(fs.statSync(path.join(path.dirname(archive), file)).size > 100);
assert.equal(
  JSON.parse(fs.readFileSync(path.join(archive, "package.json"), "utf8"))
    .version,
  require("../package.json").version,
);
log("PASS package version, " + files.length + " files, preload and notices");
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Optional short samples in the isolated, no-HID smoke profile.
async function sample(label) {
  if (!measure) return;
  await wait(3500);
  app.getAppMetrics();
  const readings = [];
  for (let i = 0; i < 15; i++) {
    await wait(1000);
    const metrics = app.getAppMetrics();
    readings.push({
      processes: metrics.length,
      cpu: metrics.reduce((n, m) => n + m.cpu.percentCPUUsage, 0),
      workingMiB:
        metrics.reduce((n, m) => n + m.memory.workingSetSize, 0) / 1024,
      privateMiB:
        metrics.reduce((n, m) => n + (m.memory.privateBytes || 0), 0) / 1024,
    });
  }
  const mean = (field) =>
    +(readings.reduce((sum, r) => sum + r[field], 0) / readings.length).toFixed(
      3,
    );
  log(
    label +
      " " +
      JSON.stringify({
        samples: readings.length,
        processes: mean("processes"),
        cpu: mean("cpu"),
        workingMiB: mean("workingMiB"),
        privateMiB: mean("privateMiB"),
      }),
  );
}
let icon,
  menu,
  dialogText,
  finished = false;
const original = Tray.prototype.setContextMenu;
Tray.prototype.setContextMenu = function (value) {
  icon = this;
  menu = value;
  return original.call(this, value);
};
dialog.showMessageBoxSync = (_, opts) => {
  dialogText = opts.message;
  return 0;
};
dialog.showErrorBox = (title, detail) => fail(title + " " + detail);
app.on("browser-window-created", (_, w) => {
  w.setOpacity(0);
  w.setSkipTaskbar(true);
  const c = w.webContents,
    s = c.session;
  s.setDevicePermissionHandler(() => false);
  s.setDevicePermissionHandler = () => {};
  const listen = s.on.bind(s);
  listen("select-hid-device", (e, d, cb) => {
    e.preventDefault();
    cb();
  });
  s.on = (name, ...args) =>
    name === "select-hid-device" ? s : listen(name, ...args);
  c.on("did-fail-load", (_, code, desc) => fail([code, desc]));
  c.once("did-finish-load", async () => {
    const js = (code) => c.executeJavaScript(code);
    await wait(1200);
    assert.equal(
      await js('document.querySelector(".kpBar button")?.innerText'),
      "收起到托盘",
    );
    assert.deepEqual(
      await js(
        `Promise.all(['/definitions/v3/839864405.json','/desktop-fonts/fonts.css','/definitions/v3/100.json'].map(async p=>(await fetch(p)).status))`,
      ),
      [200, 200, 404],
    );
    assert.equal((await js("window.pulseDesktop.prefs()")).tray, false);
    log("PASS offline renderer, preload, fonts, definitions, tray entry");
    await sample("idle");
    await js('document.querySelector(".kpBar button").click()');
    await wait(200);
    assert.ok(icon && !icon.isDestroyed());
    assert.ok(!w.isVisible());
    await sample("tray");
    icon.emit("click");
    await wait(250);
    assert.ok(w.isVisible() && icon.isDestroyed());
    log("PASS temporary icon and restore");
    await js('document.querySelector("aside .bottom").click()');
    await wait(350);
    for (const i of [1, 3]) {
      await js(
        `document.querySelectorAll('.windowSettings nav button')[${i}].click()`,
      );
      await wait(250);
    }
    const prefs = await js("window.pulseDesktop.prefs()");
    assert.ok(prefs.tray && prefs.closeToTray);
    const saved = JSON.parse(
      fs.readFileSync(
        path.join(temp, "Crush 80 Studio", "settings.json"),
        "utf8",
      ),
    );
    assert.ok(saved.tray && saved.closeToTray);
    w.minimize();
    await wait(500);
    assert.ok(!w.isVisible());
    icon.emit("click");
    await wait(300);
    assert.ok(w.isVisible() && !w.isMinimized());
    w.close();
    await wait(300);
    assert.ok(!w.isDestroyed() && !w.isVisible());
    app.emit("second-instance");
    await wait(300);
    assert.ok(w.isVisible());
    log("PASS preferences, minimize, close, second launch");
    await js("window.pulseDesktop.activity(false,true)");
    await wait(120);
    app.quit();
    await wait(200);
    assert.match(dialogText, /同步/);
    await js(
      'window.pulseDesktop.activity(false,false);window.pulseDesktop.draft("macro",true)',
    );
    await wait(120);
    app.quit();
    await wait(200);
    assert.match(dialogText, /未保存/);
    await js('window.pulseDesktop.draft("macro",false)');
    await wait(120);
    w.close();
    await wait(180);
    assert.ok(!w.isVisible());
    log("PASS busy and draft guards, cancelled quit");
    finished = true;
    menu.items.at(-1).click();
  });
});
app.on("will-quit", () => {
  if (!finished || !icon?.isDestroyed()) fail("Incomplete quit");
  else log("PASS explicit tray quit and cleanup");
});
require(path.join(archive, ".vite", "build", "main.js"));
