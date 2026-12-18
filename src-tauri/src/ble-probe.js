// Isolated hidden WebView. Exercise the real Bluetooth host and UI, with VIA disabled.
(() => {
  window.pulseHid.getDevices = async () => [];
  Object.defineProperties(document, {
    hasFocus: { configurable: true, value: () => true },
    hidden: { configurable: true, value: false },
  });
  const report = (value) => window.__TAURI__.core.invoke("check", { value });
  const until = async (fn, name) => {
    for (let i = 0; i < 160; i++) {
      const value = fn();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw Error(name + " timeout");
  };
  window.addEventListener("DOMContentLoaded", async () => {
    try {
      const status = await until(
        () => document.querySelector(".c80-status:not(.wait)")?.textContent,
        "Bluetooth",
      );
      if (!/^蓝牙 [123] · (100|[1-9]?[0-9])%$/.test(status))
        throw Error("battery unavailable");
      await report(status);
      (
        await until(
          () =>
            [...document.querySelectorAll("footer.hint button")].find(
              (b) => b.textContent === "设备信息",
            ),
          "device details",
        )
      ).click();
      const info = await until(
        () =>
          document.querySelector('.settingsGrid[data-category="1"] .bleInfo'),
        "CRC panel",
      );
      if (
        !/[0-9A-F]{8}/.test(info.textContent) ||
        document.querySelector(".firmwarePanel")
      )
        throw Error("ambiguous identity");
      await report(info.innerText.replace(/\s+/g, " "));
      window.dispatchEvent(new Event("blur"));
      await until(
        () =>
          !document.querySelector(".bleInfo") &&
          document.querySelector(".c80-status.wait"),
        "clear on blur",
      );
      await report("PASS");
    } catch (e) {
      await report("FAIL " + e.message);
    }
  });
})();
