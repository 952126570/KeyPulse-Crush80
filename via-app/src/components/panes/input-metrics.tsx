import React, {useEffect, useState} from 'react';
import {lastRate, rememberRate} from './rate-history';
import type {TimingChannel} from './input-timing';
import {desktop, type RateSample} from 'src/platform/desktop';
import {timingDetail, displayRange} from './timing-window';
import {formatInputDelay, type keyStats} from './key-stats';

export function InputMetrics({
  pid,
  report,
  series,
  running,
  stats,
  timing,
}: {
  pid?: number;
  report: React.MutableRefObject<string>;
  series: number;
  running: boolean;
  stats: ReturnType<typeof keyStats>;
  timing: (channel?: TimingChannel) => void;
}) {
  const [period, setPeriod] = useState<number | null>();
  const [rate, setRate] = useState<RateSample | null>();
  const summary = stats.delaySummary();
  const host = stats.host.summary();
  const native = host.attempts > 0;
  useEffect(() => {
    let live = true;
    setPeriod(undefined);
    if (pid && desktop?.usbPeriod) {
      void desktop.usbPeriod(pid).then(
        (us) => {
          if (live) setPeriod(us);
        },
        () => {
          if (live) setPeriod(null);
        },
      );
    }
    return () => {
      live = false;
    };
  }, [pid]);
  useEffect(() => {
    if (!running || !pid || !desktop?.watchRate) return;
    const stop = desktop.watchRate(pid, setRate, timing, series);
    return () => {
      timing();
      stop();
    };
  }, [running, pid, series, timing]);
  const limit = period ? 1e6 / period : null;
  const estimate = rate?.hz && (!limit || rate.hz <= limit) ? rate.hz : null;
  useEffect(() => {
    if (pid && estimate && period !== undefined) rememberRate(pid, estimate);
  }, [pid, estimate, period]);
  const previous = lastRate(pid);
  const history =
    !estimate && previous && (!limit || previous <= limit) ? previous : null;
  const uncertain = rate?.peak != null && !estimate;
  const spectrumTitle =
    rate?.peak != null
      ? (uncertain ? '输入周期待确认。' : '') +
        '输入频谱峰值 ' +
        rate.peak.toFixed(2) +
        ' Hz' +
        (rate.power != null ? '（强度 ' + rate.power.toFixed(1) + '）' : '') +
        (rate.secondary != null && rate.secondary_power != null
          ? '，另有 ' +
            rate.secondary.toFixed(2) +
            ' Hz（强度 ' +
            rate.secondary_power.toFixed(1) +
            '）'
          : '') +
        ' · ' +
        rate.samples +
        ' 个有效间隔。' +
        (uncertain ? '请变换节奏继续敲击。' : '仅反映电脑端输入的周期性。')
      : '交替敲击多个键，适当变换节奏。根据 Windows 原始输入估算 125、250、500、1000 Hz。';
  const rateTitle =
    (history ? '上次为此连接方式最近一次明确的估算，未计入当前采样。' : '') +
    spectrumTitle;
  const signal = !pid
    ? '未连接'
    : !running && !rate
      ? '已暂停'
      : rate === null || !desktop?.watchRate
        ? '不可用'
        : estimate
          ? '≈ ' + estimate + ' Hz'
          : uncertain
            ? '待确认'
            : (rate?.samples ?? 0) < 48
              ? '采样 ' + (rate?.samples ?? 0) + '/48'
              : rate && rate.samples < 192
                ? '分析中 ' + rate.samples + '/192'
                : '未稳定';
  React.useLayoutEffect(() => {
    report.current =
      '回报率估算 · ' +
      signal +
      (limit ? ' · USB 轮询上限 ' + limit + ' Hz' : '');
    return () => {
      report.current = '';
    };
  }, [report, signal, limit]);
  const detail = native
    ? timingDetail(host) +
      '\n* 为应用事件等待时间，可能来自其他键盘，不计入主机延迟统计。'
    : summary
      ? '最近 ' +
        summary.samples +
        ' 次有效按键，P50 ' +
        formatInputDelay(summary.p50) +
        ' ms，P99 ' +
        formatInputDelay(summary.p99) +
        ' ms，抖动（标准差）' +
        formatInputDelay(summary.jitter) +
        ' ms，最低 ' +
        formatInputDelay(summary.min) +
        ' ms，最高 ' +
        formatInputDelay(summary.max) +
        ' ms'
      : '等待系统按键';
  return (
    <>
      <div className="testMetrics">
        <span className="rateEstimate" title={rateTitle}>
          回报率估算 <b>{signal}</b>
          {history && <small> · 上次 ≈ {history} Hz</small>}
        </span>
        <span
          className="usbCeiling"
          title={
            period
              ? '键盘 USB 输入端点每 ' +
                formatInputDelay(period / 1000) +
                ' ms 可轮询一次。该上限不代表无线传输频率。'
              : '未取得 USB 键盘输入端点的轮询周期'
          }
        >
          {pid === 0x5088 ? '接收器 USB 上限' : 'USB 轮询上限'}{' '}
          <b>{limit ? Number(limit.toFixed(2)) + ' Hz' : '—'}</b>
        </span>
        {estimate && rate?.deviation != null && (
          <span
            title={
              '最近 ' +
              rate.samples +
              ' 个有效间隔到最近整数周期的偏差中位数，包含系统调度影响。'
            }
          >
            周期偏差 <b>{formatInputDelay(rate.deviation / 1000)} ms</b>
          </span>
        )}
        <span title={detail}>
          平均延迟{' '}
          <b>
            {native && host.all
              ? displayRange(host.all.mean) + ' ms'
              : summary
                ? formatInputDelay(summary.mean) + ' ms'
                : '—'}
          </b>
        </span>
        <span title={'P95 按有效输入统计。' + detail}>
          P95{' '}
          <b>
            {native && host.all
              ? displayRange(host.all.p95) + ' ms'
              : summary
                ? formatInputDelay(summary.p95) + ' ms'
                : '—'}
          </b>
        </span>
      </div>
      {(native || summary || rate?.peak != null) && (
        <details className="timingStats">
          <summary>
            采样详情
            {native
              ? ' · ' + host.valid + '/' + host.attempts
              : summary
                ? ' · ' + summary.samples + ' 次'
                : ''}
          </summary>
          <div>{detail}</div>
          <div>{rateTitle}</div>
        </details>
      )}
    </>
  );
}
