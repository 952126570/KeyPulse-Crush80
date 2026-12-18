import {
  resourceURL,
  deviceIds as supportedVendorProductIds,
  origin as APP_ORIGIN,
} from "./resources";
import { desktop } from "./desktop";
import {
  app,
  BrowserWindow,
  DevicePermissionHandlerHandlerDetails,
  net,
  Event,
  protocol,
  screen,
  SelectHidDeviceDetails,
  session,
  shell,
} from "electron";
import { spawn } from "child_process";
import path from "path";
import process from "process";
import log from "electron-log/main";
import { initMenu } from "./menu";
import settings from "electron-settings";

// Keep the original local profile across the product rename.
const profileDir = path.join(app.getPath("appData"), "Crush 80 Studio");
import { mkdirSync } from "node:fs";
mkdirSync(profileDir, { recursive: true });
app.setPath("userData", profileDir);
app.setPath("sessionData", profileDir);

const APP_SCHEME = "crush80";

type WindowBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
  isMaximized?: boolean;
};

const isViaOrigin = (url: string) =>
  url === APP_ORIGIN || url.startsWith(`${APP_ORIGIN}/`);

const getVendorProductId = (vendorId: number, productId: number) =>
  vendorId * 65536 + productId;

const getSavedWindowBounds = (): WindowBounds | undefined => {
  let raw: unknown;
  try {
    raw = settings.getSync("windowBounds");
  } catch (error) {
    log.warn("Unable to read window bounds", error);
    return;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  const { x, y, width, height, isMaximized } = raw as Record<string, unknown>;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof width !== "number" ||
    typeof height !== "number" ||
    width < 1024 ||
    height < 768
  ) {
    return undefined;
  }

  const bounds = { x, y, width, height };
  const visibleOnDisplay = screen.getAllDisplays().some(({ workArea }) => {
    const overlapX =
      Math.min(bounds.x + bounds.width, workArea.x + workArea.width) -
      Math.max(bounds.x, workArea.x);
    const overlapY =
      Math.min(bounds.y + bounds.height, workArea.y + workArea.height) -
      Math.max(bounds.y, workArea.y);
    return overlapX >= 100 && overlapY >= 100;
  });

  if (!visibleOnDisplay) {
    return undefined;
  }

  return {
    ...bounds,
    isMaximized: typeof isMaximized === "boolean" ? isMaximized : false,
  };
};

const run = (args: string[], done: () => void): void => {
  const updateExe = path.resolve(
    path.dirname(process.execPath),
    "..",
    "Update.exe",
  );
  log.info("Spawning `%s` with args `%s`", updateExe, args);

  spawn(updateExe, args, {
    detached: true,
  }).on("close", done);
};

// Handle Squirrel startup events (Windows only)
const handleStartupEvent = (): boolean => {
  if (process.platform !== "win32") {
    return false;
  }

  const squirrelCommand = process.argv[1];
  const target = path.basename(process.execPath);
  const quit = () => app.quit();
  switch (squirrelCommand) {
    case "--squirrel-install":
      run(["--createShortcut=" + target + ""], quit);
      return true;
    case "--squirrel-uninstall":
      run(["--removeShortcut=" + target + ""], quit);
      return true;
    case "--squirrel-obsolete":
      app.quit();
      return true;
    case "--squirrel-updated":
      app.quit();
      return true;
    default:
      return false;
  }
};

const isSquirrelStartup = handleStartupEvent();
const hasSingleInstanceLock =
  !isSquirrelStartup && app.requestSingleInstanceLock();
if (!isSquirrelStartup && !hasSingleInstanceLock) {
  app.quit();
} else if (hasSingleInstanceLock) {
  app.on("second-instance", () => {
    const existingWindow = BrowserWindow.getAllWindows()[0];
    if (existingWindow) {
      if (existingWindow.isMinimized()) existingWindow.restore();
      existingWindow.show();
      existingWindow.focus();
    }
  });
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

const createWindow = async () => {
  const savedBounds = getSavedWindowBounds();

  // Create the browser window.
  const mainWindow = new BrowserWindow({
    title: "KeyPulse · 键脉",
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: "hidden",
    titleBarOverlay: { color: "#101116", symbolColor: "#edf1ff", height: 32 },
    backgroundColor: "#1d1b1b",
    x: savedBounds?.x,
    y: savedBounds?.y,
    height: savedBounds?.height ?? 800,
    width: savedBounds?.width ?? 1200,
    minHeight: 768,
    minWidth: 1024,
    webPreferences: {
      preload: path.join(__dirname, "pulse-preload.cjs"),
      backgroundThrottling: true,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.on("page-title-updated", (event) => {
    event.preventDefault();
    mainWindow.setTitle("KeyPulse · 键脉");
  });

  mainWindow.once("ready-to-show", () => {
    if (savedBounds?.isMaximized) {
      mainWindow.maximize();
    }
    mainWindow.show();
  });

  mainWindow.on("close", () => {
    const isMaximized = mainWindow.isMaximized();
    const bounds = mainWindow.getNormalBounds();
    try {
      settings.setSync("windowBounds", { ...bounds, isMaximized });
    } catch (error) {
      log.warn("Unable to save window bounds", error);
    }
  });

  // Replace Electron in the User-Agent with via-desktop so VIA shows its built-in
  // Authorize buttons, giving users a real user gesture for unknown HID devices.
  mainWindow.webContents.setUserAgent(
    mainWindow.webContents.getUserAgent().replace(/\bElectron\//, "keypulse/"),
  );

  // Open external links in the system browser and block navigation off the VIA origin.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!isViaOrigin(url)) {
      event.preventDefault();
      if (/^https?:\/\//.test(url)) {
        void shell.openExternal(url);
      }
    }
  });

  const loggedAllowedDevices = new Set<number>();

  const isAllowedDevice = (vendorProductId: number) =>
    supportedVendorProductIds.has(vendorProductId);

  // Register a device permission handler that allows access to the devices registered in the VIA definitions files
  // or previously approved by the user through the unknown-device picker.
  mainWindow.webContents.session.setDevicePermissionHandler(
    (details: DevicePermissionHandlerHandlerDetails) => {
      if (details.deviceType !== "hid" || !isViaOrigin(details.origin)) {
        return false;
      }
      const vendorProductId = getVendorProductId(
        Number(details.device.vendorId),
        Number(details.device.productId),
      );
      if (!isAllowedDevice(vendorProductId)) {
        return false;
      }

      if (!loggedAllowedDevices.has(vendorProductId)) {
        log.info(
          "Allowing device",
          vendorProductId,
          "name" in details.device ? details.device.name : "",
        );
        loggedAllowedDevices.add(vendorProductId);
      }

      return true;
    },
  );

  const selectHidDevice = async (
    event: Event,
    { deviceList }: SelectHidDeviceDetails,
    callback: (deviceId?: string) => void,
  ) => {
    event.preventDefault();
    const allowedDevice = deviceList.find((device) =>
      isAllowedDevice(getVendorProductId(device.vendorId, device.productId)),
    );
    callback(allowedDevice?.deviceId);
  };

  const windowSession = mainWindow.webContents.session;
  windowSession.on("select-hid-device", selectHidDevice);
  mainWindow.on("closed", () => {
    windowSession.off("select-hid-device", selectHidDevice);
  });

  initMenu(async () => {
    const logDir = path.dirname(log.transports.file.getFile().path);
    await shell.openPath(logDir);
  });

  desktop(mainWindow, APP_ORIGIN);
  await mainWindow.loadURL(APP_ORIGIN);
};

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) {
    return;
  }

  const root = path.join(__dirname, "public");
  protocol.handle(APP_SCHEME, async (request) => {
    if (!["GET", "HEAD"].includes(request.method))
      return new Response(null, { status: 405 });
    const file = resourceURL(request.url, root, path.join(__dirname, "fonts"));
    if (!file) return new Response(null, { status: 404 });
    try {
      const response = await net.fetch(file);
      return request.method === "HEAD"
        ? new Response(null, {
            status: response.status,
            headers: response.headers,
          })
        : response;
    } catch {
      return new Response(null, { status: 404 });
    }
  });

  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ["https://*/*", "http://*/*"] },
    (_, done) => done({ cancel: true }),
  );
  await createWindow();
});

// Quit when all windows are closed, except on macOS. There, it's common
// for applications to stay active until the user quits explicitly with Cmd + Q.
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
