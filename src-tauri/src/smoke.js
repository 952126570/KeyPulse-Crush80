(() => {
  // Synthetic DOM events have no foreground hardware counterpart.
  let rawTiming = false,
    timingChannel;
  let bleReply = null;
  const original = window.pulseDesktop;
  window.pulseDesktop = Object.freeze({
    ...original,
    bleStatus: async () => bleReply,
    get rawTiming() {
      return rawTiming;
    },
    watchRate(pid, fn, timing, series) {
      return original.watchRate(
        pid,
        fn,
        (channel) => {
          timingChannel = channel;
          timing?.(channel);
        },
        series,
      );
    },
  });
  const report = (value) => window.__TAURI__.core.invoke("check", { value });
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const assert = (value, msg) => {
    if (!value) throw Error(msg);
  };
  window.addEventListener("error", (e) => report("FAIL error " + e.message));
  window.addEventListener("unhandledrejection", (e) =>
    report("FAIL reject " + String(e.reason)),
  );
  // Run before any application module. Only the isolated smoke profile is used.
  if (!sessionStorage.getItem("storage-checked")) {
    // A stalled receiver must not delay USB startup or replace its selection later.
    const originalScan = window.pulseHid.getDevices;
    let release,
      started = false,
      resolved = false;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    const radio = Object.assign(new EventTarget(), {
      vendorId: 0x320f,
      productId: 0x5088,
      productName: "Crush 80",
      opened: true,
      collections: [{ usagePage: 0xff60, usage: 0x61 }],
      async sendReport(_, bytes) {
        assert(bytes[0] === 1, "late receiver took selection");
        started = true;
        await held;
        const data = new Uint8Array(32);
        data.set([1, 0, 11]);
        this.dispatchEvent(
          Object.assign(new Event("inputreport"), {
            data: new DataView(data.buffer),
          }),
        );
        resolved = true;
      },
    });
    window.pulseHid.getDevices = async () => [radio, ...(await originalScan())];
    const descriptor = Object.getOwnPropertyDescriptor(window, "localStorage");
    const db = window.localStorage;
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("storage blocked", "SecurityError");
      },
    });
    window.addEventListener("DOMContentLoaded", async () => {
      try {
        const find = async (selector) => {
          for (let i = 0; i < 70; i++) {
            const el = document.querySelector(selector);
            if (el) return el;
            await wait(60);
          }
          throw Error(
            "storage startup missing " +
              selector +
              " " +
              document.body.innerText.slice(0, 150),
          );
        };
        await find(".c80-board button:enabled");
        assert(started && !resolved, "no pending receiver");
        release();
        await wait(120);
        assert(
          resolved &&
            document.querySelector(".c80-status")?.innerText.includes("USB"),
          "late peer stole selection",
        );
        await report(
          "USB ready before receiver handshake, late reply retained selection OK",
        );
        const choose = async (name) => {
          const button = [...document.querySelectorAll("aside button")].find(
            (b) => b.textContent === name,
          );
          assert(button && !button.disabled, "missing " + name);
          button.click();
          await wait(100);
        };
        for (const name of ["宏管理", "配置备份"]) {
          await choose(name);
          assert(
            (await find(".featureRead [role=alert]")).textContent.includes(
              "无法读取宏恢复记录",
            ),
            "storage mistaken for missing journal",
          );
          assert(
            !document.querySelector(".macroRecovery"),
            "false recovery prompt",
          );
        }
        (await find(".theme")).click();
        (await find("aside .bottom:enabled")).click();
        await find(".appearanceSettings");
        const lang = await find(".appearanceSettings select");
        lang.value = "en";
        lang.dispatchEvent(new Event("change", { bubbles: true }));
        (await find(".appearanceSettings input[type=checkbox]")).click();
        await wait(50);
        assert(
          lang.value === "en" && !document.querySelector(".c80.dark"),
          "session preferences lost",
        );
        await find(".storageRetry");
        Object.defineProperty(window, "localStorage", descriptor);
        (await find(".storageRetry")).click();
        await wait(100);
        assert(
          !document.querySelector(".storageRetry"),
          "storage retry failed",
        );
        assert(
          db.getItem("studio.theme") === "light" &&
            db.getItem("studio.keyLang") === "en" &&
            db.getItem("studio.recordDelays") === "true",
          "preferences not verified",
        );
        (await find('.themePicker [data-palette="miku"]')).click();
        await find(
          '.c80:not(.dark)[data-theme="miku"] .themePicker [data-palette="miku"][aria-pressed="true"]',
        );
        assert(
          db.getItem("studio.theme") === "miku",
          "Miku theme was not saved",
        );
        const miku = getComputedStyle(await find('.c80[data-theme="miku"]'));
        assert(
          miku.colorScheme === "light" &&
            CSS.supports("color", miku.getPropertyValue("--action")) &&
            CSS.supports("color", miku.getPropertyValue("--pink")) &&
            miku.getPropertyValue("--action") !==
              miku.getPropertyValue("--pink") &&
            getComputedStyle(await find(".studio-shell aside"))
              .backgroundColor === "rgba(0, 0, 0, 0)" &&
            getComputedStyle(
              await find(".studio-shell"),
            ).backgroundImage.includes("linear-gradient"),
          "Miku theme colors or native control scheme are missing",
        );
        for (const key of [
          "studio.theme",
          "studio.keyLang",
          "studio.recordDelays",
        ])
          db.removeItem(key);
        db.setItem("override_hid_check", "{");
        db.setItem(
          "via-app-store",
          JSON.stringify({
            settings: { macroEditor: null, themeName: "constructor" },
            definitions: 42,
          }),
        );
        sessionStorage.setItem("storage-checked", "1");
        await report(
          "blocked storage startup, macro and backup guard, session preferences and in-place retry OK",
        );
        location.reload();
      } catch (e) {
        await report("FAIL " + String(e));
      }
    });
    return;
  }
  window.addEventListener("DOMContentLoaded", async () => {
    try {
      const portType = window.pulseHid;
      const messages = [],
        commands = [];
      const countOf = (code) => commands.filter((c) => c === code).length;
      let onReport, externalMode;
      const until = async (query) => {
        for (let i = 0; i < 70; i++) {
          const el = document.querySelector(query);
          if (el) return el;
          await wait(80);
        }
        throw Error(
          "missing " + query + " " + document.body.innerText.slice(0, 290),
        );
      };
      let scans = 0,
        nativeLayers = 0;
      const getPorts = portType.getDevices;
      const traced = new WeakSet();
      portType.getDevices = async () => {
        scans++;
        const devices = await getPorts();
        for (const port of devices) {
          if (traced.has(port)) continue;
          traced.add(port);
          port.addEventListener("inputreport", ({ data }) => {
            if (
              externalMode !== undefined &&
              data.getUint8(0) === 8 &&
              data.getUint8(1) === 3 &&
              data.getUint8(2) === 2
            )
              data.setUint8(3, externalMode);
            if (messages.length < 20)
              messages.push("in " + data.byteLength + "/" + data.getUint8(0));
          });
          const readLayer = port.readLayer.bind(port);
          port.readLayer = async (index) => {
            if (onReport) await onReport(18);
            const layer = await readLayer(index);
            assert(
              layer.bytes.length === 256 &&
                layer.micros.length === 10 &&
                !layer.error,
              "invalid native layer",
            );
            nativeLayers++;
            for (const _ of layer.micros) commands.push(18);
            return layer;
          };
          for (const key of ["open", "sendReport"]) {
            const origin = port[key].bind(port);
            port[key] = async (...args) => {
              if (key === "sendReport" && args[0] === 0) {
                commands.push(args[1][0]);
                if (onReport) await onReport(args[1][0]);
              }
              if (messages.length < 20)
                messages.push(key + " " + (args[1]?.[0] ?? ""));
              try {
                return await origin(...args);
              } catch (e) {
                await report(key + " " + String(e));
                throw e;
              }
            };
          }
        }
        return devices;
      };
      setTimeout(() => report(messages.join(" | ")), 5000);
      await report(location.origin + " native " + !!window.pulseHid);
      const ports = await window.pulseHid.getDevices();
      assert(ports.length === 2, "endpoint count");
      await report(
        "endpoints " + ports.length + " pid " + ports[0].productId.toString(16),
      );
      for (
        let i = 0;
        i < 30 &&
        document.querySelectorAll(".c80-board button:enabled").length !== 88;
        i++
      )
        await wait(300);
      const count = document.querySelectorAll(
        ".c80-board button:enabled",
      ).length;
      await report(
        "keys " +
          count +
          " " +
          document.querySelector(".c80-status")?.innerText,
      );
      if (count !== 88) await report(messages.join(" | "));
      const desk = window.pulseDesktop;
      const go = async (name) => {
        const btn = [...document.querySelectorAll("aside button")].find(
          (b) => b.textContent === name,
        );
        assert(btn, name);
        btn.click();
        await wait(400);
      };
      const clickLabel = (selector, label) => {
        const button = [...document.querySelectorAll(selector)].find(
          (b) => b.textContent.trim() === label,
        );
        assert(button && !button.disabled, "button missing " + label);
        button.click();
      };
      if (count === 88) {
        assert(
          nativeLayers === 1 &&
            countOf(18) === 10 &&
            !commands.some((c) => [2, 8, 12, 13, 14].includes(c)),
          "eager read " + commands,
        );
        await report(
          "startup keymap blocks " + countOf(18) + " no optional reads",
        );
      }
      const dragBetween = async (from, to, ctrlKey = false) => {
        const send = (node, type) => {
          const r = node.getBoundingClientRect();
          node.dispatchEvent(
            new PointerEvent(type, {
              pointerId: 19,
              isPrimary: true,
              bubbles: true,
              button: 0,
              ctrlKey,
              clientX: r.left + r.width / 2,
              clientY: r.top + r.height / 2,
            }),
          );
        };
        send(from, "pointerdown");
        send(to, "pointermove");
        send(to, "pointerup");
        await wait(75);
      };
      if (count === 88) {
        const cell = (id) =>
          document.querySelector('.keyboard button[data-cell="' + id + '"]');
        const rightClick = async (id, expected) => {
          const node = cell(id);
          assert(node && !node.disabled, "missing cap " + id);
          const menu = new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            button: 2,
          });
          node.dispatchEvent(menu);
          await wait(60);
          assert(
            menu.defaultPrevented &&
              document.querySelectorAll(".keyboard .c80-board button")
                .length === expected,
            "layout after right click " + id,
          );
        };
        const space = cell("5:5");
        const mouse = (type) =>
          space.dispatchEvent(
            new PointerEvent(type, {
              pointerId: 27,
              isPrimary: true,
              bubbles: true,
              button: 0,
            }),
          );
        mouse("pointerdown");
        await wait(690);
        mouse("pointerup");
        assert(!cell("5:4"), "holding left button changed layout");
        await rightClick("4:13", 88);
        assert(space.title.includes("右键分键"), "missing split hint");
        await rightClick("5:5", 90);
        cell("5:4").click();
        await wait(50);
        (await until('.choices button[title*="KC_ESC "]')).click();
        await until('.keyboard .dirty[data-cell="5:4"]');
        await rightClick("1:13", 91);
        await rightClick("4:0", 92);
        await rightClick("5:8", 90);
        await rightClick("5:5", 92);
        assert(
          cell("5:4").classList.contains("dirty") &&
            !cell("5:5").classList.contains("dirty"),
          "split staging moved",
        );
        document.querySelector(".undo").click();
        await until(".review:disabled");
        document.querySelector(".redo").click();
        await until('.keyboard .dirty[data-cell="5:4"]');
        document.querySelector(".undo").click();
        await until(".review:disabled");
        await rightClick("4:1", 91);
        await rightClick("4:15", 90);
        await rightClick("5:4", 88);
        assert(
          !countOf(5) && countOf(18) === 10,
          "layout change accessed keymap",
        );
        await report(
          "Split layout right click, left hold, rejoin, pending edit and undo OK",
        );
        cell("2:1").click();
        await wait(40);
        cell("2:2").dispatchEvent(
          new MouseEvent("click", { bubbles: true, ctrlKey: true }),
        );
        await wait(40);
        assert(
          document.querySelectorAll(".keyboard .c80-board [aria-pressed=true]")
            .length === 2,
          "batch selection",
        );
        (await until('.choices button[title*="KC_ESC "]')).click();
        await until(".review:enabled");
        assert(
          document.querySelectorAll(".keyboard .dirty[data-cell]").length === 2,
          "batch edit",
        );
        document.querySelector(".undo").click();
        await until(".review:disabled");
        await report("Batch editing, redo and undo OK");
        cell("3:0").click();
        await wait(50);
        const caps = document.querySelectorAll(".keyboard .c80-board button");
        clickLabel(".tabs button", "灯光");
        const wave = await until('.choices button[title*="RGB_M_R "]');
        assert(
          wave.textContent === "波浪" && wave.title.includes("0x782D"),
          "wrong Crush wave code",
        );
        assert(
          document.querySelectorAll('.choices button[title*="RGB_M_"]')
            .length === 8,
          "direct mode count",
        );
        wave.click();
        await until('.keyboard .dirty[title*="波浪"]');
        document.querySelector(".undo").click();
        await until(".review:disabled");
        clickLabel(".tabs button", "常用");
        await until('.choices button[title*="KC_ESC "]');
        assert(!countOf(5), "light key preview wrote to keyboard");
        await report("Crush light bindings, staged legend and undo OK");
        clickLabel(".layerActions button", "定位按键");
        await until('.keyboard [data-cap="F1"][aria-pressed=true]');
        await wait(100);
        const scansAfterLocate = countOf(2);
        await wait(110);
        assert(
          scansAfterLocate > 0 && countOf(2) === scansAfterLocate,
          "matrix locator did not stop",
        );
        await dragBetween(caps[0], caps[1]);
        assert(
          document.querySelectorAll(".keyboard .c80-board .dirty").length === 2,
          "two-key swap",
        );
        document.querySelector(".undo").click();
        await until(".review:disabled");
        await dragBetween(document.querySelector(".choices button"), caps[1]);
        await until(".review:enabled");
        document.querySelector(".undo").click();
        await until(".review:disabled");
        clickLabel(".layerActions button", "复制本层");
        await wait(50);
        clickLabel(".c80-tools button", "L1");
        await until(".c80-tools button:nth-child(2).on:enabled");
        assert(countOf(18) === 20, "only L0 and L1 requested");
        clickLabel(".layerActions button", "粘贴 L0");
        await until(".review:enabled");
        document.querySelector(".undo").click();
        await until(".review:disabled");
        clickLabel(".c80-tools button", "L0");
        await wait(60);
        assert(!countOf(5), "drag or paste wrote to device");
        await report("drag, swap, layer paste and atomic undo OK");
        document.querySelector(".c80-board button").click();
        await wait(100);
        (await until(".choices button:enabled:not(.on)")).click();
        (await until(".review:enabled")).click();
        assert(
          (await until("dialog[open] .keyWarnings")).innerText.includes(
            "最后一个 Fn",
          ),
          "Fn warning",
        );
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (!key.endsWith(".auto")) return setItem.call(this, key, value);
        };
        (await until("dialog[open] .primary:enabled")).click();
        await until(".undo:enabled");
        await wait(80);
        Storage.prototype.setItem = setItem;
        assert(
          !countOf(5) &&
            !document.querySelector("dialog[open]") &&
            document.querySelector(".review:enabled") &&
            document.querySelector(".foot").innerText.includes("未写入键盘"),
          "unverified backup lost undo or sent keys",
        );
        document.querySelector(".undo").click();
        await until(".review:disabled");
        await report(
          "malformed legacy cache, discarded key backup, preserved undo and zero writes OK",
        );
        await wait(100);
        const beforeEditor = commands.length;
        const openBinding = async () => {
          (await until(".openBinding:enabled")).click();
          return until(".bindingDialog[open]");
        };
        const chooseBinding = async (text) => {
          clickLabel(".bindingDialog[open] button", text);
          await wait(35);
        };
        const enterBinding = async (field, text) => {
          const el = await until(
            '.bindingDialog[open] input[aria-label="' + field + '"]',
          );
          Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value",
          ).set.call(el, text);
          el.dispatchEvent(new Event("input", { bubbles: true }));
          await wait(35);
        };
        const checkBinding = (node, expected, enabled) => {
          const result = node.querySelector(".bindingResult").innerText;
          assert(
            result.includes(expected) &&
              node.querySelector(".primary").disabled === !enabled,
            "binding " + expected + " " + result,
          );
          assert(
            node.scrollWidth <= node.clientWidth &&
              node.scrollHeight <= node.clientHeight &&
              node.getBoundingClientRect().height < 700,
            "editor overflow " + node.scrollWidth + "/" + node.clientWidth,
          );
        };
        const editor = await openBinding();
        await chooseBinding("层操作");
        await chooseBinding("L2");
        checkBinding(editor, "0x5222", true);
        await chooseBinding("键码输入");
        await enterBinding("键码", "MO(1)extra");
        checkBinding(editor, "括号", false);
        await enterBinding("键码", "0x5224");
        checkBinding(editor, "没有 L4", false);
        await enterBinding("键码", "MACRO(0)");
        checkBinding(editor, "尚未读取", false);
        await enterBinding("键码", "MT(MOD_RCTL,KC_ESC)");
        await chooseBinding("点按 / 长按");
        checkBinding(editor, "0x3129", true);
        await chooseBinding("键盘层");
        checkBinding(editor, "0x4229", true);
        await chooseBinding("组合键");
        await enterBinding("主键", "A");
        await chooseBinding("Shift");
        checkBinding(editor, "0x1304", true);
        await chooseBinding("加入更改");
        await until(".review:enabled");
        assert(!editor.isConnected, "editor remained open");
        document.querySelector("header .theme").click();
        await wait(50);
        const reopened = await openBinding();
        checkBinding(reopened, "0x1304", false);
        await chooseBinding("Alt");
        checkBinding(reopened, "0x1704", true);
        await chooseBinding("录入组合键");
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            code: "KeyC",
            ctrlKey: true,
            cancelable: true,
          }),
        );
        await wait(45);
        checkBinding(reopened, "0x0106", true);
        await chooseBinding("取消");
        document.querySelector("header .theme").click();
        await until('.c80:not(.dark)[data-theme="miku"]');
        document.querySelector("header .theme").click();
        await until('.c80.dark[data-theme="dark"]');
        (await until(".review:enabled")).click();
        assert(
          (await until("dialog[open] .reviewList")).innerText.includes(
            "RCTL(RSFT(KC_A))",
          ),
          "cancel changed pending edit",
        );
        document.querySelector("dialog[open]").close();
        document.querySelector(".undo").click();
        await until(".review:disabled");
        assert(commands.length === beforeEditor, "editor touched HID");
        await report(
          "advanced binding validation, themes, cancel and undo OK, zero HID traffic",
        );
        await go("灯光效果");
        await until(".lightBoard");
        assert(countOf(8) === 4 && !countOf(13), "light reads " + commands);
        await report("Fn warning and lighting OK");
        await go("宏管理");
        const retry = await until(".featureRead button:enabled");
        assert(
          [...document.querySelectorAll("aside button")].some(
            (b) => b.textContent === "宏管理",
          ),
          "lost macros after failure",
        );
        retry.click();
        await until(".macroBody");
        assert(
          countOf(13) === 2 && countOf(14) === 3,
          "macro retry " + commands,
        );
        await report("macro failure and retry OK");
        const startupBlocks = countOf(18);
        assert(startupBlocks === 40, "complete layers before backup");
        await go("配置备份");
        await until(".subpage .surface .primary:enabled");
        assert(
          countOf(13) === 3 &&
            countOf(8) === 8 &&
            countOf(14) === 6 &&
            countOf(18) === startupBlocks * 2 &&
            countOf(17) === 2,
          "backup refresh " + commands,
        );
        assert(
          !commands.some((c) => [5, 7, 9, 15, 19].includes(c)),
          "unexpected write",
        );
        (await until(".subpage .row button.end.outline")).click();
        await wait(80);
        await until(".subpage .surface .primary:enabled");
        assert(
          countOf(18) === startupBlocks * 3 &&
            countOf(17) === 3 &&
            countOf(8) === 12 &&
            countOf(14) === 9,
          "manual backup refresh",
        );
        (await until(".subpage .surface .primary:enabled")).click();
        const title = await until(".snapshotDialog[open] .snapshotTitle");
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        ).set.call(title, "工作配置");
        title.dispatchEvent(new Event("input", { bubbles: true }));
        document.querySelector(".snapshotDialog input[type=checkbox]").click();
        clickLabel(".snapshotDialog button", "保存");
        const snapshotRow = await until(".snapshotRow");
        assert(
          snapshotRow.innerText.includes("工作配置") &&
            snapshotRow.innerText.includes("置顶") &&
            snapshotRow.querySelector("button:last-child").disabled,
          "pinned snapshot",
        );
        const saved = JSON.parse(
          JSON.parse(localStorage.getItem("studio.backups." + 0x320f5055))[0],
        );
        assert(saved.snapshotProtocol === 11, "missing snapshot protocol");
        await until(".snapshotInfo .currentMark");
        const quickStart = commands.length;
        (await until("header .profileHubButton:enabled")).click();
        (await until(".profileHub[open] .hubRows button:enabled")).click();
        assert(
          (await until(".restoreReview .reviewList")).innerText.includes(
            "一致",
          ),
          "quick profile mismatch",
        );
        clickLabel(".restoreReview button", "取消");
        await wait(70);
        assert(
          commands.length === quickStart,
          "opening profile wrote or reread device",
        );
        await report("current snapshot match and safe quick preview OK");
        const importBinding = async (code) => {
          const file = await until(".subpage input[type=file]");
          const transfer = new DataTransfer();
          saved.layers[0][0] = code;
          transfer.items.add(
            new File([JSON.stringify(saved)], "binding.layout.json", {
              type: "application/json",
            }),
          );
          file.files = transfer.files;
          file.dispatchEvent(new Event("change", { bubbles: true }));
          await wait(80);
        };
        const beforeImport = commands.length;
        const initialKeys = saved.layers[0].slice();
        saved.layers[0][84] = initialKeys[84] === "KC_C" ? "KC_B" : "KC_C";
        await importBinding(initialKeys[0]);
        const hiddenKey = await until(
          '.restoreReview input[data-restore="key:0:84"]',
        );
        assert(
          !hiddenKey.checked &&
            document.querySelector(".restoreReview .diffBoard[open]") &&
            document.querySelector(".restoreFooter .primary:disabled"),
          "hidden split selected silently",
        );
        hiddenKey.click();
        await wait(60);
        assert(
          document
            .querySelector(".restoreReview")
            .innerText.includes("已合并的分键轴位"),
          "missing hidden key warning",
        );
        saved.layers[0] = initialKeys.slice();
        saved.layers[0][96] = initialKeys[96] === "KC_B" ? "KC_C" : "KC_B";
        await importBinding(initialKeys[0]);
        assert(
          !document.querySelector(".restoreReview") &&
            document.body.innerText.includes("不可用的矩阵位置"),
          "matrix hole accepted",
        );
        saved.layers[0] = initialKeys;
        await report(
          "Hidden switches require selection and invalid addresses invalidate preview OK",
        );
        await importBinding("MT(MOD_LCTL | MOD_RCTL,KC_ESC)");
        assert(
          (await until(".subpage .reviewList")).innerText.includes(
            "MT(MOD_RCTL,KC_ESC)",
          ),
          "legacy right modifier import",
        );
        await importBinding("MO(256)");
        assert(
          !document.querySelector(".subpage .reviewList") &&
            document.body.innerText.includes("键码无效"),
          "bad import left a stale restore plan",
        );
        await importBinding("0x5224");
        assert(
          !document.querySelector(".subpage .reviewList") &&
            document.body.innerText.includes("没有 L4"),
          "raw layer import",
        );
        // Legacy VIA exports have no protocol metadata. Only the reviewed pair may cross connections.
        delete saved.snapshotProtocol;
        saved.vendorProductId = 0x320f5088;
        await importBinding("KC_C");
        const cross = await until(".restoreReview .transferRoute");
        assert(
          cross.textContent === "2.4G → USB" &&
            !document.querySelector(".restoreReview input:checked") &&
            document.querySelector(".restoreFooter .primary:disabled"),
          "file crossed connections without selection",
        );
        saved.vendorProductId = 0x320f5099;
        await importBinding("KC_B");
        assert(
          !document.querySelector(".restoreReview") &&
            document.body.innerText.includes("设备型号或连接协议不匹配"),
          "unrelated device accepted",
        );
        saved.vendorProductId = 0x320f5055;
        assert(beforeImport === commands.length, "backup preview touched HID");
        await report("old snapshot migration and invalid restore rejection OK");
        const viaButton = [
          ...document.querySelectorAll(".subpage button"),
        ].find((b) => b.textContent === "导出 VIA 文件");
        viaButton.click();
        await wait(250);
        assert(
          document.body.innerText.includes("VIA 文件已保存"),
          "VIA export",
        );
        await report(
          "all backup layers, macros, lighting and manual refresh OK",
        );
        await go("灯光效果");
        const geometry = () =>
          [".case", ".c80-board", "[data-cap='A']"]
            .flatMap((sel) => {
              const { x, y, width, height } = document
                .querySelector(".lightBoard " + sel)
                .getBoundingClientRect();
              return [x, y, width, height];
            })
            .join();
        const changeMode = async (id) => {
          const selector = '[data-mode="' + id + '"]';
          (await until(selector + ":enabled")).click();
          await until(selector + '[aria-pressed="true"]');
          await until(".lightLibrary .row > button:enabled");
        };
        // Change only the mock keyboard's reply. No click, write or save should be needed.
        Object.defineProperties(document, {
          hasFocus: { configurable: true, value: () => true },
          hidden: { configurable: true, value: false },
        });
        const lightWrites = countOf(7) + countOf(9);
        window.dispatchEvent(new Event("focus"));
        await wait(450);
        externalMode = 17;
        await until('[data-mode="17"][aria-pressed="true"]');
        assert(
          document.querySelector(".lightTools .row b").textContent ===
            "触发变色",
          "stale mode name",
        );
        window.dispatchEvent(new Event("blur"));
        const pausedReads = countOf(8);
        externalMode = undefined;
        await wait(850);
        assert(countOf(8) === pausedReads, "light watch ran after blur");
        window.dispatchEvent(new Event("focus"));
        await until('[data-mode="1"][aria-pressed="true"]');
        window.dispatchEvent(new Event("blur"));
        delete document.hasFocus;
        delete document.hidden;
        clickLabel(".lightBoard button", "灯光快捷键");
        await until(".lightShortcuts[open] section");
        assert(
          document.querySelectorAll(".lightShortcuts[open] section .row")
            .length === 7 &&
            document.querySelectorAll(".lightShortcuts[open] section")
              .length === 3,
          "missing hardware shortcuts",
        );
        document.querySelector(".lightShortcuts[open]").close();
        assert(
          countOf(7) + countOf(9) === lightWrites,
          "hardware sync wrote lights",
        );
        await report(
          "Fn light change, blur, refocus and side shortcuts read-only OK",
        );
        const readsBeforeMode = countOf(8);
        await changeMode(6);
        assert(
          countOf(8) === readsBeforeMode + 4,
          "mode requires full verification",
        );
        for (const level of ["5", "6"]) {
          const input = await until("#led0:enabled"),
            before = countOf(8);
          Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value",
          ).set.call(input, level);
          input.dispatchEvent(new Event("input", { bubbles: true }));
          await wait(650);
          await until(".lightLibrary .row > button:enabled");
          assert(
            input.value === level && countOf(8) === before + 1,
            "brightness needs one read",
          );
        }
        await report("brightness single read, mode full read OK");
        const baseline = geometry();
        const tabs = document.querySelectorAll(".lightLibrary nav button");
        document.querySelector(".effectGrid").scrollTop = 500;
        tabs[1].click();
        for (const id of [7, 8, 9, 17]) {
          await changeMode(id);
          assert(
            geometry() === baseline,
            "preview changed for " + id + ": " + geometry(),
          );
        }
        tabs[2].click();
        await until(".effectGrid.personal");
        assert(geometry() === baseline, "presets moved preview");
        await report("fixed preview " + baseline);
        await go("键位映射");
        clickLabel(".tabs button", "宏");
        await until('.choices button[title*="MACRO(0)"]');
        assert(
          document.querySelectorAll(".choices button").length === 16,
          "macro bindings",
        );
        document.querySelector(".choices button").click();
        (await until(".review:enabled")).click();
        assert(
          (await until("dialog[open] .keyWarnings")).innerText.includes("空宏"),
          "empty slot detection",
        );
        // The simulated first key is writable. No physical HID is available here.
        (await until("dialog[open] .primary:enabled")).click();
        await until(".review:disabled");
        await until(".profileOpen:enabled");
        assert(
          countOf(5) === 1 &&
            !countOf(4) &&
            document.querySelector(".foot").innerText.includes("已写入并核对"),
          "key write verification " + commands,
        );
        for (const label of ["恢复此键", "恢复本层"]) {
          (await until(".profileOpen:enabled")).click();
          await until(".profileDialog[open] .reviewList button");
          clickLabel(".profileDialog[open] .reviewList button", label);
          await until("dialog[open] .reviewList .row");
          assert(
            !document.querySelector(".profileDialog[open]") && countOf(5) === 1,
            "restore wrote without review",
          );
          if (label === "恢复此键") {
            document.querySelector("dialog[open]").close();
            document.querySelector(".undo").click();
            await wait(100);
          }
        }
        (await until("dialog[open] .primary:enabled")).click();
        await until(".review:disabled");
        await until(".profileOpen:enabled");
        assert(
          countOf(5) === 2 &&
            document.querySelector(".foot").innerText.includes("已写入并核对"),
          "restoration failed",
        );
        await report(
          "empty macro, simulated key write, single-key and layer restore OK",
        );
      }
      await go("宏管理");
      await until(".macroList button");
      const slot = (index) =>
        document.querySelectorAll(".macroList button")[index];
      slot(2).click();
      await wait(70);
      (await until(".advancedMacro summary")).click();
      const macroBox = await until('textarea[aria-label="宏表达式"]');
      const setMacroField = async (el, value) => {
        Object.getOwnPropertyDescriptor(
          Object.getPrototypeOf(el),
          "value",
        ).set.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        await wait(50);
      };
      const macroClick = async (label) => {
        clickLabel(".macroBody button", label);
        await wait(50);
      };
      const editorStart = commands.length;
      const labelInput = await until(".macroLabel");
      labelInput.focus();
      await setMacroField(labelInput, "复制演示");
      labelInput.blur();
      await wait(60);
      assert(slot(2).innerText.includes("复制演示"), "macro name");
      await setMacroField(macroBox, "{+KC_A,KC_B}");
      assert(
        document
          .querySelector("#macro-feedback[role=alert]")
          ?.innerText.includes("第 1 步") &&
          document.querySelector(".macroBody .foot .primary:disabled"),
        "invalid multi-down accepted",
      );
      await setMacroField(macroBox, "{+KC_LCTL}");
      assert(
        document
          .querySelector("#macro-feedback")
          .innerText.includes("尚未松开"),
        "stuck key accepted",
      );
      await setMacroField(macroBox, "a".repeat(43));
      assert(
        document
          .querySelector("#macro-feedback")
          .innerText.includes("超出 1 字节"),
        "macro capacity does not account for original raw slots",
      );
      await setMacroField(macroBox, "{KC_A}{50}{KC_C}");
      const steps = document.querySelectorAll(".sequence button");
      steps[0].click();
      await wait(35);
      steps[1].dispatchEvent(
        new MouseEvent("click", { bubbles: true, shiftKey: true }),
      );
      await wait(35);
      await macroClick("复制 2 步");
      await macroClick("粘贴 2 步");
      assert(macroBox.value === "{KC_A}{50}{KC_A}{50}{KC_C}", "range paste");
      await macroClick("撤销");
      await macroClick("取消选择");
      await dragBetween(steps[0], steps[2]);
      assert(macroBox.value === "{50}{KC_C}{KC_A}", "macro drag reorder");
      await macroClick("撤销");
      (await until(".sequence [data-kind=delay]")).click();
      await wait(50);
      await setMacroField(
        document.querySelector('input[aria-label="间隔毫秒"]'),
        "120",
      );
      await macroClick("修改间隔");
      await macroClick("前移");
      await macroClick("复制一步");
      assert(
        macroBox.value === "{120}{120}{KC_A}{KC_C}",
        "macro reorder and copy " + macroBox.value,
      );
      await macroClick("撤销");
      await macroClick("重做");
      await macroClick("删除");
      await macroClick("取消选择");
      await setMacroField(
        document.querySelector('input[aria-label="插入按键"]'),
        "B",
      );
      await macroClick("插入按键");
      assert(
        macroBox.value === "{120}{KC_A}{KC_C}{KC_B}",
        "macro step insert " + macroBox.value,
      );
      await macroClick("保存宏");
      const previewMacro = await until(".macroReview[open]");
      assert(
        previewMacro.innerText.includes(macroBox.value) &&
          previewMacro.scrollWidth <= previewMacro.clientWidth,
        "missing macro review",
      );
      await macroClick("返回编辑");
      assert(
        commands.length === editorStart && !previewMacro.open,
        "macro editor touched HID before confirmation",
      );
      await macroClick("保存宏");
      const getItem = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key) {
        if (key.startsWith("kp.macroPending."))
          throw new DOMException("denied", "SecurityError");
        return getItem.call(this, key);
      };
      await macroClick("确认写入");
      const retryJournal = await until(".retryJournal:enabled");
      assert(
        macroBox.isConnected &&
          document.querySelector(".macroBody .foot .primary:disabled"),
        "editor unmounted or save enabled while storage unavailable",
      );
      assert(
        !countOf(16) &&
          !countOf(15) &&
          (await report("draft-status")) === "true",
        "macro journal failure lost draft or wrote",
      );
      Storage.prototype.getItem = getItem;
      retryJournal.click();
      await until(".macroBody .foot .primary:enabled");
      assert(
        (await until(".macroBody textarea:enabled")).value ===
          "{120}{KC_A}{KC_C}{KC_B}" &&
          !countOf(16) &&
          !countOf(15),
        "macro retry replayed or lost edits",
      );
      await report(
        "runtime macro storage failure, draft preserved and manual retry without replay OK",
      );
      await macroClick("保存宏");
      await macroClick("确认写入");
      await until(".macroBody textarea:enabled");
      for (
        let i = 0;
        i < 30 &&
        !document
          .querySelector("#macro-feedback")
          ?.innerText.includes("已保存 M2");
        i++
      )
        await wait(70);
      assert(
        document
          .querySelector("#macro-feedback")
          ?.innerText.includes("已保存 M2") &&
          countOf(16) === 1 &&
          countOf(15) === 4,
        "macro verification failed " + document.body.innerText.slice(-300),
      );
      assert(
        (await report("macro-preserved")) === "true",
        "untouched raw macro slot changed",
      );
      assert(
        !Object.keys(localStorage).some((k) =>
          k.startsWith("kp.macroPending."),
        ),
        "verified macro journal was retained",
      );
      slot(0).click();
      await wait(70);
      assert(
        macroBox.value === "" &&
          [...document.querySelectorAll(".macroActions button")].find(
            (b) => b.textContent === "撤销",
          ).disabled,
        "cross-slot undo",
      );
      await report(
        "macro editor limits, history, review, confirmed write, readback and raw slot preservation OK",
      );
      // Select across three domains, interrupt the final write and recover only the verified changes.
      await go("配置备份");
      await until(".subpage .setting.row");
      const candidate = JSON.parse(
        JSON.parse(localStorage.getItem("studio.backups." + 0x320f5055))[0],
      );
      candidate.layers[0][0] = "KC_D";
      candidate.layers[1][0] = "KC_C";
      candidate.macros[3] = "private-demo";
      candidate.macros[4] = "x".repeat(43);
      candidate.lighting = [9, 6, 4, 80, 120];
      const upload = async () => {
        const file = await until(".subpage input[type=file]:enabled");
        const transfer = new DataTransfer();
        transfer.items.add(
          new File([JSON.stringify(candidate)], "check.layout.json"),
        );
        file.files = transfer.files;
        file.dispatchEvent(new Event("change", { bubbles: true }));
        await wait(80);
        return until(".restoreReview");
      };
      const choose = async (id) => {
        (await until(`.restoreReview [data-restore="${id}"]:enabled`)).click();
        await wait(35);
      };
      const pickRestore = async (label) => {
        clickLabel(".restoreReview button", label);
        await wait(40);
      };
      const diffStart = commands.length;
      const view = await upload();
      assert(
        !view.innerText.includes("private-demo") &&
          view.querySelector("[role=alert]")?.innerText.includes("超出") &&
          view.querySelector(".restoreFooter .primary:disabled"),
        "overfull bank or unmasked macro",
      );
      await pickRestore("查看宏内容");
      assert(
        view.innerText.includes("private-demo"),
        "macro preview not revealed",
      );
      await pickRestore("隐藏宏内容");
      await pickRestore("清空选择");
      assert(
        !view.querySelector("input:checked") &&
          !view.querySelector(".keyWarnings") &&
          view.querySelector(".restoreFooter .primary:disabled"),
        "empty selection accepted",
      );
      view.querySelector(".diffBoard summary").click();
      await wait(45);
      const diffKey = view.querySelector(".diffBoard .changedCap:enabled");
      diffKey.click();
      await wait(50);
      assert(
        view.querySelector(".restoreLine input:checked") &&
          diffKey.getAttribute("aria-pressed") === "true",
        "key diagram selection",
      );
      diffKey.click();
      await wait(50);
      view.querySelector(".diffBoard summary").click();
      await choose("key:0:0");
      await choose("macro:3");
      await choose("light:2");
      assert(
        view.querySelector(".keyWarnings") &&
          view.querySelector('input[aria-label="宏"]').indeterminate &&
          !view.querySelector("p[role=alert]"),
        "partial review warnings or capacity",
      );
      assert(
        view.scrollWidth <= view.clientWidth &&
          view.querySelector(".reviewList").scrollWidth <=
            view.querySelector(".reviewList").clientWidth,
        "restore preview overflow",
      );
      await pickRestore("核对恢复");
      const confirmRestore = await until(".restoreConfirm[open]");
      assert(
        confirmRestore.innerText.includes("M3") &&
          !confirmRestore.innerText.includes("M4") &&
          confirmRestore.innerText.includes("速度") &&
          !confirmRestore.innerText.includes("亮度") &&
          confirmRestore.innerText.includes("L0 × 1"),
        "scope mismatch",
      );
      await pickRestore("返回选择");
      assert(
        commands.length === diffStart && !confirmRestore.open,
        "selection or cancel touched HID",
      );
      await pickRestore("核对恢复");
      const keyStart = countOf(5),
        macroStart = countOf(16),
        lightStart = countOf(7);
      // Speed reads are fixed at 2 in this simulator. A request for 4 must fail verification.
      await pickRestore("确认恢复");
      await until(".subpage .surface > p[role=alert]");
      const recovery = () =>
        JSON.parse(localStorage.getItem("kp.recovery." + 0x320f5055));
      const interrupted = recovery();
      assert(
        interrupted?.stage === "灯光" &&
          interrupted.progress.verifiedKeys === 1 &&
          interrupted.progress.verifiedSlots === 1 &&
          interrupted.progress.verifiedFields === 0 &&
          countOf(5) === keyStart + 1 &&
          countOf(16) === macroStart + 1 &&
          countOf(7) === lightStart + 1,
        "incorrect partial restore " + document.body.innerText.slice(-285),
      );
      assert(
        JSON.parse(interrupted.raw).macros[2] &&
          !JSON.parse(interrupted.raw).macros[3] &&
          !document.querySelector(".restoreReview"),
        "missing original recovery image",
      );
      clickLabel(".subpage .surface button", "重新读取");
      await until(".restoreRecord .outline:enabled");
      clickLabel(".restoreRecord button", "对比恢复点");
      await until('.restoreReview [data-restore="macro:3"]');
      assert(
        document.querySelectorAll(".restoreReview [data-restore]").length ===
          2 &&
          document.querySelector('[data-restore="key:0:0"]') &&
          (await report("macro-preserved")) === "true",
        "untouched keys, lighting or macros changed",
      );
      await pickRestore("核对恢复");
      await pickRestore("确认恢复");
      await until(".restoreRecord .outline:enabled");
      assert(
        recovery().stage === "完成" &&
          interrupted.raw === recovery().raw &&
          countOf(7) === lightStart + 1 &&
          countOf(16) === macroStart + 2 &&
          countOf(5) === keyStart + 2,
        "recovery changed an unselected group",
      );
      const selectMode = async () => {
        await upload();
        await pickRestore("清空选择");
        await choose("light:1");
        await pickRestore("核对恢复");
      };
      await selectMode();
      await report("external-mode-change");
      await pickRestore("确认恢复");
      await until(".restoreRecord .outline:enabled");
      assert(
        document.body.innerText.includes("键盘配置已变化") &&
          countOf(7) === lightStart + 1 &&
          recovery().raw === interrupted.raw,
        "external change overwritten",
      );
      await selectMode();
      await pickRestore("确认恢复");
      await until(".restoreRecord .outline:enabled");
      assert(
        recovery().stage === "完成" &&
          recovery().progress.verifiedFields === 1 &&
          countOf(7) === lightStart + 2 &&
          countOf(16) === macroStart + 2 &&
          countOf(5) === keyStart + 2,
        "mode-only restore touched another domain",
      );
      await upload();
      await pickRestore("清空选择");
      await choose("light:2");
      await pickRestore("核对恢复");
      await pickRestore("确认恢复");
      await until(".subpage .surface > p[role=alert]");
      const beforeKeep = recovery();
      const changesWritten = () =>
        commands.filter((c) => [5, 7, 9, 15, 16, 19].includes(c)).length;
      const writesAtFailure = changesWritten();
      clickLabel(".subpage .surface button", "重新读取");
      await until(".restoreRecord .outline:enabled");
      clickLabel(".restoreRecord button", "保留当前配置");
      await until(".keepRestore[open]");
      clickLabel(".keepRestore button", "取消");
      assert(
        recovery().stage === "灯光",
        "cancel acknowledged an interrupted operation",
      );
      clickLabel(".restoreRecord button", "保留当前配置");
      clickLabel(".keepRestore[open] button", "确认保留");
      // The old compare button is still enabled in the click task. Wait for
      // the interrupted-only acknowledgement dialog to unmount as well.
      const acceptedAtClick = !!recovery().accepted;
      await until(".restoreRecord:not(:has(.keepRestore)) .outline:enabled");
      await report(
        `keep-current accepted at click ${acceptedAtClick}, after recheck ${!!recovery().accepted}, writes ${changesWritten() - writesAtFailure}`,
      );
      assert(
        recovery().accepted &&
          beforeKeep.raw === recovery().raw &&
          writesAtFailure === changesWritten() &&
          document.body.innerText.includes("已保留当前配置"),
        "keeping current changed the device or removed recovery point",
      );
      await report(
        "selective restore, capacity, review, interruption, recovery, stale baseline, mode-only write and keep-current OK",
      );
      {
        const localKey = "studio.backups.839864405";
        const entries = () => JSON.parse(localStorage.getItem(localKey));
        const pinned = entries()[0];
        const start = commands.length;
        const rowAction = (index, name) =>
          clickLabel(`.snapshotRow[data-slot="${index}"] button`, name);
        const add = async () => {
          clickLabel(".snapshotShelf > .row button", "保存本地快照");
          await until(".snapshotDialog[open]");
        };
        const accept = async (name) => {
          clickLabel(".snapshotDialog[open] button", name);
          await until(".snapshotShelf:not(:has(.snapshotDialog))");
        };
        const beforeExport = JSON.parse(await report("read-test-layout"));
        assert(
          beforeExport?.created !== JSON.parse(pinned).created,
          "snapshot export fixture must differ",
        );
        rowAction(0, "导出");
        const status = await until(".subpage .surface > p[role=status]");
        for (let i = 0; i < 60 && status.textContent !== "VIA 文件已保存"; i++)
          await wait(50);
        assert(
          status.textContent === "VIA 文件已保存",
          "snapshot export did not finish",
        );
        const data = JSON.parse(await report("read-test-layout"));
        const original = JSON.parse(pinned);
        assert(
          data &&
            data.created === original.created &&
            data.name === "Crush 80" &&
            !("pinned" in data) &&
            !("snapshotTitle" in data) &&
            !("snapshotProtocol" in data) &&
            JSON.stringify(data.macros) === JSON.stringify(original.macros),
          "saved export used live data or leaked metadata",
        );
        assert(
          JSON.stringify(data.layers) === JSON.stringify(original.layers) &&
            JSON.stringify(data.lighting) === JSON.stringify(original.lighting),
          "snapshot export changed layers or lights",
        );
        rowAction(0, "分享无宏版");
        await wait(120);
        const shared = JSON.parse(await report("read-test-layout"));
        assert(
          !("macros" in shared) &&
            !("snapshotTitle" in shared) &&
            !("created" in shared) &&
            JSON.stringify(shared.layers) === JSON.stringify(original.layers),
          "share metadata",
        );
        rowAction(0, "对比");
        assert(
          (await until(".restoreTop h2")).textContent.includes("工作配置"),
          "lost snapshot label",
        );
        clickLabel(".restoreReview button", "取消");
        for (let i = 1; i < 8; i++) {
          if (i === 2) {
            clickLabel(".snapshotShelf > .row button", "变更时间线");
            await wait(60);
            assert(
              document
                .querySelector(".snapshotShelf")
                .innerText.includes("最早记录") && commands.length === start,
              "timeline should read local data only",
            );
            clickLabel(".snapshotShelf > .row button", "返回列表");
            await wait(60);
          }
          await add();
          await accept("保存");
        }
        assert(
          entries().length === 8 &&
            entries()[7] === pinned &&
            document.querySelector(".snapshotRow").dataset.slot === "7",
          "pin sort or storage index",
        );
        const before = localStorage.getItem(localKey);
        await add();
        assert(
          document.querySelector(
            ".snapshotDialog button[type=submit]:disabled",
          ) && !document.querySelector('.snapshotDialog option[value="7"]'),
          "automatic replacement or pin listed",
        );
        await accept("取消");
        assert(
          localStorage.getItem(localKey) === before,
          "cancelled replacement",
        );
        await add();
        const select = await until(".snapshotDialog select");
        assert(
          new Set([...select.options].map((o) => o.textContent)).size ===
            select.options.length,
          "ambiguous replacement choices",
        );
        assert(
          [...document.querySelectorAll(".snapshotRow")].every(
            (row) => row.scrollWidth <= row.clientWidth + 1,
          ),
          "snapshot list overflow",
        );
        select.value = "2";
        select.dispatchEvent(new Event("change", { bubbles: true }));
        await until(".snapshotDialog[open] button[type=submit]:enabled");
        await accept("确认替换");
        assert(
          JSON.stringify(entries().slice(1)) ===
            JSON.stringify(JSON.parse(before).filter((_, i) => i !== 2)),
          "wrong replacement",
        );
        rowAction(0, "编辑");
        const editName = await until(".snapshotDialog[open] .snapshotTitle");
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        ).set.call(editName, "测试改名");
        editName.dispatchEvent(new Event("input", { bubbles: true }));
        await accept("保存");
        assert(JSON.parse(entries()[0]).snapshotTitle === "测试改名", "rename");
        for (let i = 6; i >= 0; i--) {
          rowAction(i, "删除");
          await until(".snapshotDialog[open]");
          await accept("确认删除");
        }
        assert(
          entries().length === 1 &&
            entries()[0] === pinned &&
            commands.length === start,
          "snapshot management touched HID or pinned data",
        );
        await report(
          "named pinned snapshot, isolated VIA export, explicit replacement and deletion without HID OK",
        );
        const recoveryBefore = localStorage.getItem("kp.recovery.839864405");
        const damaged = JSON.stringify([pinned, "{broken"]);
        localStorage.setItem(localKey, damaged);
        clickLabel(".subpage .surface button", "重新读取");
        await until(".snapshotShelf [role=alert] button:enabled");
        const beforeRepair = commands.length;
        assert(
          document.querySelector(".snapshotShelf > .row .primary:disabled") &&
            document.querySelector(".snapshotRow .outline:enabled"),
          "damaged snapshot controls",
        );
        clickLabel(".snapshotShelf [role=alert] button", "清理异常记录");
        await until(".snapshotDialog[open]");
        await accept("取消");
        assert(
          localStorage.getItem(localKey) === damaged,
          "cleanup before confirmation",
        );
        clickLabel(".snapshotShelf [role=alert] button", "清理异常记录");
        await until(".snapshotDialog[open]");
        await accept("确认清理");
        assert(
          entries().length === 1 &&
            entries()[0] === pinned &&
            recoveryBefore === localStorage.getItem("kp.recovery.839864405") &&
            commands.length === beforeRepair,
          "cleanup touched valid snapshot, device or recovery",
        );
        await report(
          "damaged records, explicit cleanup, preserved recovery and readable snapshots OK",
        );
      }
      const sample = { name: "星光", v: [5, 10, 3, 125, 200] };
      localStorage.setItem("kp.mine", JSON.stringify([sample]));
      localStorage.setItem(
        "kp.rules",
        JSON.stringify([{ exe: "example.exe", scene: sample }]),
      );
      await go("设置");
      clickLabel(".settingsNav button", "资料与联动");
      await wait(60);
      const libraryCommands = commands.length;
      const setSecret = async () => {
        for (const input of document.querySelectorAll(
          ".libraryDialog[open] input[type=password]",
        )) {
          Object.getOwnPropertyDescriptor(
            HTMLInputElement.prototype,
            "value",
          ).set.call(input, "test passphrase");
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        (
          await until(".libraryDialog[open] button[type=submit]:enabled")
        ).click();
      };
      (await until("[data-library=export]:enabled")).click();
      await until(".libraryDialog[open] input[type=password]");
      await setSecret();
      await until(".libraryPanel [role=status]");
      const file = await report("read-test-library");
      assert(
        file.startsWith("KeyPulse-Library-1.") && !file.includes("example.exe"),
        "encrypted library",
      );
      localStorage.removeItem("kp.mine");
      localStorage.removeItem("kp.rules");
      const backup = "studio.backups.839864405";
      const saved = JSON.parse(localStorage.getItem(backup));
      assert(saved?.length === 1, "manual snapshot missing");
      localStorage.removeItem(backup);
      const pick = await until(".libraryPanel input[type=file]");
      const transfer = new DataTransfer();
      transfer.items.add(new File([file], "test.keypulse"));
      pick.files = transfer.files;
      pick.dispatchEvent(new Event("change", { bubbles: true }));
      await until(".libraryDialog[open] input[type=password]");
      await setSecret();
      await until(".libraryDialog[open] .planGroup");
      assert(
        !localStorage.getItem("kp.mine") && !localStorage.getItem(backup),
        "preview changed data",
      );
      (await until(".libraryDialog[open] button[type=submit]:enabled")).click();
      await until(".libraryPanel [role=status]");
      const toggle = await until('input[aria-label="启用 example.exe"]');
      assert(
        !toggle.checked &&
          JSON.parse(localStorage.getItem("kp.rules"))[0].enabled === false,
        "rule active after import",
      );
      assert(
        JSON.parse(localStorage.getItem("kp.mine"))[0].name === sample.name &&
          JSON.parse(localStorage.getItem(backup))[0] === saved[0],
        "round trip",
      );
      assert(commands.length === libraryCommands, "library touched HID");
      await report(
        "encrypted local export, preview, manual snapshot and inactive rules OK",
      );
      const enterText = async (selector, value) => {
        const input = await until(selector);
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        ).set.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await wait(35);
      };
      {
        const presets = () => JSON.parse(localStorage.getItem("kp.mine"));
        const links = () => JSON.parse(localStorage.getItem("kp.rules"));
        const originalRules = localStorage.getItem("kp.rules");
        const nameField = '.presetEdit[open] input[aria-label="预设名称"]';
        // Reopen the lighting page after importing from Settings.
        await go("灯光效果");
        clickLabel(".lightLibrary nav button", "我的预设");
        await until('.personal .loadScene[title="星光"]:enabled');
        const start = commands.length;
        clickLabel(".lightLibrary .row > button", "＋ 保存预设");
        await enterText(nameField, "桌面");
        clickLabel(".presetEdit[open] button", "保存");
        await until('.personal .loadScene[title="桌面"]');
        assert(
          presets().length === 2 && presets()[1].name === sample.name,
          "import overwritten from hidden tab",
        );
        (await until('.editPreset[aria-label="编辑 星光"]')).click();
        await enterText(nameField, "桌面");
        assert(
          document.querySelector(".presetEdit .primary:disabled"),
          "duplicate name accepted",
        );
        await enterText(nameField, "夜间");
        clickLabel(".presetEdit button", "保存");
        await until('.editPreset[aria-label="编辑 夜间"]');
        assert(
          presets()[1].v.join() === sample.v.join() &&
            localStorage.getItem("kp.rules") === originalRules,
          "rename changed values or rule",
        );
        document.querySelector('.editPreset[aria-label="编辑 夜间"]').click();
        (await until(".presetEdit .replacePreset input")).click();
        await wait(40);
        clickLabel(".presetEdit button", "确认替换");
        await until(".lightLibrary:not(:has(.presetEdit))");
        assert(
          presets()[0].v.join() === presets()[1].v.join() &&
            localStorage.getItem("kp.rules") === originalRules,
          "preset replacement affected rule",
        );
        document.querySelector('.editPreset[aria-label="编辑 夜间"]').click();
        await enterText(nameField, "失效编辑");
        const external = JSON.stringify([...presets(), sample]);
        localStorage.setItem("kp.mine", external);
        clickLabel(".presetEdit button", "保存");
        await until(".presetEdit [role=alert]");
        assert(
          localStorage.getItem("kp.mine") === external,
          "stale preset write",
        );
        clickLabel(".presetEdit button", "取消");
        await until('.editPreset[aria-label="编辑 星光"]');
        assert(commands.length === start, "editing presets touched HID");
        await go("设置");
        clickLabel(".settingsNav button", "资料与联动");
        await wait(60);
        const commandStart = commands.length;
        clickLabel(".ruleRows button", "编辑");
        const menu = await until(".ruleEdit select");
        menu.value = "1";
        menu.dispatchEvent(new Event("change", { bubbles: true }));
        (await until(".ruleEdit .primary:enabled")).click();
        await until(".ruleSettings:not(:has(.ruleEdit))");
        assert(
          links()[0].pausedScene.name === "夜间" &&
            !links()[0].scene &&
            !links()[0].enabled,
          "editing imported rule enabled it",
        );
        clickLabel(".ruleSettings button", "添加规则");
        await enterText(".ruleEdit input", "EXAMPLE.EXE");
        assert(
          document.querySelector(".ruleEdit .primary:disabled"),
          "duplicate app replaced inactive rule",
        );
        clickLabel(".ruleEdit button", "取消");
        await until(".ruleSettings:not(:has(.ruleEdit))");
        const mixed = JSON.stringify([
          ...links(),
          { exe: "EXAMPLE.EXE", scene: sample },
          null,
        ]);
        localStorage.setItem("kp.rules", mixed);
        window.dispatchEvent(new Event("kp-rules"));
        (await until(".ruleSettings .shelfNotice button")).click();
        await until(".repairShelf[open]");
        clickLabel(".repairShelf button", "取消");
        assert(
          localStorage.getItem("kp.rules") === mixed,
          "cancel deleted rules",
        );
        await until(".ruleSettings:not(:has(.repairShelf))");
        document.querySelector(".ruleSettings .shelfNotice button").click();
        await until(".repairShelf[open]");
        clickLabel(".repairShelf button", "确认清理");
        await until(".ruleRows input:enabled");
        assert(
          links().length === 1 &&
            links()[0].pausedScene.name === "夜间" &&
            !links()[0].scene &&
            commands.length === commandStart,
          "repair or rule edit touched HID",
        );
        const monitoring = async () =>
          (await report("monitor-status")) === "true";
        assert(
          !(await monitoring()),
          "monitor running with paused or invalid rules",
        );
        const oldPresets = localStorage.getItem("kp.mine");
        const targetMode = presets()[0].v[1] === 6 ? 5 : 6;
        const bulk = Array.from({ length: 27 }, (_, i) => ({
          name: "批量" + i,
          v: [6, targetMode, 2, 130, 200],
        }));
        localStorage.setItem("kp.mine", JSON.stringify(bulk));
        window.dispatchEvent(new Event("kp-presets"));
        (await until(".managePresets")).click();
        await until(".manageLighting[open] .presetPages");
        assert(
          document.querySelectorAll(".manageLighting .reviewList svg")
            .length === 12,
          "unbounded preset list",
        );
        clickLabel(".manageLighting .presetPages button", "下一页");
        await wait(45);
        assert(
          document.querySelector(".manageLighting .reviewList b")
            .textContent === "批量12",
          "preset page offset",
        );
        await enterText(".manageLighting input[type=search]", "批量26");
        (await until(".manageLighting .reviewList button")).click();
        await enterText(nameField, "独立编辑");
        clickLabel(".presetEdit button", "保存");
        await until(".manageLighting:not(:has(.presetEdit))");
        assert(
          presets()[26].name === "独立编辑" && presets()[0].name === "批量0",
          "search edited wrong row",
        );
        document.querySelector(".manageLighting > .row button").click();
        await until(".libraryPanel:not(:has(.manageLighting))");
        assert(
          commands.length === commandStart,
          "local management touched device",
        );
        clickLabel(".ruleSettings button", "添加规则");
        await enterText(".ruleEdit input", "Focus.exe");
        const writesBefore = countOf(7),
          commitsBefore = countOf(9);
        onReport = async (code) => {
          if (code === 8) {
            onReport = undefined;
            await report("elsewhere.exe");
          }
        };
        // The smoke host emits focus.exe immediately on enabling the monitor.
        clickLabel(".ruleEdit button", "添加并启用");
        await until('.ruleRows input[aria-label="启用 focus.exe"]:checked');
        for (let i = 0; i < 60 && onReport; i++) await wait(50);
        await until("aside button:enabled");
        await wait(100);
        assert(
          (await monitoring()) && !onReport && writesBefore === countOf(7),
          "stale foreground caused a write",
        );
        await report("focus.exe");
        for (let i = 0; i < 60 && countOf(7) === writesBefore; i++)
          await wait(50);
        await until("aside button:enabled");
        assert(
          countOf(7) === writesBefore + 1 && countOf(9) === commitsBefore,
          "rule wrote unexpected lighting fields or persisted mode",
        );
        document
          .querySelector('.ruleRows input[aria-label="启用 focus.exe"]')
          .click();
        for (let i = 0; i < 30 && (await monitoring()); i++) await wait(40);
        assert(
          !(await monitoring()) && !links()[0].scene,
          "monitor not stopped on last pause",
        );
        clickLabel(".ruleRows button", "编辑");
        await until(".ruleEdit[open]");
        clickLabel(".ruleEdit button", "移除");
        await wait(50);
        clickLabel(".ruleEdit button", "确认移除");
        await until(".ruleSettings:not(:has(.ruleEdit))");
        assert(
          links().length === 1 && links()[0].exe === "example.exe",
          "wrong rule removed",
        );
        localStorage.setItem("kp.mine", oldPresets);
        window.dispatchEvent(new Event("kp-presets"));
        await report(
          "paginated search, selected edit, foreground change during read, temporary mode and last monitor shutdown OK",
        );
        await report(
          "preset import refresh, rename, replace, stale edit, rule isolation, paused edit and confirmed cleanup OK",
        );
      }
      assert(document.querySelector(".windowSettings"), "no settings");
      assert(!document.querySelector(".kpBar"), "duplicate title bar");
      const ask = async () => {
        await report("close");
        return until(".closeDialog[open]");
      };
      // Simulate a focused test page without raising the hidden WebView.
      Object.defineProperties(document, {
        hasFocus: { configurable: true, value: () => true },
        hidden: { configurable: true, value: false },
      });
      await go("按键测试");
      {
        const before = commands.length;
        const views = [...document.querySelectorAll(".testSummary nav button")];
        assert(
          views.length === 2 &&
            views[0].textContent === "状态" &&
            views[1].textContent.startsWith("未测试"),
          "unexpected test views",
        );
        await until(".testPage .delayLabel");
        assert(
          document.querySelector(".testPage progress").max === 87,
          "system coverage included Fn",
        );
        // Measure both clocks on the installed WebView2 runtime, in this test only.
        const minStepUs = (read) => {
          let last = read();
          let min = Infinity;
          for (let i = 0; i < 16000; i++) {
            const next = read();
            const delta = Math.round((next - last) * 1000);
            if (delta > 0) min = Math.min(min, delta);
            last = next;
          }
          return min;
        };
        const nowStep = minStepUs(() => performance.now());
        const keyStep = minStepUs(() => new KeyboardEvent("keydown").timeStamp);
        await report(
          `timing isolated=${window.crossOriginIsolated} now=${nowStep}us event=${keyStep}us`,
        );
        assert(window.crossOriginIsolated, "desktop timing isolation missing");
        window.dispatchEvent(new Event("focus"));
        await wait(60);
        const send = (code, type = "keydown", repeat = false) =>
          window.dispatchEvent(
            new KeyboardEvent(type, { code, repeat, cancelable: true }),
          );
        const shape = (cap) => {
          const face = cap.querySelector("b"),
            style = getComputedStyle(face),
            outer = getComputedStyle(cap);
          return [
            face.textContent,
            face.offsetTop,
            face.offsetLeft,
            face.offsetWidth,
            face.offsetHeight,
            style.font,
            style.boxShadow,
            style.borderRadius,
            outer.background,
            outer.boxShadow,
            getComputedStyle(face, "::after").content,
          ].join("|");
        };
        const originals = new Map(
          [...document.querySelectorAll(".testPage [data-cap]")].map((el) => [
            el,
            shape(el),
          ]),
        );
        const delayed = new KeyboardEvent("keydown", {
          code: "KeyA",
          cancelable: true,
        });
        await wait(22);
        window.dispatchEvent(delayed);
        const a = await until('.testPage [data-cap="A"] .capReading');
        const first = a.textContent;
        assert(parseFloat(first) >= 15, "event timestamp ignored " + first);
        assert(
          /^\d+\.\d{3}$/.test(first) &&
            document.querySelector(".testPage .delayLabel b").textContent ===
              first + " ms" &&
            a.parentElement.title.endsWith(first + " ms"),
          "inconsistent delay precision",
        );
        const faceA = a.parentElement.querySelector("b");
        const pressed = getComputedStyle(faceA).backgroundImage;
        assert(
          pressed.includes("gradient") &&
            shape(a.parentElement) === originals.get(a.parentElement),
          "pressed cap lost its shape",
        );
        send("KeyA", "keydown", true);
        send("KeyA", "keyup");
        for (const code of [
          "Digit1",
          "Space",
          "KeyF",
          "ArrowLeft",
          "Tab",
          "Backspace",
          "ShiftRight",
          "PageDown",
        ]) {
          if (code === "Digit1" || code === "KeyF") {
            const late = new KeyboardEvent("keydown", {
              code,
              cancelable: true,
            });
            Object.defineProperty(late, "timeStamp", {
              value: performance.now() - 1234.567,
            });
            window.dispatchEvent(late);
          } else send(code);
          send(code, "keyup");
        }
        await wait(100);
        const readouts = () => [
          ...document.querySelectorAll(".testPage .capReading"),
        ];
        assert(
          readouts().length === 9 &&
            readouts().every((el) => /^\d+\.\d{3}$/.test(el.textContent)) &&
            readouts().filter((el) => parseFloat(el.textContent) >= 1200)
              .length >= 2 &&
            a.textContent === first &&
            getComputedStyle(faceA).backgroundImage !== pressed,
          "release, repeat or independent readings",
        );
        for (const el of readouts()) {
          const key = el.parentElement,
            legend = key.querySelector("b");
          const actual = el.getBoundingClientRect(),
            face = legend.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(legend);
          assert(
            originals.get(key) === shape(key) &&
              actual.left >= face.left - 1 &&
              actual.bottom <= face.bottom + 1 &&
              actual.right <= face.right + 1 &&
              getComputedStyle(legend).backgroundImage.includes("gradient"),
            "key face changed or reading clipped " + key.dataset.cap,
          );
          for (const rect of range.getClientRects()) {
            assert(
              rect.width === 0 ||
                rect.right <= actual.left + 1 ||
                rect.bottom <= actual.top + 1,
              "legend overlaps delay " + key.dataset.cap,
            );
          }
        }
        const metrics = () => document.querySelector(".testMetrics").innerText;
        assert(
          metrics().includes("1000 Hz") &&
            metrics().includes("0/48") &&
            metrics().includes("P95"),
          "rate initialization " + metrics(),
        );
        assert(
          (await report("simulate-rate")) === "true",
          "raw observation unavailable",
        );
        for (let i = 0; i < 80 && !metrics().includes("≈ 1000 Hz"); i++) {
          await wait(25);
        }
        assert(
          metrics().includes("≈ 1000 Hz") &&
            document
              .querySelector(".rateEstimate")
              .title.includes("频谱峰值 1000.00 Hz") &&
            metrics().includes("周期偏差") &&
            !metrics().includes("—"),
          "rate result " + metrics(),
        );
        window.dispatchEvent(new Event("blur"));
        await wait(100);
        assert(
          (await report("simulate-rate")) === "false",
          "capture still active after blur",
        );
        assert(metrics().includes("≈ 1000 Hz"), "rate lost on blur");
        timingChannel = undefined;
        window.dispatchEvent(new Event("focus"));
        for (
          let i = 0;
          i < 80 && (!timingChannel || !metrics().includes("周期偏差"));
          i++
        )
          await wait(25);
        assert(
          timingChannel &&
            metrics().includes("周期偏差") &&
            !metrics().includes("0/48"),
          "rate window not restored " + metrics(),
        );
        await report(
          "foreground pause, no background input and spectrum resume OK",
        );
        assert(
          (await report("simulate-uncertain")) === "true",
          "missing uncertainty fixture",
        );
        for (let i = 0; i < 80 && !metrics().includes("待确认"); i++)
          await wait(25);
        const candidates = document.querySelector(".rateEstimate").title;
        assert(
          metrics().includes("待确认") &&
            metrics().includes("上次 ≈ 1000 Hz") &&
            !metrics().includes("周期偏差") &&
            candidates.includes("强度") &&
            candidates.includes("另有"),
          "ambiguous rate " + metrics() + candidates,
        );
        clickLabel(".testSummary button", "测试报告");
        const testReport = await until(".testReport[open]");
        assert(
          testReport.textContent.includes("已测 9 / 87") &&
            testReport.textContent.includes("回报率估算") &&
            !testReport.textContent.includes("KeyA"),
          "aggregate report",
        );
        testReport.close();
        await wait(60);
        views[1].click();
        await wait(80);
        assert(!readouts().length, "delay should hide in untested");
        views[0].click();
        await wait(80);
        assert(readouts().length === 9, "lost readings switching views");
        clickLabel(".testBar button", "暂停测试");
        await wait(80);
        send("KeyZ");
        await wait(60);
        assert(
          (await report("simulate-rate")) === "false",
          "paused capture still running",
        );
        assert(readouts().length === 9, "paused key updated");
        clickLabel(".testBar button", "继续测试");
        await wait(80);
        clickLabel(".testBar button", "重置");
        await wait(80);
        assert(
          !readouts().length && commands.length === before,
          "reset or unexpected HID traffic",
        );
        assert(
          metrics().includes("0/48") && !metrics().includes("≈"),
          "stale estimate after reset",
        );
        rawTiming = true;
        timingChannel = undefined;
        clickLabel(".testBar button", "重置");
        const label = () => document.querySelector(".testPage .delayLabel");
        for (let i = 0; i < 120 && !label().title.includes("±"); i++)
          await wait(25);
        assert(
          label().innerText.includes("主机输入延迟") &&
            label().title.includes("±") &&
            label().title.includes("重试") &&
            label().title.includes("漂移") &&
            timingChannel,
          "native clock missing " + label().title,
        );
        assert(
          (await report("simulate-press")) === "true",
          "native press fixture missing",
        );
        const stamp = await timingChannel.take(30);
        assert(
          Number.isFinite(stamp) && (await timingChannel.take(30)) === null,
          "single-use press fixture",
        );
        send("KeyA");
        await wait(50);
        assert(
          !readouts().length && commands.length === before,
          "untrusted input or HID write",
        );
        await report(
          "QPC calibration, native press consumption and untrusted event exclusion OK",
        );
        await report(
          "USB ceiling, simulated raw timing, statistics, pause and reset OK",
        );
        await report(
          "three-decimal per-key input delay, no heatmap, layout, repeat, pause, reset and zero HID traffic OK",
        );
      }
      const modal = await ask();
      const initialCount = document.querySelector(".testPage h2").textContent;
      for (const code of ["Escape", "Enter", "Space"]) {
        const key = new KeyboardEvent("keydown", {
          code,
          bubbles: true,
          cancelable: true,
        });
        modal.querySelector("button").dispatchEvent(key);
        assert(!key.defaultPrevented, "preview consumed dialog key " + code);
      }
      await wait(80);
      assert(
        document.querySelector(".testPage h2").textContent === initialCount,
        "dialog key leaked",
      );
      modal.querySelector(".closeHeading button").click();
      await go("设置");
      delete document.hasFocus;
      delete document.hidden;
      const startup = await until('select[aria-label="登录时启动"]:enabled');
      for (const value of ["window", "tray", "off"]) {
        startup.value = value;
        startup.dispatchEvent(new Event("change", { bubbles: true }));
        await wait(150);
        assert(
          (await desk.prefs()).startup === value && startup.value === value,
          "startup " + value,
        );
      }
      assert(!window.__getLogs, "raw command log exposed");
      const beforeDiagnosis = commands.length;
      clickLabel(".settingsNav button", "关于");
      await wait(60);
      clickLabel(".aboutPanel button", "关于 KeyPulse");
      await until(".aboutDialog[open] .aboutPrivacy");
      for (const [name, phrase] of [
        ["GPL 许可", "GNU GENERAL PUBLIC LICENSE"],
        ["第三方声明", "VIA"],
        ["字体许可", "SIL OPEN FONT LICENSE"],
        ["界面依赖", "react"],
        ["Rust 依赖", "Bill Avery"],
      ]) {
        clickLabel(".aboutDialog nav button", name);
        await wait(35);
        const body = await until(".aboutDialog .noticeBody");
        assert(body.textContent.includes(phrase), "wrong notice " + name);
        const box = document.querySelector(".aboutDialog");
        assert(
          box.scrollWidth <= box.clientWidth &&
            box.scrollHeight <= box.clientHeight + 1,
          "notice overflow " + name,
        );
      }
      await enterText(".noticeSearch input", "tauri");
      await until(".noticeBody mark");
      clickLabel(".noticeSearch button", "下一处");
      await wait(45);
      assert(
        document
          .querySelector(".noticeSearch span")
          .textContent.startsWith("2 /"),
        "search did not advance",
      );
      await enterText(".noticeSearch input", "[.*");
      assert(
        document.querySelector(".noticeSearch span").textContent === "未找到",
        "literal notice search",
      );
      await enterText(".noticeSearch input", "bill avery");
      const hit = await until(".noticeBody mark");
      const clip = hit.parentElement.getBoundingClientRect();
      assert(
        hit.getBoundingClientRect().top >= clip.top &&
          hit.getBoundingClientRect().bottom <= clip.bottom,
        "notice search not visible",
      );
      (await until('.aboutDialog button[aria-label="关闭"]')).click();
      await wait(70);
      assert(
        !document.querySelector(".aboutDialog") &&
          commands.length === beforeDiagnosis,
        "about dialog did not close or touched HID",
      );
      await report("offline privacy and five searchable package notices OK");
      clickLabel(".settingsNav button", "设备与诊断");
      await wait(60);
      const diag = await until('[aria-controls="linkReport"]');
      diag.click();
      const snapshot = await until("#linkReport:not([hidden]) pre");
      assert(
        snapshot.innerText.includes("VIA 请求") &&
          snapshot.innerText.includes("USB  ·  匹配") &&
          snapshot.innerText.includes("最长排队") &&
          !snapshot.innerText.includes("2.4G  ·  匹配") &&
          !snapshot.innerText.includes("via-path:"),
        "diagnostic content",
      );
      diag.click();
      assert(
        commands.length === beforeDiagnosis,
        "diagnostic triggered HID traffic",
      );
      await report("login modes and local diagnostic snapshot OK");
      assert(
        (await until('[data-target="5055"] .identityCrc')).textContent ===
          "CA2D85DC",
        "USB identity",
      );
      (await until(".checkNow:enabled")).click();
      const check = await until(".checkResult");
      assert(
        check.textContent.includes("16 槽 · 64 B") &&
          commands.slice(beforeDiagnosis).join() === "1,17,12,13,8",
        "unexpected link test traffic",
      );
      clickLabel(".linkCheck button", "硬件快捷键");
      await until(".linkCheck dialog[open] section");
      assert(
        document.querySelectorAll(".linkCheck section .row").length === 9,
        "hardware binding count",
      );
      document.querySelector(".linkCheck dialog").close();
      await report(
        "USB identity, five read-only checks and nine hardware actions OK",
      );
      clickLabel(".settingsNav button", "常规");
      await wait(60);
      const select = await until('select[aria-label="关闭窗口时"]:enabled');
      assert(select.value === "ask", "default preference");
      let dialog = await ask();
      dialog.querySelector("input").click();
      await report("close");
      await wait(100);
      assert(dialog.querySelector("input").checked, "duplicate close request");
      dialog.querySelector(".closeHeading button").click();
      dialog = await ask();
      assert(
        !dialog.querySelector("input").checked,
        "cancel retained remember",
      );
      const hideAndRestore = async () => {
        dialog.querySelector('[data-action="tray"]').click();
        await wait(250);
        await report("restore");
        await wait(200);
        assert(!dialog.open, "modal still open");
      };
      await hideAndRestore();
      assert(
        (await desk.prefs()).closeAction === "ask",
        "remembered by accident",
      );
      dialog = await ask();
      dialog.querySelector("input").click();
      await hideAndRestore();
      assert(
        select.value === "tray" && (await desk.prefs()).closeAction === "tray",
        "remember tray",
      );
      await report("close");
      await wait(200);
      await window.__TAURI__.core.invoke("check_instance");
      await report(
        "single instance: silent tray launch, four concurrent reopens, same window OK",
      );
      await report("restore");
      for (const value of ["exit", "ask"]) {
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
        await wait(150);
        assert((await desk.prefs()).closeAction === value, "settings " + value);
      }
      assert((await desk.set("tray", true)).tray, "minimize preference");
      await report(
        "close dialog, cancel, temporary and persistent tray, reset OK",
      );
      const fw = ports.find((x) => x.usagePage === 0xffef);
      await fw.open();
      let got = false;
      fw.addEventListener("inputreport", ({ reportId, data }) => {
        got =
          reportId === 5 &&
          data.byteLength === 63 &&
          data.getUint8(0) === 1 &&
          data.getUint8(1) === 8;
        if (got)
          void report("version CRC " + data.getUint32(7, true).toString(16));
      });
      const data = new Uint8Array(63);
      data[0] = 1;
      data.fill(255, 3, 32);
      await fw.sendReport(5, data);
      for (let i = 0; i < 20 && !got; i++) await wait(100);
      assert(got, "version");
      assert(
        await fw.sendReport(5, new Uint8Array(63)).then(
          () => false,
          () => true,
        ),
        "invalid request accepted",
      );
      await fw.close();
      assert(count === 88, "device did not load");
      const rescan = async (mode) => {
        await report(mode);
        window.dispatchEvent(new Event("kp-retry"));
      };
      const writes = () =>
        commands.filter((c) => [3, 5, 7, 9, 15, 16, 19, 21].includes(c)).length;
      const assertPage = (name) => {
        assert(
          document.querySelector(".studio-shell main h1")?.textContent ===
            name &&
            document.querySelector('aside [aria-current="page"]')
              ?.textContent === name,
          "navigation changed during reconnect: " + name,
        );
      };
      const beforeDisconnect = writes();
      await go("键位映射");
      (await until('.c80-board [data-cap="Caps"]:enabled')).click();
      (await until(".choices button:enabled:not(.on)")).click();
      await until(".review:enabled");
      await rescan("scan-error");
      await until(".c80-status.wait");
      assert(
        document.querySelector(".review:enabled") &&
          document.querySelector(".c80-status").innerText.includes("检测失败"),
        "scan error dropped the active editor",
      );
      await rescan("plug");
      await until(".c80-status:not(.wait)");
      await go("宏管理");
      const text = await until('textarea[aria-label="宏表达式"]');
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      ).set.call(text, "draft42");
      text.dispatchEvent(new Event("input", { bubbles: true }));
      await until(".macroBody .foot .primary:enabled");
      await rescan("unplug");
      await until("footer .draftMark");
      assertPage("宏管理");
      assert(
        !document.querySelector(".macroBody"),
        "offline macro editor still mounted",
      );
      assert(
        (await report("draft-status")) === "true",
        "native exit protection lost",
      );
      Object.defineProperties(document, {
        hasFocus: { configurable: true, value: () => true },
        hidden: { configurable: true, value: false },
      });
      window.dispatchEvent(new Event("blur"));
      bleReply = { slot: 1, battery: 0, crc: "CA2D85DC" };
      window.dispatchEvent(new Event("focus"));
      const bluetooth = await until(".c80-status:not(.wait)");
      assert(bluetooth.innerText.includes("蓝牙 1 · 0%"), "zero battery lost");
      clickLabel("footer.hint button", "设备信息");
      const bleInfo = await until('.settingsGrid[data-category="1"] .bleInfo');
      assert(
        bleInfo.innerText.includes("2026-06-18") &&
          !document.querySelector(".firmwarePanel"),
        "wrong BLE firmware target",
      );
      bleReply = { slot: 2, battery: null, crc: "E0CA87D4" };
      clickLabel(".bleInfo button", "刷新蓝牙");
      await wait(100);
      assert(
        bleInfo.innerText.includes("未匹配") &&
          !bleInfo.innerText.includes("%"),
        "mixed stale or receiver data",
      );
      let finishRead;
      bleReply = new Promise((resolve) => {
        finishRead = resolve;
      });
      clickLabel(".bleInfo button", "刷新蓝牙");
      await until(".bleInfo button:disabled");
      window.dispatchEvent(new Event("blur"));
      bleReply = null;
      window.dispatchEvent(new Event("focus"));
      finishRead({ slot: 1, battery: 89, crc: "CA2D85DC" });
      await wait(140);
      assert(
        !document.querySelector(".bleInfo") &&
          document.querySelector(".c80-status.wait"),
        "stale BLE sample after disconnect",
      );
      window.dispatchEvent(new Event("blur"));
      delete document.hasFocus;
      delete document.hidden;
      await report(
        "Bluetooth: zero, unknown, delayed response and disconnect OK",
      );
      clickLabel(".settingsNav button", "资料与联动");
      await wait(60);
      (await until(".libraryPanel .managePresets")).click();
      (await until(".manageLighting[open] .reviewList button")).click();
      await enterText(".manageLighting .presetEdit[open] input", "离线编辑");
      clickLabel(".manageLighting .presetEdit button", "保存");
      await until(".manageLighting[open]:not(:has(.presetEdit))");
      assert(
        JSON.parse(localStorage.getItem("kp.mine"))[0].name === "离线编辑",
        "offline rename failed",
      );
      (await until(".manageLighting[open] > .row button")).click();
      await until(".libraryPanel:not(:has(.manageLighting))");
      await report("offline preset management without a keyboard OK");
      (await until("[data-library=export]:enabled")).click();
      const field = await until(".libraryDialog[open] input[type=password]");
      await rescan("unplug");
      await wait(650);
      assert(
        field.isConnected && field.closest("dialog").open,
        "empty scan closed settings",
      );
      field.closest("dialog").close();
      await rescan("plug");
      await until(".c80-status:not(.wait)");
      assertPage("设置");
      await until('.settingsGrid[data-category="2"]');
      await go("键位映射");
      (await until("[data-resume=keys]:enabled")).click();
      await until("dialog[open] .reviewList .row");
      document.querySelector("dialog[open]").close();
      const labeled = (selector, label) =>
        [...document.querySelectorAll(selector)].find(
          (b) => b.textContent.trim() === label,
        );
      labeled(".tabs button", "基础键").click();
      await until('.choices button[title*="KC_A "]');
      labeled(".choices button", "A").click();
      await until(".review:disabled");
      assert(
        (await report("draft-status")) === "true",
        "cleared macro with keys",
      );
      await go("宏管理");
      (await until("[data-resume=macro]:enabled")).click();
      assert(
        (await until(".macroBody textarea")).value === "draft42",
        "wrong macro draft",
      );
      labeled(".macroBody .foot button", "还原").click();
      await wait(120);
      assert(
        (await report("draft-status")) === "false",
        "exit still blocked after revert",
      );
      assert(writes() === beforeDisconnect, "reconnect replayed a write");
      assert(
        !JSON.stringify(localStorage).includes("draft42"),
        "macro draft persisted",
      );
      await report(
        "scan error, offline settings, hotplug, two private drafts and zero replay OK",
      );
      dialog = await ask();
      dialog.querySelector(".closeHeading button").click();
      const original = document.querySelector(".macroBody textarea").value;
      labeled(".macroBody button", "开始录制").click();
      await until(".macroBody textarea:disabled");
      const press = (code, type = "keydown") =>
        window.dispatchEvent(
          new KeyboardEvent(type, { code, cancelable: true }),
        );
      press("KeyX", "keyup");
      press("KeyA");
      press("KeyA");
      await until(".macroBody .sequence b");
      dialog = await ask();
      const append = await until("[data-append-recording]:enabled");
      dialog.querySelector(".closeHeading button").click();
      press("KeyB");
      press("KeyB", "keyup");
      append.click();
      await until(".macroBody .foot .primary:enabled");
      assert(
        document.querySelector(".macroBody textarea").value ===
          original + "{KC_A}",
        "interrupted recording captured extra keys or left a key held",
      );
      labeled(".macroBody .foot button", "还原").click();
      await wait(120);
      assert(
        (await report("draft-status")) === "false" &&
          writes() === beforeDisconnect,
        "recording wrote to device or left a draft",
      );
      await report(
        "recording stops on close, balances held keys and ignores subsequent input OK",
      );
      await rescan("receiver-idle");
      await until("footer.hint");
      await wait(650);
      assert(
        document.querySelector("footer.hint")?.innerText.includes("2.4G"),
        "waiting for receiver",
      );
      await report("lock");
      await report("suspend");
      await report("resume");
      await wait(400);
      const idleCommands = commands.length;
      const idleScans = scans;
      press("KeyA");
      window.dispatchEvent(new Event("kp-retry"));
      await wait(2700);
      assert(
        commands.length === idleCommands && scans === idleScans,
        "scan continued during session lock",
      );
      await report("unlock");
      await wait(650);
      assert(
        commands.length === idleCommands + 1 && scans === idleScans + 1,
        "expected one handshake on unlock",
      );
      await go("设置");
      clickLabel(".settingsNav button", "资料与联动");
      await wait(60);
      (await until("[data-library=export]:enabled")).click();
      const password = await until(".libraryDialog[open] input[type=password]");
      password.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, code: "KeyA" }),
      );
      await wait(400);
      assert(scans === idleScans + 1, "password input triggered discovery");
      password.closest("dialog").close();
      window.dispatchEvent(new Event("focus"));
      await wait(600);
      assert(
        scans === idleScans + 2,
        "window focus did not advance receiver scan",
      );
      clickLabel(".settingsNav button", "设备与诊断");
      await wait(60);
      assert(
        (await until('[data-target="5088"] .identityCrc')).textContent ===
          "E0CA87D4" &&
          !document.querySelector('.checkNow, [data-target="5055"]'),
        "idle receiver identity",
      );
      labeled(".settingsGrid button", "重新检测").click();
      await wait(550);
      assert(scans === idleScans + 3, "manual retry missing");
      await report("receiver-awake");
      for (let i = 0; i < 25; i++) press("KeyA");
      await until(".c80-status:not(.wait)");
      assertPage("设置");
      await until('.settingsGrid[data-category="1"]');
      assert(
        document.querySelector(".c80-status").innerText.includes("2.4G"),
        "receiver wake failed",
      );
      const details = document.querySelector(".deviceDetails").textContent;
      assert(
        details.includes("2.4G 接收器 USB 修订号0101") &&
          !details.includes("0108") &&
          details.includes("请切换至 USB 有线"),
        "receiver identified as keyboard",
      );
      assert(scans === idleScans + 4, "burst failed to coalesce");
      (await until(".radioCheck button:enabled")).click();
      assert(
        (await until(".radioCheck output")).textContent.includes(
          "近期收到无线数据",
        ),
        "activity not confirmed",
      );
      await report(
        "receiver-only CRC while idle and on-demand radio activity after wake OK",
      );
      press("KeyB");
      window.dispatchEvent(new Event("focus"));
      await wait(450);
      assert(
        scans === idleScans + 4 && writes() === beforeDisconnect,
        "activity polled a connected receiver or wrote to it",
      );
      await report(
        "receiver lock and suspend overlap, unlock, password exclusion, focus, manual retry, coalesced wake and connected idle OK",
      );
      await go("键位映射");
      await until('.c80-board [data-cap="Caps"]:enabled');
      // Test the inverse route after a real simulated USB -> receiver session change.
      {
        const usb = 0x320f5055,
          radio = 0x320f5088;
        const key = "kp.layouts." + usb + ".11.4.128";
        const snapKey = "studio.backups." + usb;
        const savedUSB = localStorage.getItem(snapKey);
        const recoveryUSB = localStorage.getItem("kp.recovery." + usb);
        const recoveryRadio = "kp.recovery." + radio;
        const layout = Array.from({ length: 4 }, () => Array(128).fill(4));
        layout[0][0] = 5;
        layout[1][0] = 6;
        const profiles = JSON.stringify([
          { name: "跨连接工作区", time: 1234, layout },
        ]);
        localStorage.setItem(key, profiles);
        assert(
          !localStorage.getItem(recoveryRadio),
          "receiver already had recovery",
        );
        (await until(".profileOpen:enabled")).click();
        (await until(".profileDialog[open] .transferOpen:enabled")).click();
        const peerSnapshot = await until(
          '[data-transfer="snapshot"] button:enabled',
        );
        const peerKeys = await until('[data-transfer="layout"] button:enabled');
        assert(
          document.querySelectorAll("[data-transfer]").length === 2 &&
            document
              .querySelector(".transferPicker")
              .innerText.includes("工作配置") &&
            !document
              .querySelector(".transferPicker")
              .innerText.includes("改键前"),
          "automatic or missing manual sources",
        );
        const checkStart = commands.length;
        peerSnapshot.click();
        assert(
          (await until(".transferRoute")).textContent === "USB → 2.4G" &&
            !document.querySelector(".restoreReview input:checked"),
          "wrong receiver route",
        );
        await until('.restoreReview [data-restore="macro:2"]');
        await pickRestore("取消");
        const selectOne = async () => {
          peerKeys.click();
          await until('.restoreReview [data-restore="key:0:0"]');
          assert(
            !document.querySelector(".restoreReview input:checked") &&
              document.querySelectorAll(".restoreLine").length === 2,
            "profile not isolated to keys",
          );
          await choose("key:0:0");
          await pickRestore("核对恢复");
          const dialog = await until(".restoreConfirm[open]");
          assert(
            dialog.innerText.includes("USB → 2.4G") &&
              dialog.innerText.includes("L0 × 1") &&
              !dialog.innerText.includes("L1 ×"),
            "confirmation omitted destination or used unselected layer",
          );
        };
        await selectOne();
        await pickRestore("返回选择");
        await pickRestore("取消");
        assert(
          commands.length === checkStart && writes() === beforeDisconnect,
          "preview or cancellation touched device",
        );
        await selectOne();
        localStorage.setItem(key, "[]");
        await pickRestore("确认恢复");
        await until(
          ".subpage:not(:has(.restoreReview)) .backupActions button:enabled",
        );
        assert(
          document.body.innerText.includes("来源配置已变化") &&
            commands.length === checkStart &&
            !localStorage.getItem(recoveryRadio),
          "stale profile wrote to receiver",
        );
        localStorage.setItem(key, profiles);
        await selectOne();
        onReport = (code) => {
          if (code === 18) {
            onReport = undefined;
            localStorage.setItem(key, "[]");
          }
        };
        await pickRestore("确认恢复");
        await until(
          ".subpage:not(:has(.restoreReview)) .backupActions button:enabled",
        );
        assert(
          !onReport &&
            document.body.innerText.includes("来源配置已变化") &&
            commands.length > checkStart &&
            writes() === beforeDisconnect &&
            !localStorage.getItem(recoveryRadio),
          "source changed during recheck",
        );
        await report("peer source changed during device recheck, no writes OK");
        localStorage.setItem(key, profiles);
        await selectOne();
        const startKey = countOf(5);
        await pickRestore("确认恢复");
        await until(".restoreRecord .outline:enabled");
        const done = JSON.parse(localStorage.getItem(recoveryRadio));
        assert(
          done.stage === "完成" &&
            done.progress.verifiedKeys === 1 &&
            JSON.parse(done.raw).vendorProductId === radio &&
            countOf(5) === startKey + 1 &&
            writes() === beforeDisconnect + 1,
          "receiver did not verify exactly one key",
        );
        assert(
          localStorage.getItem(key) === profiles &&
            localStorage.getItem(snapKey) === savedUSB &&
            localStorage.getItem("kp.recovery." + usb) === recoveryUSB &&
            !localStorage.getItem("studio.backups." + radio),
          "cross-connection data leaked",
        );
        (await until('[data-transfer="layout"] button:enabled')).click();
        await until('.restoreReview [data-restore="key:1:0"]');
        assert(
          document.querySelectorAll(".restoreLine").length === 1 &&
            !document.querySelector('[data-restore="key:0:0"]'),
          "verified key still shown as different",
        );
        await pickRestore("取消");
        await report(
          "USB and radio transfer, empty selection, peer profiles, cancel, stale source, one verified key and isolated recovery OK",
        );
      }
      const changeAt = writes();
      const reconnect = async (name, mode, target) => {
        const old = await until(target);
        await rescan("unplug");
        await until(".c80-status.wait");
        assertPage(name);
        assert(!old.isConnected, "stale controls retained: " + name);
        if (name !== "按键测试") await until("footer.hint");
        await rescan(mode);
        await until(".c80-status:not(.wait)");
        await until(target);
        await until("aside .bottom:enabled");
        assertPage(name);
        assert(
          document
            .querySelector(".c80-status")
            .innerText.includes(mode === "plug" ? "USB" : "2.4G"),
          "incorrect target " + name,
        );
        assert(
          writes() === changeAt,
          "automatic replay after switching " + name,
        );
      };
      await reconnect("配置备份", "plug", ".currentSetup");
      assert(
        !document.querySelector(".restoreReview, .transferPicker"),
        "restore flow crossed devices",
      );
      await go("灯光效果");
      await reconnect("灯光效果", "receiver-awake", ".subpage .lightBoard");
      await go("宏管理");
      await reconnect("宏管理", "plug", ".macroBody");
      await go("按键测试");
      clickLabel(".testBar button", "暂停测试");
      await wait(80);
      await reconnect("按键测试", "receiver-awake", ".testPage");
      assert(
        labeled(".testBar button", "继续测试") &&
          (await report("simulate-rate")) === "false",
        "resumed a paused test",
      );
      await report(
        "navigation retained across USB and radio, settings category, test pause, fresh editors and zero replay OK",
      );
      dialog = await ask();
      // Smoke only succeeds when the actual exit action terminates the process.
      await report("PASS");
      dialog.querySelector('[data-action="exit"]').click();
    } catch (e) {
      await report("FAIL " + String(e) + " " + e.stack);
    }
  });
})();
