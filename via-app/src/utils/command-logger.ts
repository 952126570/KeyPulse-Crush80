// Only counters and durations. Never accept paths, keystrokes or HID payloads.
const empty = () => ({
  attempts: 0,
  matched: 0,
  timeout: 0,
  failed: 0,
  mismatch: 0,
  cancelled: 0,
});
const counters = empty();
const capacity = 128;
const channel = () => ({
  counts: empty(),
  waits: new Float64Array(capacity),
  transfers: new Float64Array(capacity),
});
const links = {USB: channel(), '2.4G': channel()};
export type Link = keyof typeof links;
export function countCommand(event: keyof typeof counters, link?: Link) {
  counters[event]++;
  if (link) links[link].counts[event]++;
}
export function commandStats() {
  return {...counters};
}
export function matchedCommand(
  link: Link | undefined,
  wait: number,
  elapsed: number,
) {
  if (link) {
    const {counts, waits, transfers} = links[link];
    const index = counts.matched % capacity;
    waits[index] = Math.max(0, wait);
    transfers[index] = Math.max(0, elapsed);
  }
  countCommand('matched', link);
}
export function linkStats(link: Link) {
  const {counts, waits, transfers} = links[link];
  const samples = Math.min(counts.matched, capacity);
  const sorted = transfers.slice(0, samples).sort();
  return {
    ...counts,
    samples,
    median: samples
      ? (sorted[(samples - 1) >> 1] + sorted[samples >> 1]) / 2
      : null,
    p95: samples ? sorted[Math.ceil(samples * 0.95) - 1] : null,
    maxWait: samples ? Math.max(...waits.subarray(0, samples)) : null,
  };
}
export class TransferFailure extends Error {
  constructor(
    reason: unknown,
    link?: Link,
    readonly mismatch = false,
  ) {
    super(
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
          ? reason
          : '设备通信失败',
    );
    countCommand(
      mismatch
        ? 'mismatch'
        : /超时|未响应|已过期/.test(this.message)
          ? 'timeout'
          : 'failed',
      link,
    );
  }
}

type Entry = ReturnType<typeof channel>;
const byCommand: Record<NonNullable<Link>, Map<number, Entry>> = {
  USB: new Map(),
  '2.4G': new Map(),
};
export function recordCommand(
  link: Link | undefined,
  command: number,
  elapsed: number,
  error?: unknown,
) {
  if (!link || !Number.isInteger(command) || command < 1 || command > 22)
    return;
  let row = byCommand[link].get(command);
  if (!row) {
    row = channel();
    byCommand[link].set(command, row);
  }
  const c = row.counts;
  c.attempts++;
  if (error instanceof TransferFailure) {
    if (error.mismatch) c.mismatch++;
    else if (/超时|未响应|已过期/.test(error.message)) c.timeout++;
    else c.failed++;
  } else if (error) c.failed++;
  else row.transfers[c.matched++ % capacity] = elapsed;
}
export function commandBreakdown(link: NonNullable<Link>) {
  return Array.from(byCommand[link], ([command, row]) => {
    const a = row.transfers
      .slice(0, Math.min(row.counts.matched, capacity))
      .sort();
    return {
      command,
      ...row.counts,
      p95: a.length ? a[Math.ceil(a.length * 0.95) - 1] : null,
    };
  }).sort((a, b) => a.command - b.command);
}
