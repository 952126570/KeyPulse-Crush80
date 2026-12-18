// Read-only probe. Never include the fake keyboard's edit/restore scenarios here.
(() => {
  // Restrict the isolated renderer to the real receiver without unplugging or
  // changing the keyboard. Radio and firmware replies still come from hardware.
  if (window.__receiverProbe) {
    const hid = window.pulseHid;
    const scan = hid.getDevices,
      inventory = hid.inventory;
    const receiver = (port) => port.productId === 0x5088;
    hid.getDevices = async () => (await scan()).filter(receiver);
    let last, filtered;
    hid.inventory = () => {
      const ports = inventory();
      if (last !== ports) {
        last = ports;
        filtered = ports.filter(receiver);
      }
      return filtered;
    };
  }
  const report = (value) => window.__TAURI__.core.invoke("check", { value });
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function until(read, name) {
    for (let i = 0; i < 90; i++) {
      const result = read();
      if (result) return result;
      await wait(100);
    }
    throw Error(name + " timeout");
  }
  const find = (q) => document.querySelector(q);
  async function visit(name, target) {
    (
      await until(
        () =>
          [...document.querySelectorAll("aside button:enabled")].find(
            (b) => b.textContent === name,
          ),
        name,
      )
    ).click();
    await until(() => find(target), name);
    await report(name + " OK");
  }
  // Probe build only. Compare the two transports on one open interface.
  // Never persist the layer itself or run this against a shared user profile.
  async function compare(port, native) {
    const regular = async () => {
      const result = [];
      for (let off = 0; off < 256; off += 28) {
        const n = Math.min(28, 256 - off),
          data = new Uint8Array(32);
        data.set([18, 0, off, n]);
        const done = new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            port.removeEventListener("inputreport", reply);
            reject(Error("missing keymap block"));
          }, 1900);
          function reply(e) {
            const b = new Uint8Array(
              e.data.buffer,
              e.data.byteOffset,
              e.data.byteLength,
            );
            if (
              b.length !== 32 ||
              !data.subarray(0, 4).every((v, i) => v === b[i])
            )
              return;
            clearTimeout(timer);
            port.removeEventListener("inputreport", reply);
            result.push(...b.slice(4, 4 + n));
            resolve();
          }
          port.addEventListener("inputreport", reply);
        });
        await Promise.all([done, port.sendReport(0, data, 4)]);
      }
      return result;
    };
    let baseline;
    for (const mode of "ABBA".repeat(4)) {
      await wait(75);
      const start = performance.now();
      const layer = mode === "A" ? await regular() : (await native(0)).bytes;
      const duration = performance.now() - start;
      if (
        layer.length !== 256 ||
        (baseline && !layer.every((b, i) => baseline[i] === b))
      )
        throw Error("layer mismatch");
      baseline = layer;
      await report("compare " + mode + " " + duration.toFixed(3));
    }
  }
  window.addEventListener("error", (e) => report("FAIL " + e.message));
  window.addEventListener("unhandledrejection", (e) =>
    report("FAIL " + String(e.reason)),
  );
  window.addEventListener("DOMContentLoaded", async () => {
    try {
      const ports = await window.pulseHid.getDevices();
      const measured = new WeakMap();
      let selected;
      const scanning = performance.now();
      const trace = (devices) => {
        for (const port of devices) {
          if (measured.has(port) || port.usagePage !== 0xff60) continue;
          const original = port.readLayer.bind(port);
          measured.set(port, original);
          port.readLayer = async (index) => {
            const start = performance.now(),
              result = await original(index);
            if (
              result.error ||
              result.bytes.length !== 256 ||
              result.micros.length !== 10
            )
              throw Error("incomplete layer");
            if (index === 0 && !selected) selected = port;
            await report(
              "pid " +
                port.productId.toString(16) +
                " L" +
                index +
                " blocks " +
                result.micros.length +
                " layer ms " +
                (performance.now() - start).toFixed(2),
            );
            return result;
          };
        }
      };
      trace(ports);
      if (
        ![2, 4].includes(ports.length) ||
        ports.some(
          (p) =>
            ![0x5055, 0x5088].includes(p.productId) ||
            [0xff60, 0xffef].some(
              (usage) =>
                ports.filter(
                  (other) =>
                    other.productId === p.productId &&
                    other.usagePage === usage,
                ).length !== 1,
            ),
        )
      )
        throw Error("expected one VIA/CRC pair per connected transport");
      if (window.__receiverProbe) {
        await until(
          () => find("footer.hint")?.textContent.includes("已识别 2.4G 接收器"),
          "waiting receiver",
        );
        await wait(200);
      } else {
        await until(
          () =>
            document.querySelectorAll(".c80-board button:enabled").length ===
            88,
          "88 keys",
        );
        const via = selected;
        if (!via) throw Error("missing native L0");
        await report(
          "keys 88 pid " +
            via.productId.toString(16) +
            " visible ms " +
            (performance.now() - scanning).toFixed(2) +
            " interfaces " +
            ports.length,
        );
        await compare(via, measured.get(via));
        await visit("灯光效果", ".lightBoard");
        await visit("宏管理", ".macroBody");
      }
      await visit("设置", ".settingsNav");
      const clickText = (selector, label) =>
        [...document.querySelectorAll(selector)]
          .find((el) => el.textContent.trim() === label)
          .click();
      clickText(".settingsNav button", "设备与诊断");
      for (const port of ports.filter((p) => p.usagePage === 0xffef)) {
        const target = port.productId.toString(16);
        const crc = await until(
          () =>
            find('[data-target="' + target + '"] .identityCrc')?.textContent,
          "CRC " + target,
        );
        if (!/^[A-F0-9]{8}$/.test(crc)) throw Error("invalid CRC");
        await report("pid " + target + " CRC " + crc);
      }
      if (
        find('[data-target="5088"] .identityCrc')?.textContent === "E0CA87D4"
      ) {
        (
          await until(
            () => find(".radioCheck button:enabled"),
            "activity button",
          )
        ).click();
        const activity = await until(
          () => find(".radioCheck output")?.textContent,
          "activity result",
        );
        await report("FF1C " + activity);
        if (!activity.includes("无线数据")) throw Error("radio query failed");
      }
      if (window.__receiverProbe) {
        if (
          !find(".radioCheck output") ||
          find('.checkNow, [data-target="5055"]')
        )
          throw Error("receiver state changed");
        await report("receiver only, keyboard unavailable");
        await report("PASS");
        return;
      }
      (await until(() => find(".checkNow:enabled"), "connection test")).click();
      const result = await until(
        () => find(".checkResult")?.textContent,
        "five reads",
      );
      await report("VIA check " + result);
      await until(() => find(".checkNow:enabled"), "queue released");
      clickText(".linkCheck button", "硬件快捷键");
      const shortcuts = await until(
        () => find(".linkCheck dialog[open] section")?.parentElement,
        "hardware shortcuts",
      );
      for (const row of shortcuts.querySelectorAll(":scope > section .row"))
        await report("binding " + row.textContent);
      shortcuts.close();
      await report("PASS");
    } catch (e) {
      await report("FAIL " + String(e));
    }
  });
})();
