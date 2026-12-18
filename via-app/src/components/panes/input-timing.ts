// The renderer already knows the physical code. Ask for that one timestamp
// only. No native stream of key identities crosses the bridge.
export interface TimingChannel {
  clock(): Promise<number | {native: number; at: number} | null>;
  take(scan: number): Promise<number | null>;
}
const scans = new Map<string, number>();
function row(start: number, names: string) {
  names.split(' ').forEach((code, i) => scans.set(code, start + i));
}
row(
  0x01,
  'Escape Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal Backspace Tab KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight Enter ControlLeft KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote Backquote ShiftLeft Backslash KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash ShiftRight',
);
row(
  0x38,
  'AltLeft Space CapsLock F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 NumLock ScrollLock',
);
row(0x57, 'F11 F12');
row(0x64, 'F13');
row(0x11d, 'ControlRight');
row(0x120, 'AudioVolumeMute');
row(0x137, 'PrintScreen AltRight');
row(0x147, 'Home ArrowUp PageUp');
row(0x14b, 'ArrowLeft');
row(0x14d, 'ArrowRight');
row(0x14f, 'End ArrowDown PageDown Insert Delete');
row(0x15b, 'MetaLeft MetaRight ContextMenu');

export type Sync = {offset: number; radius: number; at: number};
export type Reading = {ms: number; radius: number};
// Bound a stalled bridge call. A late reply cannot revive a failed round.
async function bounded<T>(request: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export async function calibrate(
  channel: TimingChannel,
  now = () => performance.now(),
  alive = () => true,
): Promise<Sync | undefined> {
  let low = -Infinity,
    high = Infinity,
    count = 0;
  for (let i = 0; i < 9 && alive(); i++) {
    const start = now();
    const sample = await bounded(channel.clock(), 100);
    if (sample === undefined) return;
    const reply = now();
    const native = typeof sample === 'number' ? sample : sample?.native;
    const end =
      sample && typeof sample === 'object' ? Math.min(reply, sample.at) : reply;
    if (
      native == null ||
      !Number.isFinite(native) ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      end < start ||
      end - start > 4
    )
      continue;
    // Native observation lies between send and receive. Intersect bounds
    // rather than assuming symmetric IPC. Allow for clock quantization.
    low = Math.max(low, start - native - 0.01);
    high = Math.min(high, end - native + 0.01);
    count++;
  }
  if (!alive() || count < 4 || low > high || high - low > 1.5) return;
  return {offset: (low + high) / 2, radius: (high - low) / 2, at: now()};
}
export type ClockStatus = {
  phase: 'calibrating' | 'ready' | 'retrying' | 'drift' | 'unavailable';
  retries: number;
  drifts: number;
};

// The two clock domains are monotonic but their offset is unknown.
// Compare bounds, not just centers. Never average across a clock jump.
export function compatible(a: Sync, b: Sync) {
  return b.at >= a.at && Math.abs(a.offset - b.offset) <= a.radius + b.radius;
}
export function startTiming(
  channel: TimingChannel,
  notify: (s: Sync | undefined, status: ClockStatus) => void,
  now = () => performance.now(),
) {
  let active = true,
    syncing = false,
    retries = 0,
    drifts = 0,
    epoch = 0;
  let sync: Sync | undefined, anchor: Sync | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const announce = (phase: ClockStatus['phase']) =>
    notify(sync, {phase, retries, drifts});
  function invalidate() {
    epoch++;
    sync = anchor = undefined;
  }
  async function refresh(retry = false, reference?: Sync) {
    if (!active || syncing) return;
    clearTimeout(timer);
    syncing = true;
    if (retry) retries++;
    const next = await calibrate(channel, now, () => active).catch(
      () => undefined,
    );
    syncing = false;
    if (!active) return;
    const previous = sync;
    // A failed refresh must not silently extend the old clock's lifetime.
    const jump =
      !!next &&
      [previous, anchor, reference].some((s) => s && !compatible(s, next));
    if (jump) drifts++;
    if (!next || jump) invalidate();
    else {
      // After a wide initial result keep the narrower compatible reading.
      sync =
        retry && previous && previous.radius < next.radius ? previous : next;
      anchor ??= sync;
    }
    const again = !retry && (!next || jump || next.radius > 0.45);
    announce(
      jump ? 'drift' : again ? 'retrying' : sync ? 'ready' : 'unavailable',
    );
    if (!active) return;
    timer = setTimeout(
      () => void refresh(again, jump && again ? next : undefined),
      again ? 150 : 15000,
    );
  }
  const startedAt = now();
  const initial = refresh();
  return {
    stop() {
      active = false;
      invalidate();
      clearTimeout(timer);
    },
    async read(code: string, handledAt: number): Promise<Reading | undefined> {
      let current = sync;
      const scan = scans.get(code),
        generation = epoch;
      if (!active || scan == null || !Number.isFinite(handledAt)) return;
      // Consume the first press immediately even while the initial clock
      // handshake is in flight. Never backfill across a retry or drift.
      if (!current && (generation !== 0 || !syncing || handledAt < startedAt))
        return;
      if (
        current &&
        (handledAt < current.at || handledAt - current.at > 30000)
      ) {
        invalidate();
        announce('calibrating');
        void refresh();
        return;
      }
      const native = await bounded(channel.take(scan), 250).catch(() => null);
      if (!current) {
        await initial;
        current = sync;
        if (!current || current.at - handledAt > 250) return;
      }
      if (
        !active ||
        generation !== epoch ||
        native == null ||
        !Number.isFinite(native)
      )
        return;
      const ms = handledAt - (native + current.offset);
      // Keep matches whose feasible interval overlaps zero. Do not turn
      // impossible ordering or missing events into zero-delay samples.
      if (ms + current.radius <= 0 || ms > 250) return;
      return {ms, radius: current.radius};
    },
  };
}
