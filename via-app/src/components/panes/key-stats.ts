import {timingWindow} from './timing-window';
import type {Reading} from './input-timing';
export const thresholds = [20, 30, 50] as const;
export type Threshold = (typeof thresholds)[number];

// WebView2 event timestamps share performance.now()'s time origin. This
// interval starts at the event timestamp, never at physical switch contact.
export function formatInputDelay(ms: number) {
  return ms.toFixed(3);
}

export function latencySummary(samples: number[]) {
  if (!samples.length) return;
  const ordered = [...samples].sort((a, b) => a - b);
  const count = ordered.length;
  const mean = samples.reduce((a, b) => a + b, 0) / count;
  const percentile = (q: number) => ordered[Math.ceil(count * q) - 1];
  return {
    samples: count,
    min: ordered[0],
    max: ordered[count - 1],
    mean,
    p50: percentile(0.5),
    p95: percentile(0.95),
    p99: percentile(0.99),
    jitter: Math.sqrt(
      samples.reduce((sum, x) => sum + (x - mean) ** 2, 0) / count,
    ),
  };
}

// Keep aggregate counters only. Changing the threshold never replays any input.
export function keyStats() {
  const recent: number[] = [];
  let cursor = 0;
  const revisions = new Map<number, number>();
  const application = new Map<number, number>();
  const bounds = new Map<number, Reading>();
  const host = timingWindow();
  function record(index: number, value: number) {
    delays.set(index, value);
    recent[cursor] = value;
    cursor = (cursor + 1) % 128;
  }
  const down = new Set<number>();
  const delays = new Map<number, number>();
  const previous = new Map<number, number>();
  const counts = new Map<number, number>();
  const short = new Map<
    number,
    {min: number; hits: Record<Threshold, number>}
  >();
  let total = 0,
    rapid = 0,
    simultaneous = 0;
  return {
    host,
    press(index: number, time: number, handledAt?: number, native = false) {
      if (down.has(index)) return;
      bounds.delete(index);
      application.delete(index);
      if (native) {
        revisions.set(index, total + 1);
        host.begin(total + 1);
      }
      if (
        handledAt !== undefined &&
        Number.isFinite(handledAt) &&
        Number.isFinite(time) &&
        time > 0 &&
        handledAt >= time
      ) {
        const value = handledAt - time;
        if (native) {
          delays.delete(index);
          if (value <= 250) application.set(index, value);
        } else record(index, value);
      } else delays.delete(index);
      down.add(index);
      simultaneous = Math.max(simultaneous, down.size);
      const before = previous.get(index),
        gap = before === undefined || time < before ? undefined : time - before;
      previous.set(index, time);
      total++;
      const count = (counts.get(index) ?? 0) + 1;
      counts.set(index, count);
      const quick = gap !== undefined && gap < 30;
      if (quick) rapid++;
      if (gap !== undefined && gap < 50) {
        const data = short.get(index) ?? {
          min: gap,
          hits: {20: 0, 30: 0, 50: 0},
        };
        data.min = Math.min(gap, data.min);
        for (const limit of thresholds) if (gap < limit) data.hits[limit]++;
        short.set(index, data);
      }
      return {total, count, rapid, quick, gap, simultaneous, index};
    },
    suspects(limit: Threshold) {
      return Array.from(short, ([index, data]) => ({
        index,
        min: data.min,
        hits: data.hits[limit],
      }))
        .filter((item) => item.hits > 0)
        .sort((a, b) => b.hits - a.hits || a.min - b.min || a.index - b.index);
    },
    release(index: number) {
      down.delete(index);
    },
    blur() {
      revisions.clear();
      down.clear();
      previous.clear();
    },
    count(index: number) {
      return counts.get(index) ?? 0;
    },
    delaySummary() {
      return latencySummary(recent);
    },
    calibrated(index: number, revision: number, reading: Reading) {
      if (revisions.get(index) !== revision || !host.accept(revision, reading))
        return false;
      revisions.delete(index);
      application.delete(index);
      bounds.set(index, reading);
      if (reading.ms > reading.radius) delays.set(index, reading.ms);
      return true;
    },
    bound(index: number) {
      return bounds.get(index)?.radius;
    },
    reading(index: number) {
      return bounds.get(index);
    },
    applicationDelay(index: number) {
      return application.get(index);
    },
    inputDelay(index: number) {
      return delays.get(index);
    },
  };
}
