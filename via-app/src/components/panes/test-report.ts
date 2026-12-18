import {formatInputDelay, type keyStats} from './key-stats';
import {timingDetail} from './timing-window';
export function testReport({
  stats,
  pid,
  matrix,
  tested,
  total,
  missing,
  held,
  rate,
  info,
  limit,
  hits,
}: {
  stats: ReturnType<typeof keyStats>;
  pid?: number;
  matrix: boolean;
  tested: number;
  total: number;
  missing: number;
  held: number;
  rate: string;
  info?: {total: number; simultaneous: number};
  limit: number;
  hits: {hits: number}[];
}) {
  const host = stats.host.summary();
  const app = stats.delaySummary();
  const lines = [
    'KeyPulse · 按键测试',
    pid === 0x5088 ? '2.4G' : pid === 0x5055 ? 'USB' : '未识别设备',
    matrix ? '键盘矩阵' : '系统按键',
    '已测 ' + tested + ' / ' + total + ' · 未测 ' + missing + ' · 按住 ' + held,
  ];
  if (!matrix) {
    if (rate) lines.push(rate);
    lines.push(
      '总计 ' +
        (info?.total ?? 0) +
        ' 次 · 最多同时 ' +
        (info?.simultaneous ?? 0) +
        ' 键',
      '短间隔复按 < ' +
        limit +
        ' ms · ' +
        hits.length +
        ' 键 · ' +
        hits.reduce((n, h) => n + h.hits, 0) +
        ' 次（仅供排查）',
    );
    if (host.attempts) lines.push('主机输入延迟', timingDetail(host));
    else if (app)
      lines.push(
        '应用输入延迟 · P50 ' +
          formatInputDelay(app.p50) +
          ' ms · P95 ' +
          formatInputDelay(app.p95) +
          ' ms',
      );
    lines.push('不含轴体触发与传输耗时');
  }

  return lines.join('\n');
}
