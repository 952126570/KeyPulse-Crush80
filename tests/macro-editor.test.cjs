const test = require("node:test");
const assert = require("node:assert/strict");
const {
  compileMacro,
  planMacros,
  macroSteps,
  editStep,
} = require("../via-app/src/device/macro-plan.ts");
const { createRecording } = require("../via-app/src/device/recording.ts");
const {
  getBasicKeyDict,
} = require("../via-app/src/utils/key-to-byte/dictionary-store.ts");
const {
  getMacroAPI,
  getMacroValidator,
} = require("../via-app/src/utils/macro-api/index.ts");
const {
  sequenceToExpression,
  rawSequenceToOptimizedSequence,
} = require("../via-app/src/utils/macro-api/macro-api.common.ts");
const keys = getBasicKeyDict(11),
  codec = getMacroAPI(11, undefined, {});
const compile = (text) => compileMacro(text, keys, true);
const show = (sequence) =>
  sequenceToExpression(rawSequenceToOptimizedSequence(sequence));
test("macro planning validates every action without silently dropping a token", () => {
  for (const text of [
    "{+KC_A,KC_B}",
    "{-KC_A,KC_B}",
    "{KC_A,}",
    "{KC_A,,KC_B}",
    "{,}",
    "{+}",
    "{}",
    "{1 2}",
    "{KC_ A}",
    "{KC_NO}",
    "{KC_TRNS}",
    "{KC_LSPO}",
    "{RGB_TOG}",
    "{_QK_LAYER_MOD_MASK}",
    "{constructor}",
    "{++KC_A}",
    "{+KC_A}{+KC_A}{-KC_A}",
    "{-KC_B}",
    "{+KC_LCTL}",
    "{+KC_A}{KC_A}{-KC_A}",
    "{KC_A,KC_A}",
    "{KC_CLR,KC_CLEAR}",
    "{KC_A",
    "{{KC_A}}",
    "{10000}",
    "中文",
    "\n",
    "\x00",
  ])
    assert.throws(() => compile(text), Error, text);
  assert.throws(() => compile("abc{KC_A}{+KC_B,KC_C}"), /第 3 步/);
  assert.throws(() => compileMacro("{100}", keys, false), /不支持延时/);
  assert.deepEqual(compile(""), []);
  assert.deepEqual(compile("{kc_lctl, KC_C}{100}{+KC_A}{0}{-kc_a}"), [
    [2, "KC_LCTL"],
    [2, "KC_C"],
    [3, "KC_C"],
    [3, "KC_LCTL"],
    [4, 100],
    [2, "KC_A"],
    [4, 0],
    [3, "KC_A"],
  ]);
});
test("macro text and escaped braces keep exact spans, including a trailing backslash before a key", () => {
  const source = "C:\\temp\\{name}{KC_A}end}";
  const steps = macroSteps(source);
  assert.deepEqual(
    steps.map((step) => step.raw),
    ["C:\\temp\\{name}", "{KC_A}", "end}"],
  );
  assert.equal(steps.map((s) => s.raw).join(""), source);
  assert.deepEqual(compile(source), [
    [5, "C:\\temp{name}"],
    [1, "KC_A"],
    [5, "end}"],
  ]);
  assert.equal(show(compile(source)), source);
  assert.equal(
    show([
      [5, "abc\\"],
      [1, "KC_A"],
    ]),
    "abc{KC_BSLS}{KC_A}",
  );
  assert.throws(
    () => editStep(macroSteps("abc\\"), -1, "insert", "{KC_A}"),
    /转义/,
  );
  assert.throws(() => editStep(macroSteps("{KC_A}abc\\"), 0, "right"), /转义/);
});
test("consecutive backslashes cannot turn a following action into literal text", () => {
  const original = [92, 92, 1, 1, 4, 0, 0];
  const ast = codec.decode(original, 2);
  const previous = ast.map(show);
  assert.equal(previous[0], "{KC_BSLS}{KC_BSLS}{KC_A}");
  assert.deepEqual(compile(previous[0]), [
    [1, "KC_BSLS"],
    [1, "KC_BSLS"],
    [1, "KC_A"],
  ]);
  assert.deepEqual(
    planMacros(previous, previous, ast, 8, keys, true, codec).bytes,
    original,
  );
  assert.equal(
    show([
      [5, "\\"],
      [5, "\\"],
      [4, 10],
    ]),
    "{KC_BSLS}{KC_BSLS}{10}",
  );
  assert.equal(
    show([
      [5, "\\"],
      [5, "\\"],
    ]),
    "\\\\",
  );
  assert.deepEqual(
    compile(
      show([
        [5, "\\"],
        [5, "{a}"],
      ]),
    ),
    [[5, "\\{a}"]],
  );
});
test("step operations keep selection, preserve untouched source and merge neighboring text safely", () => {
  const steps = macroSteps("A{50}B{KC_LCTL, KC_C}");
  assert.deepEqual(editStep(steps, 1, "left"), {
    text: "{50}AB{KC_LCTL, KC_C}",
    index: 0,
  });
  assert.deepEqual(editStep(steps, 1, "right"), {
    text: "AB{50}{KC_LCTL, KC_C}",
    index: 1,
  });
  assert.deepEqual(editStep(steps, 1, "copy"), {
    text: "A{50}{50}B{KC_LCTL, KC_C}",
    index: 2,
  });
  assert.deepEqual(editStep(steps, 1, "remove"), {
    text: "AB{KC_LCTL, KC_C}",
    index: 0,
  });
  assert.deepEqual(editStep(steps, 1, "replace", "{120}"), {
    text: "A{120}B{KC_LCTL, KC_C}",
    index: 1,
  });
  assert.deepEqual(editStep([], -1, "insert", "{KC_A}"), {
    text: "{KC_A}",
    index: 0,
  });
  assert.deepEqual(editStep(macroSteps("aa"), 0, "remove"), {
    text: "",
    index: -1,
  });
  assert.throws(() => editStep(steps, 0, "left"));
  assert.throws(() => editStep(steps, -1, "copy"));
});
test("an unchanged macro retains the original down and up packets and exact capacity cost", () => {
  const original = [1, 2, 5, 1, 3, 5, 0, 0];
  const ast = codec.decode(original, 2),
    previous = ast.map(show);
  assert.deepEqual(previous, ["{KC_B}", ""]);
  const plan = (text, size) =>
    planMacros([previous[0], text], previous, ast, size, keys, true, codec);
  assert.deepEqual(plan("", 8).bytes, original);
  assert.deepEqual(plan("{KC_A}", 11).bytes, [1, 2, 5, 1, 3, 5, 0, 1, 1, 4, 0]);
  assert.throws(() => plan("{KC_A}", 10), /超出 1 字节/);
  assert.throws(() => plan("{-KC_A}", 32), /M1 · 第 1 步/);
  assert.throws(
    () => planMacros(["A"], previous, ast, 32, keys, true, codec),
    /数量/,
  );
  assert.throws(
    () => planMacros([null, ""], previous, ast, 32, keys, true, codec),
    /M0/,
  );
  assert.throws(
    () =>
      planMacros(
        ["x", ""],
        ["x", ""],
        [[[1, "UNKNOWN"]], []],
        32,
        keys,
        true,
        codec,
      ),
    /无法编码/,
  );
});
test("VIA 11 rejects truncated or invalid key events and malformed delays", () => {
  for (const bytes of [
    [1, 1],
    [1, 1, 0, 0],
    [1, 2, 2, 0],
    [1, 4, 124, 0],
    [1, 4, 49, 65, 124, 0],
    [1, 4, 49, 0],
    [1, 4, 49, 48, 48, 48, 48, 124, 0],
  ])
    assert.throws(
      () => codec.decode(bytes, 1),
      undefined,
      JSON.stringify(bytes),
    );
  const bytes = [1, 2, 4, 1, 4, 49, 50, 48, 124, 1, 3, 4, 0];
  assert.deepEqual(
    codec.rawKeycodeSequencesToMacroBytes(codec.decode(bytes, 1)),
    bytes,
  );
});
test("recording splits long gaps into valid waits without discarding time", () => {
  const record = createRecording(true);
  const events = [...record("KC_A", true, 0), ...record("KC_A", false, 20012)];
  assert.deepEqual(events.slice(1, -1), [
    [4, 9999],
    [4, 9999],
    [4, 14],
  ]);
  assert.deepEqual(compile(show(events)), events);
});
test("all selectable VIA 11 keys survive a macro byte round trip", () => {
  const { macroKey } = require("../via-app/src/device/macro-plan.ts");
  for (const name of Object.keys(keys).filter((name) => macroKey(name, keys))) {
    const bytes = codec.rawKeycodeSequencesToMacroBytes([compile(`{${name}}`)]);
    const rendered = show(codec.decode(bytes, 1)[0]);
    assert.deepEqual(
      codec.rawKeycodeSequencesToMacroBytes([compile(rendered)]),
      bytes,
      name,
    );
  }
});

test("legacy validation and desktop writes agree on malformed input and protocol delays", () => {
  for (const sample of [
    "{+KC_A,KC_B}",
    "{KC_A,}",
    "{+KC_LCTL}",
    "{KC_NO}",
    "{1 2}",
    "{+}",
    "{,}",
    "{KC_A,,KC_B}",
    "{KC_A}{-KC_B}",
  ])
    assert.equal(getMacroValidator(11)(sample).isValid, false, sample);
  assert.equal(getMacroValidator(10)("{100}").isValid, false);
  assert.equal(getMacroValidator(11)("{100}").isValid, true);
});
test("zero-padded delays keep their original bytes when editing a different slot", () => {
  const bytes = [1, 4, 48, 48, 49, 50, 124, 0, 0];
  const ast = codec.decode(bytes, 2),
    previous = ast.map(show);
  assert.equal(previous[0], "{0012}");
  const plan = planMacros(
    [previous[0], "a"],
    previous,
    ast,
    32,
    keys,
    true,
    codec,
  );
  assert.deepEqual(plan.bytes, [...bytes.slice(0, -1), 97, 0]);
});
