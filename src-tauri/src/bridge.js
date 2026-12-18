// Executed before the renderer. Keep IPC details outside the VIA protocol.
(() => {
  if (window.top !== window || location.hostname !== "tauri.localhost") return;
  const call = (name, args) => window.__TAURI__.core.invoke(name, args);
  function subscribe(name, fn) {
    let active = true;
    const off = window.__TAURI__.event.listen(name, (e) => {
      if (active) fn(e.payload);
    });
    return () => {
      active = false;
      void off.then((dispose) => dispose());
    };
  }
  // Native monitoring only emits changes. Register a single event listener before
  // starting the first sample, then serialize stop/start across rule edits.
  let monitor;
  let transitions = Promise.resolve();
  function foreground(fn) {
    if (!monitor) {
      const group = { listeners: new Set(), started: false };
      monitor = group;
      const emit = (name) => {
        if (monitor === group)
          for (const listener of group.listeners) listener.fn(name);
      };
      transitions = transitions
        .then(async () => {
          if (monitor !== group) return;
          group.off = await window.__TAURI__.event.listen(
            "kp-foreground",
            ({ payload }) => emit(payload),
          );
          if (monitor !== group) return;
          group.started = true;
          await call("monitor", { enabled: true });
        })
        .catch(() => emit(""));
    }
    const group = monitor,
      listener = { fn };
    group.listeners.add(listener);
    return () => {
      if (!group.listeners.delete(listener) || group.listeners.size) return;
      monitor = undefined;
      transitions = transitions
        .then(async () => {
          try {
            if (group.started) await call("monitor", { enabled: false });
          } finally {
            await group.off?.();
          }
        })
        .catch(() => {});
    };
  }
  // Each visible test session owns one rate subscription. Serialize cleanup
  // so a late start can never turn capture back on after a page switch.
  let rateId = 0,
    rateQueue = Promise.resolve();
  function watchRate(pid, fn, timing, series = 0) {
    const token = ++rateId;
    let active = true,
      off,
      clockOff,
      sequence = 0,
      delivery,
      started = false;
    rateQueue = rateQueue
      .then(async () => {
        if (!active) return;
        off = await window.__TAURI__.event.listen("kp-rate", ({ payload }) => {
          if (active && payload.token === token) fn(payload);
        });
        if (!active) return;
        started = true;
        const ok = await call("rate_capture", {
          pid,
          token,
          series,
          enabled: true,
        });
        if (active && !ok) fn(null);
        if (!active || !ok || !timing) return;
        clockOff = await window.__TAURI__.event.listen(
          "kp-clock",
          ({ payload }) => {
            const at = performance.now();
            if (active && payload[0] === token && payload[1] === sequence)
              delivery = { at, native: payload[2] };
          },
        );
        if (active)
          timing({
            clock: async () => {
              if (!active) return null;
              const id = ++sequence;
              delivery = undefined;
              const native = await call("input_clock", { token, sequence: id });
              if (!active || native == null || sequence !== id) return null;
              return delivery?.native === native ? delivery : native;
            },
            take: (scan) =>
              active
                ? call("take_press", { token, scan })
                : Promise.resolve(null),
          });
      })
      .catch(() => {
        if (active) fn(null);
      });
    return () => {
      if (!active) return;
      active = false;
      rateQueue = rateQueue
        .then(async () => {
          try {
            if (started)
              await call("rate_capture", {
                pid,
                token,
                series,
                enabled: false,
              });
          } finally {
            await clockOff?.();
            await off?.();
          }
        })
        .catch(() => {});
    };
  }
  let paused = false;
  window.pulseDesktop = Object.freeze({
    watchRate,
    rawTiming: true,
    async receiverActivity() {
      const matches = inventory.filter(
        (p) =>
          p.vendorId === 0x320f &&
          p.productId === 0x5088 &&
          p.usagePage === 0xff60,
      );
      const port = matches[0];
      if (
        paused ||
        matches.length !== 1 ||
        !port.opened ||
        port.usbRevision !== 0x0101
      )
        throw Error("接收器未就绪");
      const active = await call("receiver_activity", { id: port.id });
      if (paused || !inventory.includes(port) || typeof active !== "boolean")
        throw Error("设备已切换");
      return active;
    },
    bleStatus: (force) => call("ble_status", { force: force === true }),
    usbPeriod: (pid) => call("usb_period", { pid }),
    prefs: () => call("prefs"),
    readNotice: (notice) => call("read_notice", { notice }),
    saveExport: (kind, data) => call("save_export", { kind, data }),
    set: (key, value) => call("preference", { key, value }),
    setStartup: (mode, expected) => call("set_startup", { mode, expected }),
    setCloseAction: (action) => call("set_close_action", { action }),
    resolveClose: (action, remember) =>
      call("resolve_close", { action, remember }),
    onClose(fn) {
      let active = true;
      const off = window.__TAURI__.event.listen("kp-close", ({ payload }) => {
        if (active) fn(payload);
      });
      void off.then(() => {
        if (active) void call("close_ready", { ready: true });
      });
      return () => {
        active = false;
        void call("close_ready", { ready: false });
        void off.then((dispose) => dispose());
      };
    },
    hideToTray: () => call("hide"),
    quit: () => call("quit"),
    activity: (playing, busy) => call("activity", { playing, busy }),
    draft: (key, changed) => call("draft", { key, changed }),
    onProfiles: (fn) => subscribe("kp-profiles-open", fn),
    onStop: (fn) => subscribe("kp-stop", fn),
    onPause: (fn) =>
      subscribe("kp-pause", () => {
        paused = true;
        publishInventory([]);
        clearTimeout(timer);
        fn();
      }),
    onResume: (fn) =>
      subscribe("kp-resume", () => {
        paused = false;
        fn();
      }),
    foreground,
  });
  const bus = new EventTarget(),
    devices = new Map();
  class Port extends EventTarget {
    opened = false;
    ticket = 0;
    constructor(info) {
      super();
      Object.assign(this, info);
      const reports =
        info.usagePage === 0xffef
          ? [{ reportId: 5, items: [{ reportSize: 8, reportCount: 63 }] }]
          : [];
      this.collections = [
        {
          usage: info.usage,
          usagePage: info.usagePage,
          inputReports: reports,
          outputReports: reports,
        },
      ];
    }
    async open() {
      if (this.opened) return;
      await call("hid_open", { id: this.id });
      if (devices.get(this.id) !== this) throw Error("设备已断开");
      this.opened = true;
    }
    async close() {
      this.opened = false;
      await call("hid_close", { id: this.id });
    }
    forget() {
      return this.close();
    }
    async readLayer(index) {
      if (
        !this.opened ||
        this.usagePage !== 0xff60 ||
        paused ||
        !Number.isInteger(index) ||
        index < 0 ||
        index >= 4
      )
        throw Error("无效键位层或设备不可用");
      const ticket = (this.ticket = (this.ticket + 1) >>> 0 || 1);
      const result = await call("hid_read_layer", { id: this.id, index });
      if (
        devices.get(this.id) !== this ||
        !this.opened ||
        this.ticket !== ticket ||
        paused
      )
        throw Error("设备已切换");
      return result;
    }
    sendReport(report, data, prefix = 1) {
      if (!this.opened) return Promise.reject(Error("设备未打开"));
      const ticket = (this.ticket = (this.ticket + 1) >>> 0 || 1);
      return call("hid_send", {
        id: this.id,
        report,
        data: Array.from(data),
        ticket,
        prefix,
      });
    }
  }
  let pending, timer;
  function changed() {
    if (paused) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        // A hotplug during an unsuccessful scan still needs its own fresh scan.
        await pending?.catch(() => {});
        if (!paused) await getDevices();
      } catch {
        window.dispatchEvent(new Event("kp-scan-failed"));
      }
    }, 180);
  }
  const ready = Promise.all([
    window.__TAURI__.event.listen("kp-devices", changed),
    window.__TAURI__.event.listen(
      "kp-input",
      ({ payload: { id, report, data, ticket } }) => {
        const device = devices.get(id);
        if (device?.opened && (!ticket || ticket === device.ticket))
          device.dispatchEvent(
            Object.assign(new Event("inputreport"), {
              device,
              reportId: report,
              data: new DataView(Uint8Array.from(data).buffer),
            }),
          );
      },
    ),
  ]);
  let initial = true,
    inventory = [];
  function publishInventory(next) {
    if (
      next.length === inventory.length &&
      next.every((port, i) => inventory[i] === port)
    )
      return;
    inventory = Object.freeze(next);
    bus.dispatchEvent(new Event("inventory"));
  }
  async function scan() {
    await ready;
    const list = await call("hid_list").catch((error) => {
      publishInventory([]);
      throw error;
    });
    for (const [id, device] of devices) {
      if (list.some((info) => info.id === id)) continue;
      device.opened = false;
      devices.delete(id);
      bus.dispatchEvent(Object.assign(new Event("disconnect"), { device }));
    }
    for (const info of list) {
      if (devices.has(info.id)) continue;
      const device = new Port(info);
      devices.set(info.id, device);
      if (!initial)
        bus.dispatchEvent(Object.assign(new Event("connect"), { device }));
    }
    initial = false;
    publishInventory(paused ? [] : [...devices.values()]);
    return [...inventory];
  }
  function getDevices() {
    return (pending ??= scan().finally(() => {
      pending = undefined;
    }));
  }
  window.pulseHid = Object.assign(bus, {
    inventory: () => inventory,
    getDevices,
    requestDevice: getDevices,
  });
})();
