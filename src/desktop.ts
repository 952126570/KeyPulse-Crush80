import {
  app,
  BrowserWindow,
  ipcMain,
  powerMonitor,
  desktopCapturer,
  dialog,
  screen,
} from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { attachTray } from "./tray";
const watcher = `$ErrorActionPreference='Stop'
Add-Type -Name Window -Namespace Pulse -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr hwnd,out uint pid);'
$last='';[Console]::OutputEncoding=[System.Text.Encoding]::UTF8
while($true){[uint32]$procId=0;[void][Pulse.Window]::GetWindowThreadProcessId([Pulse.Window]::GetForegroundWindow(),[ref]$procId);try{$n=[System.Diagnostics.Process]::GetProcessById($procId).ProcessName+'.exe';if($n -ne $last){[Console]::WriteLine($n);$last=$n}}catch{};Start-Sleep -Milliseconds 1200}`;
export function desktop(win: BrowserWindow, origin: string) {
  const local = (url: string) => url === origin || url.startsWith(origin + "/");
  const trusted = (
    event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent,
  ) =>
    event.sender === win.webContents &&
    event.senderFrame === win.webContents.mainFrame &&
    local(event.senderFrame.url);
  let locked = false,
    suspended = false,
    wanted = false,
    epoch = 0;
  const stopPlayback = () => {
    epoch++;
    if (!win.isDestroyed()) win.webContents.send("kp-stop");
  };
  const tray = attachTray(win, stopPlayback);
  ipcMain.handle("kp-hide", (event) => trusted(event) && tray.hide());
  const quit = (event: Electron.IpcMainEvent) => {
    if (trusted(event)) app.quit();
  };
  const draft = (
    event: Electron.IpcMainEvent,
    key: string,
    changed: boolean,
  ) => {
    if (
      trusted(event) &&
      (key === "keys" || key === "macro") &&
      typeof changed === "boolean"
    )
      tray.draft(key, changed);
  };
  ipcMain.on("kp-quit", quit);
  ipcMain.on("kp-draft", draft);
  const activity = (e: Electron.IpcMainEvent, on: boolean, busy: boolean) => {
    if (!trusted(e) || typeof on !== "boolean" || typeof busy !== "boolean")
      return;
    if (on && (locked || suspended)) {
      stopPlayback();
      return;
    }
    win.webContents.setBackgroundThrottling(!on && !busy);
    tray.activity(on, busy);
  };
  ipcMain.on("kp-activity", activity);
  const updateExe = path.resolve(
    path.dirname(process.execPath),
    "..",
    "Update.exe",
  );
  const launch = existsSync(updateExe)
    ? {
        path: updateExe,
        args: ["--processStart", path.basename(process.execPath)],
      }
    : { path: process.execPath, args: [] };
  const prefs = () => ({
    ...tray.prefs(),
    login: app.getLoginItemSettings(launch).openAtLogin,
  });
  ipcMain.handle("kp-prefs", (e) => (trusted(e) ? prefs() : null));
  ipcMain.handle("kp-set", (e, k, v) => {
    if (!trusted(e) || typeof v !== "boolean") return null;
    if (k === "dark") {
      win.setTitleBarOverlay({
        color: v ? "#101116" : "#f5f6fa",
        symbolColor: v ? "#edf1ff" : "#202536",
      });
      return;
    }
    if (k === "tray" || k === "closeToTray") tray.set(k, v);
    if (k === "login") app.setLoginItemSettings({ ...launch, openAtLogin: v });
    return prefs();
  });
  let helper: ChildProcess | undefined;
  const stop = () => {
    helper?.kill();
    helper = undefined;
  };
  const monitor = (e: Electron.IpcMainEvent, on: boolean) => {
    if (trusted(e) && typeof on === "boolean") {
      wanted = on;
      syncMonitor();
    }
  };
  const syncMonitor = () => {
    if (!wanted || locked || suspended) {
      stop();
      return;
    }
    if (helper) return;
    const proc = spawn(
      path.join(
        process.env.SystemRoot || "C:\\Windows",
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe",
      ),
      ["-NoProfile", "-NonInteractive", "-Command", watcher],
      { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
    );
    helper = proc;
    let buf = "";
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (s: string) => {
      buf += s;
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || "";
      for (const line of lines)
        if (proc === helper && !win.isDestroyed())
          win.webContents.send("kp-foreground", line.trim().toLowerCase());
    });
    const ended = () => {
      if (proc === helper && !win.isDestroyed()) {
        helper = undefined;
        win.webContents.send("kp-foreground", "");
      }
    };
    proc.once("error", ended);
    proc.once("exit", ended);
  };
  ipcMain.on("kp-monitor", monitor);
  const suspend = () => {
    suspended = true;
    stopPlayback();
    syncMonitor();
  };
  const lock = () => {
    locked = true;
    stopPlayback();
    syncMonitor();
  };
  const resume = () => {
    suspended = false;
    syncMonitor();
    win.webContents.send("kp-resume");
  };
  const unlock = () => {
    locked = false;
    syncMonitor();
  };
  powerMonitor
    .on("suspend", suspend)
    .on("lock-screen", lock)
    .on("resume", resume)
    .on("unlock-screen", unlock);
  const reset = () => {
    epoch++;
    wanted = false;
    stop();
    tray.reset();
    if (!win.webContents.isDestroyed())
      win.webContents.setBackgroundThrottling(true);
  };
  win.webContents
    .on("did-start-loading", reset)
    .on("render-process-gone", reset);
  const session = win.webContents.session;
  win.webContents.session.setDisplayMediaRequestHandler(async (req, cb) => {
    try {
      if (
        locked ||
        suspended ||
        !req.userGesture ||
        req.frame !== win.webContents.mainFrame ||
        !local(req.frame.url) ||
        !win.isFocused()
      )
        return cb({});
      const token = epoch;
      const response = await dialog.showMessageBox(win, {
        type: "question",
        buttons: ["取消", "允许本次"],
        defaultId: 0,
        cancelId: 0,
        message: req.audioRequested
          ? "允许本次读取系统播放声音用于灯光律动？"
          : "允许本次读取主屏幕颜色用于灯光同步？",
        detail:
          "仅在本机处理，切页或最小化后继续。停止灯效、锁屏、休眠或退出时结束。系统声音模式会同时请求屏幕流，并立即关闭视频轨道。",
      });
      if (
        !response.response ||
        win.isDestroyed() ||
        req.frame !== win.webContents.mainFrame
      )
        return cb({});
      const list = await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: 0, height: 0 },
      });
      const video =
        list.find(
          (s) => s.display_id === String(screen.getPrimaryDisplay().id),
        ) ?? list[0];
      if (
        !video ||
        token !== epoch ||
        win.isDestroyed() ||
        !win.isFocused() ||
        req.frame !== win.webContents.mainFrame
      )
        return cb({});
      cb(req.audioRequested ? { video, audio: "loopback" } : { video });
    } catch {
      cb({});
    }
  });
  win.on("closed", () => {
    stop();
    ipcMain.removeHandler("kp-hide");
    ipcMain.off("kp-quit", quit);
    ipcMain.off("kp-draft", draft);
    epoch++;
    session.setDisplayMediaRequestHandler(null);
    powerMonitor
      .off("resume", resume)
      .off("suspend", suspend)
      .off("lock-screen", lock)
      .off("unlock-screen", unlock);
    ipcMain.off("kp-activity", activity);
    ipcMain.removeHandler("kp-set");
    ipcMain.removeHandler("kp-prefs");
    ipcMain.off("kp-monitor", monitor);
  });
}
