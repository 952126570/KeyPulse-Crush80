// One serial loop for initial discovery, hotplug, recovery and resume. Timers
// start after a scan completes, so a slow receiver cannot build a backlog.
export type Connection = 'connected' | 'receiver' | 'absent';
type Scan = (initialize: boolean) => Promise<Connection>;
type Schedule = (callback: () => void, delay: number) => () => void;
const schedule: Schedule = (callback, delay) => {
  const timer = setTimeout(callback, delay);
  return () => clearTimeout(timer);
};
const waits = {
  absent: [2500, 5000, 10000, 20000],
  receiver: [2500, 2500, 5000, 10000, 20000],
};
export function discover(
  scan: Scan,
  onError: (error: unknown) => void,
  later = schedule,
  now = () => performance.now(),
) {
  let initialized = false,
    disposed = false,
    paused = false,
    running = false,
    changed = false;
  let last: Connection | undefined,
    step = 0;
  let cancel: (() => void) | undefined;
  let due = Infinity,
    nextHint = 0;
  function clear() {
    cancel?.();
    cancel = undefined;
    due = Infinity;
  }
  function scheduleScan(delay: number) {
    clear();
    due = now() + delay;
    cancel = later(poll, delay);
  }
  async function poll() {
    if (running || disposed || paused) return;
    clear();
    running = true;
    changed = false;
    let result: Connection = 'absent';
    try {
      result = await scan(!initialized);
      initialized = true;
    } catch (error) {
      if (!disposed && !paused) onError(error);
    } finally {
      running = false;
    }
    if (disposed || paused) return;
    if (changed) return scheduleScan(250);
    if (result !== last) step = 0;
    last = result;
    if (result === 'connected') return;
    const delays = waits[result];
    scheduleScan(delays[step]);
    step = Math.min(step + 1, delays.length - 1);
  }
  function refresh() {
    if (disposed || paused) return;
    changed = true;
    step = 0;
    nextHint = 0;
    if (!running) scheduleScan(250);
  }
  void poll();
  return {
    refresh,
    // Only a local activity signal. It carries no keys, cannot delay an
    // imminent poll, and cannot queue more work behind a scan in progress.
    hint() {
      if (disposed || paused || running || changed || last !== 'receiver')
        return;
      const time = now();
      if (time < nextHint || due <= time + 250) return;
      nextHint = time + 2500;
      scheduleScan(250);
    },
    pause() {
      paused = true;
      clear();
    },
    resume() {
      paused = false;
      refresh();
    },
    dispose() {
      disposed = true;
      clear();
    },
  };
}
