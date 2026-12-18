import { app, BrowserWindow, dialog, Menu, nativeImage, Tray } from "electron";
import path from "node:path";
import settings from "electron-settings";
import log from "electron-log/main";

export function attachTray(win: BrowserWindow, stopPlayback: () => void) {
  const preferences = { tray: false, closeToTray: false };
  try {
    preferences.tray = settings.getSync("tray") === true;
    preferences.closeToTray = settings.getSync("closeToTray") === true;
  } catch (error) {
    log.warn("Unable to read tray preferences", error);
  }
  let icon: Tray | undefined;
  let playing = false;
  let busy = false;
  let quitting = false;
  const drafts = new Set<string>();
  const persistent = () => preferences.tray || preferences.closeToTray;
  const restore = () => {
    if (win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };
  const discardIcon = () => {
    icon?.destroy();
    icon = undefined;
  };
  const updateMenu = () => {
    if (!icon) return;
    icon.setToolTip(playing ? "KeyPulse · 动态灯效运行中" : "KeyPulse · 键脉");
    icon.setContextMenu(
      Menu.buildFromTemplate([
        { label: "打开 KeyPulse", click: restore },
        { label: "停止动态灯效", enabled: playing, click: stopPlayback },
        { type: "separator" },
        { label: "退出 KeyPulse", click: () => app.quit() },
      ]),
    );
  };
  // Never hide the only window unless Windows has a working return path.
  const ensureIcon = () => {
    if (icon && !icon.isDestroyed()) return true;
    try {
      const image = nativeImage.createFromPath(
        path.join(__dirname, "public", "favicon.ico"),
      );
      if (image.isEmpty()) throw new Error("Missing tray icon");
      icon = new Tray(image);
      icon.on("click", restore);
      updateMenu();
      return true;
    } catch (error) {
      discardIcon();
      log.warn("Tray unavailable", error);
      return false;
    }
  };
  const hide = () => {
    if (!ensureIcon()) return false;
    win.hide();
    return true;
  };
  const releaseTemporary = () => {
    if (!persistent() && win.isVisible()) discardIcon();
  };
  if (persistent()) ensureIcon();
  win.on("show", releaseTemporary);
  win.on("minimize", () => {
    if (preferences.tray && !quitting) hide();
  });
  const beforeQuit = () => {
    quitting = true;
  };
  const cancelQuit = () => {
    quitting = false;
  };
  app.on("before-quit", beforeQuit);
  win.webContents.on("will-prevent-unload", () => {
    cancelQuit();
    if (!win.isVisible()) restore();
  });
  win.on("close", (event) => {
    if (!quitting && preferences.closeToTray) {
      event.preventDefault();
      if (!hide()) {
        restore();
        dialog.showErrorBox(
          "无法收起到托盘",
          "窗口已保留。请将“关闭窗口时”设为“退出应用”后重试。",
        );
      }
      return;
    }
    if (busy) {
      event.preventDefault();
      cancelQuit();
      restore();
      dialog.showMessageBoxSync(win, {
        type: "info",
        message: "正在与键盘同步，请完成后再退出。",
        buttons: ["返回"],
      });
      return;
    }
    if (drafts.size) {
      restore();
      const choice = dialog.showMessageBoxSync(win, {
        type: "question",
        message: "还有未保存的键位或宏，确定退出？",
        buttons: ["继续编辑", "放弃并退出"],
        defaultId: 0,
        cancelId: 0,
      });
      if (choice !== 1) {
        event.preventDefault();
        cancelQuit();
      } else drafts.clear();
    }
  });
  win.once("closed", () => {
    app.off("before-quit", beforeQuit);
    discardIcon();
  });
  return {
    hide,
    prefs: () => ({ ...preferences }),
    set(key: keyof typeof preferences, value: boolean) {
      if (value && !ensureIcon()) throw new Error("Tray unavailable");
      try {
        settings.setSync(key, value);
        preferences[key] = value;
      } finally {
        releaseTemporary();
      }
    },
    activity(on: boolean, working: boolean) {
      busy = working;
      if (playing !== on) {
        playing = on;
        updateMenu();
      }
    },
    draft(key: string, changed: boolean) {
      if (changed) drafts.add(key);
      else drafts.delete(key);
    },
    reset() {
      drafts.clear();
      busy = playing = false;
      updateMenu();
    },
  };
}
