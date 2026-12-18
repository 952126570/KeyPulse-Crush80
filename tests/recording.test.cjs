const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createRecording,
  finishRecording,
} = require("../via-app/src/device/recording.ts");
const {
  RawKeycodeSequenceAction: A,
} = require("../via-app/src/utils/macro-api/types.ts");
const {
  rawSequenceToOptimizedSequence,
  sequenceToExpression,
} = require("../via-app/src/utils/macro-api/macro-api.common.ts");

test("only accepted transitions advance recording time, including a start at time zero", () => {
  const accept = createRecording(true);
  assert.deepEqual(accept("KC_A", false, 0), []);
  assert.deepEqual(accept("KC_A", true, 0), [[A.Down, "KC_A"]]);
  assert.deepEqual(accept(undefined, true, 4), []);
  assert.deepEqual(accept("KC_A", true, 10), []);
  assert.deepEqual(accept("KC_B", false, 14), []);
  assert.deepEqual(accept("KC_A", false, 21.7), [
    [A.Delay, 22],
    [A.Up, "KC_A"],
  ]);
  assert.deepEqual(accept("KC_C", true, 21.8), [[A.Down, "KC_C"]]);
});
test("interrupted chords release in reverse order, only once, without changing the draft", () => {
  const first = createRecording(false);
  const events = Object.freeze([
    ...first("KC_LCTL", true, 1),
    ...first("KC_C", true, 20),
  ]);
  const closed = finishRecording(events);
  assert.equal(events.length, 2);
  assert.deepEqual(closed.slice(2), [
    [A.Up, "KC_C"],
    [A.Up, "KC_LCTL"],
  ]);
  assert.deepEqual(finishRecording(closed), closed);
  assert.equal(
    sequenceToExpression(rawSequenceToOptimizedSequence(closed)),
    "{KC_LCTL,KC_C}",
  );
  assert.deepEqual(
    finishRecording([...events, ...first("KC_LCTL", false, 30)]).slice(2),
    [
      [A.Up, "KC_LCTL"],
      [A.Up, "KC_C"],
    ],
  );
});
test("a new recording never inherits a held key or a delay from another session", () => {
  const a = createRecording(true),
    b = createRecording(true);
  a("KC_A", true, 1);
  assert.deepEqual(b("KC_A", false, 500), []);
  assert.deepEqual(b("KC_A", true, 501), [[A.Down, "KC_A"]]);
  assert.deepEqual(a("KC_A", false, 510), [
    [A.Delay, 509],
    [A.Up, "KC_A"],
  ]);
});
