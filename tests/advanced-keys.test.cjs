const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseKeycode,
  parseSnapshotKey,
  advancedStringToKeycode,
  anyKeycodeToString,
} = require("../via-app/src/utils/advanced-keys.ts");
const {
  getByteForCode,
  getCodeForByte,
  getByteToKey,
  keycodeInMaster,
} = require("../via-app/src/utils/key.ts");
const {
  getBasicKeyDict,
} = require("../via-app/src/utils/key-to-byte/dictionary-store.ts");
const {
  bindingError,
  systemKeyWarning,
  keyRisks,
} = require("../via-app/src/device/key-safety.ts");
const keys = getBasicKeyDict(11);
test("unrecognized text, overflow and partial expressions never turn into valid bindings", () => {
  for (const code of [
    "",
    "_QK_MODS",
    "__proto__",
    "constructor",
    "MO(no)",
    "MO(256)",
    "MO(32)",
    "MO(-1)",
    "MO(1abc)",
    "MO(1)extra",
    "MO(1,2)",
    "LCTL(BAD)",
    "LCTL(KC_A",
    "LCTL(KC_A))",
    "LCTL((KC_A))",
    "LCTL(KC_A)S(KC_B)",
    "LCTL(RGB_TOG)",
    "LT(16,KC_A)",
    "LT(2,KC_A,KC_B)",
    "LM(16,MOD_LCTL)",
    "LM(1,)",
    "MACRO(2a)",
    "MACRO(16)",
    "CUSTOM(256)",
    "MT(MOD_RCTL,RGB_TOG)",
    "C(RALT(KC_B))",
    "OSM(MOD_LCTL | MOD_RALT)",
    "OSM(MOD_LCTL|)",
    "0x10000",
    "0x",
    "0x-3",
    "0xzz",
    "0x00000",
    "BOGUS(2)",
    "KC_A".repeat(100),
  ]) {
    assert.ok(parseKeycode(code, keys).error, code);
    assert.equal(advancedStringToKeycode(code, keys), 0, code);
    assert.equal(keycodeInMaster(code, keys), false, code);
    assert.throws(() => getByteForCode(code, keys), Error, code);
  }
});
test("same parser supports aliases, disabled keys and each protocol family", () => {
  for (const [code, value] of Object.entries({
    KC_NO: 0,
    "0x0000": 0,
    "0xFFFF": 65535,
    " kc_a ": 4,
    "c( s( kc_a ) )": 0x304,
    "ALGR(KC_B)": 0x1405,
    "MEH(KC_A)": 0x704,
    "MT(MOD_RCTL | MOD_RSFT,KC_A)": 0x3304,
    "LM(15,MOD_RALT)": 0x51f4,
    "LT(15,KC_A)": 0x4f04,
    "OSM(MOD_HYPR)": 0x52af,
    "MACRO(15)": 0x7711,
    "CUSTOM(0)": 0x7f00,
    "TO(31)": 0x521f,
    "MO(1)": 0x5221,
    "DF(0)": 0x5240,
    "TG(3)": 0x5263,
    "OSL(1)": 0x5281,
    "TT(1)": 0x52c1,
  })) {
    assert.equal(getByteForCode(code, keys), value, code);
    assert.ok(keycodeInMaster(code, keys), code);
  }
  const legacy = getBasicKeyDict(9);
  assert.equal(getByteForCode("TO(15)", legacy), 0x501f);
  assert.throws(() => getByteForCode("TO(16)", legacy));
  assert.throws(() => getByteForCode("LM(1,MOD_RCTL)", legacy));
  assert.equal(getByteForCode("LM(1,MOD_LCTL)", legacy), 0x5911);
  assert.equal(getByteForCode("MACRO(127)", getBasicKeyDict(12)), 0x777f);
});
test("right modifiers stay right and only old snapshots accept the duplicated serializer format", () => {
  const reverse = getByteToKey(keys);
  for (const [old, canonical] of [
    ["MT(MOD_LCTL | MOD_RCTL,KC_A)", "MT(MOD_RCTL,KC_A)"],
    ["LM(1,MOD_LALT | MOD_RALT)", "LM(1,MOD_RALT)"],
    [
      "OSM(MOD_LCTL | MOD_LGUI | MOD_RCTL | MOD_RGUI)",
      "OSM(MOD_RCTL | MOD_RGUI)",
    ],
  ]) {
    assert.ok(parseKeycode(old, keys).error);
    const value = parseSnapshotKey(old, keys).value;
    assert.equal(value, getByteForCode(canonical, keys));
    assert.equal(anyKeycodeToString(value, keys, reverse), canonical);
  }
  assert.ok(parseSnapshotKey("MT(MOD_LCTL | MOD_RALT,KC_A)", keys).error);
});
test("device limits apply equally to expressions and raw hex, including unread macro slots", () => {
  const limits = { layers: 4, custom: 16, macros: 8 };
  for (const code of [
    "MO(4)",
    "0x5224",
    "0x4404",
    "LT(4,KC_A)",
    "LM(4,MOD_LCTL)",
    "CUSTOM(16)",
    "0x7F10",
    "MACRO(8)",
    "0x770a",
  ])
    assert.ok(bindingError(getByteForCode(code, keys), keys, limits), code);
  for (const code of ["MO(3)", "CUSTOM(15)", "0x7709", "KC_NO", "0xFFFF"])
    assert.equal(
      bindingError(getByteForCode(code, keys), keys, limits),
      undefined,
      code,
    );
  assert.match(
    bindingError(0x7702, keys, { ...limits, macros: undefined }),
    /读取/,
  );
  assert.match(systemKeyWarning(0x7c03, keys), /清空/);
  assert.match(
    keyRisks(
      [[4]],
      [{ row: 0, col: 0, layer: 0, name: "A", from: 4, to: keys.RESET }],
      [{ row: 0, col: 0 }],
      1,
      keys,
    )[0],
    /引导/,
  );
});
for (const version of [9, 10, 11, 12, 13])
  test(`protocol ${version} preserves all 65536 possible values through export and import`, () => {
    const table = getBasicKeyDict(version, 0),
      reverse = getByteToKey(table);
    for (let n = 0; n <= 65535; n++) {
      const code = getCodeForByte(n, table, reverse);
      assert.doesNotMatch(code, /undefined/);
      assert.equal(parseSnapshotKey(code, table).value, n, code);
    }
  });
