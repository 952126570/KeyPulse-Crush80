const ts = require("typescript");
const assert = require("node:assert/strict");
const src = require("fs").readFileSync("via-app/src/shims/node-hid.ts", "utf8");
const mod = {};
let listener;
let opens = 0;
const device = {
  vendorId: 0x320f,
  productId: 0x5088,
  collections: [{ usage: 97, usagePage: 0xff60 }],
  async open() {
    if (++opens === 1) throw Error("busy");
    this.opened = true;
  },
  addEventListener(k, f) {
    listener = f;
  },
  async sendReport() {},
};
const navigator = {
  hid: {
    getDevices: async () => [device, { collections: [] }],
    requestDevice() {
      throw Error("Unexpected picker");
    },
  },
};
new Function(
  "exports",
  "navigator",
  "self",
  "require",
  ts.transpile(src, {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  }),
)(mod, navigator, {}, () => ({ hidPort: () => navigator.hid }));
(async () => {
  const list = await mod.HID.devices();
  assert.equal(list.length, 1);
  const h = new mod.HID.HID(list[0].path);
  await assert.rejects(h.write([0, 1]), /busy/);
  await h.write([0, 1]);
  await assert.rejects(h.readP(), /超时/);
  const next = h.readP();
  listener({ data: new DataView(Uint8Array.from([1, 0, 12]).buffer) });
  assert.deepEqual([...(await next)], [1, 0, 12]);
  console.log("PASS: device filter, open retry, timeout and next reply");
})();
