import {
  RawKeycodeSequence,
  RawKeycodeSequenceAction as Action,
} from '../utils/macro-api/types';

// One instance per recording. Timing advances only for accepted transitions.
export function createRecording(delays: boolean) {
  const down = new Set<string>();
  let last: number | undefined;
  return (
    key: string | undefined,
    pressed: boolean,
    time: number,
  ): RawKeycodeSequence => {
    if (!key || down.has(key) === pressed) return [];
    if (pressed) down.add(key);
    else down.delete(key);
    const events: RawKeycodeSequence = [];
    if (delays && last !== undefined) {
      let elapsed = Math.round(time - last);
      // Preserve long pauses without generating an invalid five-digit delay.
      // An interval too long to fit even the largest macro bank is rejected
      // by the editor instead of allocating unbounded events.
      if (elapsed > 0 && elapsed <= 9999 * 9362) {
        while (elapsed > 9999) {
          events.push([Action.Delay, 9999]);
          elapsed -= 9999;
        }
      }
      if (elapsed > 0) events.push([Action.Delay, elapsed]);
    }
    last = time;
    events.push([pressed ? Action.Down : Action.Up, key]);
    return events;
  };
}

// Only finish captured events. Never rewrite the user's own macro expression.
export function finishRecording(sequence: RawKeycodeSequence) {
  const held = new Set<string>();
  for (const [action, key] of sequence) {
    if (typeof key !== 'string') continue;
    if (action === Action.Down) held.add(key);
    if (action === Action.Up) held.delete(key);
  }
  const result = sequence.slice();
  for (const key of Array.from(held).reverse()) result.push([Action.Up, key]);
  return result;
}
