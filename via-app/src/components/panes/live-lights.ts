type LightIO = {
  active: () => boolean;
  send: (group: number, values: number[]) => Promise<void>;
  save: () => Promise<void>;
  read: (single?: number) => Promise<number[]>;
  pacing?: () => number;
  finish: (ok: boolean) => void;
};
// Only one HID operation may be outstanding. New input replaces unsent values.
export function liveLights(initial: number[], io: LightIO) {
  let target = initial.slice(),
    sent = initial.slice(),
    lastInput = 0,
    nextSend = 0;
  let running = false,
    stopped = false,
    changed = false,
    flush = false;
  const groups = new Set<number>();
  let timer: ReturnType<typeof setTimeout>;
  const check = () => {
    if (stopped || !io.active()) throw Error('设备已切换');
  };
  function schedule(ms: number) {
    clearTimeout(timer);
    timer = setTimeout(pump, ms);
  }
  async function pump() {
    if (stopped || running) return;
    running = true;
    try {
      check();
      const idx = [1, 0, 2, 3, 4].find((i) => target[i] !== sent[i]);
      if (idx !== undefined) {
        const wait = nextSend - performance.now();
        if (wait > 0 && !flush) {
          schedule(wait);
          return;
        }
        const group = Math.min(idx, 3),
          v = target.slice(group, group === 3 ? 5 : group + 1);
        nextSend = performance.now() + 45 + (io.pacing?.() ?? 0);
        await io.send(group, v);
        check();
        groups.add(group);
        changed = true;
        sent.splice(group, v.length, ...v);
        schedule(0);
        return;
      }
      const idle = lastInput + 500 - performance.now();
      if (idle > 0 && !flush) {
        schedule(idle);
        return;
      }
      if (changed) {
        await io.save();
        check();
        changed = false;
      }
      if (target.some((v, i) => v !== sent[i])) {
        schedule(0);
        return;
      }
      // Effect changes may reset other controls. Recheck the whole scene then.
      const [one] = groups;
      const actual = await io.read(
        groups.size === 1 && one !== 1 ? one : undefined,
      );
      check();
      if (target.some((v, i) => v !== sent[i])) {
        schedule(0);
        return;
      }
      stopped = true;
      io.finish(actual.length === 5 && sent.every((v, i) => v === actual[i]));
    } catch {
      if (!stopped) {
        stopped = true;
        io.finish(false);
      }
    } finally {
      running = false;
    }
  }
  return {
    replace(values: number[]) {
      if (stopped || target.every((x, i) => x === values[i])) return;
      target = values.slice();
      lastInput = performance.now();
      clearTimeout(timer);
      void pump();
    },
    change(i: number, n: number) {
      if (stopped || target[i] === n) return;
      target[i] = n;
      lastInput = performance.now();
      clearTimeout(timer);
      void pump();
    },
    flush() {
      flush = true;
      clearTimeout(timer);
      void pump();
    },
    cancel() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
