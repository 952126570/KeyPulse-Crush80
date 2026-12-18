const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("pulseDesktop", {
  hideToTray: () => ipcRenderer.invoke("kp-hide"),
  quit: () => ipcRenderer.send("kp-quit"),
  draft: (key, changed) => ipcRenderer.send("kp-draft", key, changed),
  activity: (playing, busy) => ipcRenderer.send("kp-activity", playing, busy),
  onStop: (fn) => {
    const cb = () => fn();
    ipcRenderer.on("kp-stop", cb);
    return () => ipcRenderer.removeListener("kp-stop", cb);
  },
  prefs: () => ipcRenderer.invoke("kp-prefs"),
  set: (key, value) => ipcRenderer.invoke("kp-set", key, value),
  onResume: (fn) => {
    const cb = () => fn();
    ipcRenderer.on("kp-resume", cb);
    return () => ipcRenderer.removeListener("kp-resume", cb);
  },
  foreground: (fn) => {
    const cb = (_, name) => fn(name);
    ipcRenderer.on("kp-foreground", cb);
    ipcRenderer.send("kp-monitor", true);
    return () => {
      ipcRenderer.removeListener("kp-foreground", cb);
      ipcRenderer.send("kp-monitor", false);
    };
  },
});
