const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const {
  shareRules,
  desktopValidators,
} = require("../scripts/desktop-validators.ts");
const via = createRequire(path.resolve("via-app/package.json"));
const dir = path.join(
  path.dirname(via.resolve("@the-via/reader")),
  "validated-types",
);
const warn = console.warn;
let reader;
try {
  console.warn = (...args) => {
    if (!/^(strict mode:|DEPRECATED: option unicode)/.test(String(args[0])))
      warn(...args);
  };
  reader = via("@the-via/reader");
} finally {
  console.warn = warn;
}
const sources = require("../definitions/devices.json").map((p) =>
  require("../definitions/crush80.cjs").definition(p.connection),
);
function expand(schema) {
  const original = structuredClone(schema);
  for (const name of Object.keys(original.definitions))
    if (name.startsWith("kpShared")) delete original.definitions[name];
  function walk(obj) {
    if (!obj || typeof obj !== "object") return obj;
    if (Array.isArray(obj)) return obj.map(walk);
    if (obj.$ref?.startsWith("#/definitions/kpShared"))
      return walk(schema.definitions[obj.$ref.split("/").at(-1)]);
    return Object.fromEntries(
      Object.entries(obj).map(([k, v]) => [k, walk(v)]),
    );
  }
  return walk(original);
}
for (const kind of ["keyboard", "via"])
  for (const version of [2, 3]) {
    const name = `is${kind === "via" ? "VIA" : "Keyboard"}DefinitionV${version}`;
    test(`${name} shares rules losslessly and matches upstream validation in a CSP-restricted context`, () => {
      const original = reader[name];
      const before = structuredClone(original.schema);
      const shared = shareRules(original.schema);
      assert.deepEqual(original.schema, before);
      assert.deepEqual(expand(shared), before);
      assert(JSON.stringify(shared).length < JSON.stringify(before).length);
      const id = path
        .join(dir, `${kind}-definition-v${version}.validator.js`)
        .replaceAll("\\", "/");
      const src = desktopValidators().load(id);
      const module = { exports: {} };
      vm.runInNewContext(
        src,
        { module, require: createRequire(id) },
        { contextCodeGeneration: { strings: false, wasm: false } },
      );
      const validate = module.exports[name];
      for (const input of sources) {
        const data =
          kind === "via"
            ? reader.keyboardDefinitionV3ToVIADefinitionV3(
                structuredClone(input),
              )
            : structuredClone(input);
        if (version === 2) {
          data.lighting = "none";
          for (const key of Object.keys(data))
            if (!Object.hasOwn(before.properties, key)) delete data[key];
        }
        assert(original(data));
        assert(validate(data));
        const cases = [
          null,
          [],
          {},
          { ...data, unexpected: true },
          { ...data, matrix: { rows: "x", cols: 16 } },
          { ...data, customKeycodes: [false] },
          { ...data, layouts: {} },
        ];
        for (const key of Object.keys(data)) {
          const copy = { ...data };
          delete copy[key];
          cases.push(copy, { ...data, [key]: null });
        }
        const field = version === 2 ? "customMenus" : "menus";
        for (const value of [
          false,
          {},
          [],
          null,
          "unknown",
          {
            label: "Lighting",
            content: [
              {
                label: "Item",
                content: [{ type: "range", content: [2], options: ["bad"] }],
              },
            ],
          },
        ])
          cases.push({ ...data, [field]: [value] });
        for (const entry of cases) {
          assert.equal(validate(entry), original(entry));
          if (!original(entry)) assert(validate.errors?.length);
        }
      }
    });
  }
test("schema sharing leaves scoped references and literal constants alone", () => {
  const literal = {
    properties: { example: { description: "ABC".repeat(100) } },
  };
  for (const extra of [
    { $id: "https://example.invalid/schema" },
    { $ref: "#/properties/name" },
    { definitions: { kpShared0: {} } },
  ]) {
    const scoped = { ...extra, ...literal };
    assert.equal(shareRules(scoped), scoped);
  }
  const base = {
    anyOf: [{ const: literal }, { const: literal }],
    enum: [literal, literal],
    default: literal,
  };
  const shared = shareRules(base);
  assert.deepEqual(shared.enum, base.enum);
  assert.deepEqual(shared.default, literal);
  assert.deepEqual(expand(shared), { ...base, definitions: {} });
});
