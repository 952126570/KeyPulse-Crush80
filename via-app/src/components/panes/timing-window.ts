import type {Reading} from './input-timing';

export const lower = (v: Reading) => Math.max(0, v.ms - v.radius);
export const upper = (v: Reading) => v.ms + v.radius;
export function readingText(v: Reading) {
  return lower(v) > 0
    ? v.ms.toFixed(3)
    : '≤' + (Math.ceil(upper(v) * 1000) / 1000).toFixed(3);
}

type Entry = {id: number; value?: Reading};
const quantile = (values: number[], q: number) =>
  values[Math.ceil(q * values.length) - 1];
const sorted = (xs: number[]) => xs.sort((a, b) => a - b);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
export type Range = {lo: number; hi: number; estimate?: number};
export function displayRange(r?: Range, forceBounds = false) {
  if (!r) return '—';
  if (!forceBounds && r.estimate != null) return r.estimate.toFixed(3);
  const a = (Math.floor(r.lo * 1000) / 1000).toFixed(3),
    b = (Math.ceil(r.hi * 1000) / 1000).toFixed(3);
  return a === b ? a : a + '–' + b;
}

function describe(entries: Entry[]) {
  if (!entries.length) return;
  const values = entries.map((x) => x.value!);
  const lo = sorted(values.map(lower)),
    hi = sorted(values.map(upper));
  const limited = values.filter((x) => !lower(x)).length;
  // Do not impute midpoints for readings known only up to an upper bound.
  const centers = limited ? undefined : sorted(values.map((x) => x.ms));
  const range = (fn: (xs: number[]) => number): Range => ({
    lo: fn(lo),
    hi: fn(hi),
    estimate: centers ? fn(centers) : undefined,
  });
  const q = (p: number) => range((xs) => quantile(xs, p));
  const avg = range(mean);
  const jitter = centers
    ? Math.sqrt(mean(centers.map((x) => (x - avg.estimate!) ** 2)))
    : undefined;
  return {
    mean: avg,
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    min: range((xs) => xs[0]),
    max: q(1),
    limited,
    jitter,
    q1: quantile(lo, 0.25),
    q3: quantile(hi, 0.75),
  };
}

// Only aggregate timing data and press order are retained, never key names.
// Reserve in press order so a late callback cannot redefine the first key.
export function timingWindow() {
  const entries: Entry[] = [];
  let first: Entry | undefined;
  let cached: ReturnType<typeof summarize> | undefined;
  function summarize() {
    const valid = entries.filter((e) => e.value);
    const all = describe(valid);
    const continuous = describe(valid.filter((e) => e !== first));
    const rate = entries.length ? valid.length / entries.length : 0;
    const quality =
      !all || valid.length < 20
        ? '样本不足'
        : rate < 0.9 ||
            all.limited > valid.length * 0.1 ||
            all.p50.hi > 3 * all.p50.lo
          ? '建议复测'
          : '可参考';
    // Conservative upper Tukey fence. Count only peaks that clear the
    // fence even at the lower end of their calibration interval.
    const fence =
      all && valid.length >= 8 ? all.q3 + 1.5 * (all.q3 - all.q1) : undefined;
    const peaks =
      fence == null ? [] : valid.filter((e) => lower(e.value!) > fence);
    return {
      attempts: entries.length,
      valid: valid.length,
      rate,
      quality,
      first: first?.value,
      all,
      continuous,
      peaks:
        fence == null
          ? undefined
          : {count: peaks.length, first: peaks.some((e) => e === first), fence},
    };
  }
  return {
    begin(id: number) {
      const entry = {id};
      first ??= entry;
      if (entries.length === 128) entries.shift();
      entries.push(entry);
      cached = undefined;
    },
    accept(id: number, value: Reading) {
      const e = entries.find((x) => x.id === id);
      if (
        !e ||
        e.value ||
        !Number.isFinite(value.ms) ||
        !Number.isFinite(value.radius) ||
        value.radius < 0 ||
        value.radius > 0.75 ||
        upper(value) <= 0 ||
        value.ms > 250
      )
        return false;
      e.value = value;
      cached = undefined;
      return true;
    },
    summary() {
      return (cached ??= summarize());
    },
  };
}
export function timingDetail(
  s: ReturnType<ReturnType<typeof timingWindow>['summary']>,
) {
  const a = s.all;
  const lines = [
    s.quality +
      ' · 有效 ' +
      s.valid +
      '/' +
      s.attempts +
      '（' +
      (100 * s.rate).toFixed(1) +
      '%） · 仅上界 ' +
      (a?.limited ?? 0),
  ];
  if (!a) return lines[0];
  lines.push(
    '首键 ' +
      (s.first ? readingText(s.first) : '—') +
      ' ms · 后续均值 ' +
      displayRange(s.continuous?.mean) +
      ' ms',
    '总体均值范围 ' + displayRange(a.mean, true) + ' ms',
    'P50 ' +
      displayRange(a.p50) +
      ' · P95 ' +
      displayRange(a.p95) +
      ' · P99 ' +
      displayRange(a.p99) +
      ' ms',
    '最低 ' +
      displayRange(a.min) +
      ' · 最高 ' +
      displayRange(a.max) +
      ' ms' +
      (a.jitter == null ? '' : ' · 标准差 ' + a.jitter.toFixed(3) + ' ms'),
    s.peaks
      ? '高延迟峰值 ' +
          s.peaks.count +
          ' 次' +
          (s.peaks.first ? '（含首键）' : '') +
          ' · 阈值 ' +
          s.peaks.fence.toFixed(3) +
          ' ms'
      : '峰值分析需 8 个有效样本',
  );
  return lines.join('\n');
}
