const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const app = new EventEmitter();
let active, data, missing, message, choice, diskFull;
class Tray extends EventEmitter {
  constructor() {
    super();
    active = this;
  }
  setToolTip(text) {
    this.tip = text;
  }
  setContextMenu(menu) {
    this.menu = menu;
  }
  destroy() {
    this.destroyed = true;
  }
  isDestroyed() {
    return !!this.destroyed;
  }
}
const stub = (name, exports) => {
  require.cache[require.resolve(name)] = { exports };
};
stub("electron", {
  app,
  Tray,
  Menu: { buildFromTemplate: (x) => x },
  nativeImage: { createFromPath: () => ({ isEmpty: () => missing }) },
  dialog: {
    showErrorBox: (title) => {
      message = title;
    },
    showMessageBoxSync: (_, opts) => {
      message = opts.message;
      return choice;
    },
  },
});
stub("electron-settings", {
  getSync: (k) => data[k],
  setSync: (k, v) => {
    if (diskFull) throw Error("disk full");
    data[k] = v;
  },
});
stub("electron-log/main", { warn: () => {} });
const { attachTray } = require("../src/tray.ts");
function fixture(t, settings = {}) {
  active = undefined;
  data = settings;
  missing = false;
  diskFull = false;
  message = "";
  choice = 0;
  const w = Object.assign(new EventEmitter(), {
    webContents: new EventEmitter(),
    visible: true,
    minimized: false,
    stops: 0,
    isDestroyed: () => false,
    isVisible: () => w.visible,
    isMinimized: () => w.minimized,
    focus: () => {},
    hide: () => {
      w.visible = false;
    },
    show: () => {
      w.visible = true;
      w.emit("show");
    },
    restore: () => {
      w.minimized = false;
    },
    minimize: () => {
      w.minimized = true;
      w.emit("minimize");
    },
    close: () => {
      let veto = false;
      w.emit("close", {
        preventDefault: () => {
          veto = true;
        },
      });
      return !veto;
    },
  });
  app.quit = () => {
    app.emit("before-quit");
    return w.close();
  };
  const control = attachTray(w, () => w.stops++);
  t.after(() => {
    w.emit("closed");
    assert.equal(app.listenerCount("before-quit"), 0);
    if (active) assert.ok(active.isDestroyed());
  });
  return { w, control };
}
test("One-time hide restores on click without changing either preference", (t) => {
  const { w, control } = fixture(t);
  assert.equal(active, undefined);
  assert.equal(control.hide(), true);
  assert.equal(w.visible, false);
  active.emit("click");
  assert.ok(w.visible);
  assert.ok(active.isDestroyed());
  assert.deepEqual(data, {});
  assert.ok(w.close());
});
test("Legacy tray setting controls only minimize and can be switched off", (t) => {
  const { w, control } = fixture(t, { tray: true });
  w.minimize();
  assert.equal(w.visible, false);
  active.emit("click");
  assert.equal(w.minimized, false);
  assert.equal(active.isDestroyed(), false);
  assert.ok(w.close());
  control.set("tray", false);
  assert.ok(active.isDestroyed());
  assert.equal(data.tray, false);
});
test("Close, tray stop and explicit quit are independent", (t) => {
  const { w, control } = fixture(t);
  control.set("closeToTray", true);
  assert.equal(data.closeToTray, true);
  w.minimize();
  assert.ok(w.visible);
  w.restore();
  assert.equal(w.close(), false);
  assert.equal(w.visible, false);
  assert.equal(active.menu[1].enabled, false);
  control.activity(true, false);
  assert.ok(active.menu[1].enabled);
  active.menu[1].click();
  assert.equal(w.stops, 1);
  assert.ok(active.menu.at(-1).click());
});
test("Pending writes and both draft types veto quit without losing the restore path", (t) => {
  const { w, control } = fixture(t, { closeToTray: true });
  control.activity(false, true);
  control.hide();
  assert.equal(app.quit(), false);
  assert.match(message, /同步/);
  assert.ok(w.visible);
  control.activity(false, false);
  control.draft("macro", true);
  control.draft("keys", true);
  control.draft("macro", false);
  assert.equal(app.quit(), false);
  assert.match(message, /未保存/);
  assert.equal(w.close(), false);
  assert.equal(w.visible, false);
  choice = 1;
  assert.ok(app.quit());
});
test("Prevented unload cancels quit while explicit retry still exits", (t) => {
  const { w, control } = fixture(t, { closeToTray: true });
  control.hide();
  app.emit("before-quit");
  w.webContents.emit("will-prevent-unload");
  assert.ok(w.visible);
  assert.equal(w.close(), false);
  assert.ok(app.quit());
});
test("Icon and settings failures never strand the application", (t) => {
  const { w, control } = fixture(t);
  missing = true;
  assert.equal(control.hide(), false);
  assert.throws(() => control.set("tray", true));
  assert.ok(w.visible);
  missing = false;
  diskFull = true;
  assert.throws(() => control.set("closeToTray", true));
  assert.equal(control.prefs().closeToTray, false);
  assert.ok(active.isDestroyed());
  assert.ok(w.close());
});
test("A missing persistent icon preserves window access and allows recovery", (t) => {
  const { w, control } = fixture(t, { closeToTray: true });
  active.destroy();
  missing = true;
  assert.equal(w.close(), false);
  assert.ok(w.visible);
  assert.match(message, /无法收起/);
  control.set("closeToTray", false);
  assert.ok(w.close());
});

test("Unreadable preferences still allow temporary hide, restore and exit", (t) => {
  const { w, control } = fixture(t, {
    get tray() {
      throw new SyntaxError("invalid JSON");
    },
  });
  assert.equal(control.prefs().tray, false);
  assert.ok(control.hide());
  active.emit("click");
  assert.ok(w.visible);
  assert.ok(w.close());
});
