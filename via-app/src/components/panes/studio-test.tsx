import React, {useState, useEffect, useRef, useCallback} from 'react';
import {useAppSelector} from 'src/store/hooks';
import {
  getSelectedConnectedDevice,
  getSelectedKeyboardAPI,
} from 'src/store/devicesSlice';
import {getSelectedDefinition} from 'src/store/definitionsSlice';
import {useMatrixTest} from 'src/utils/use-matrix-test';
import {TestKeyState} from 'src/types/types';
import {Props} from './studio-context';
import {desktop} from 'src/platform/desktop';
import {testReport} from './test-report';
import {readingText} from './timing-window';
import {
  startTiming,
  type TimingChannel,
  type Sync,
  type ClockStatus,
} from './input-timing';
import {InputMetrics} from './input-metrics';
import {rateSeries, resetRate} from './rate-history';
import {testCoverage} from './split-layout';
import {Board} from './studio-board';
import {
  formatInputDelay,
  keyStats,
  thresholds,
  type Threshold,
} from './key-stats';
import './studio-test.css';

const {KeyDown, KeyUp} = TestKeyState;
const releaseHeld = (values: TestKeyState[]) =>
  values.map((v) => (v === KeyDown ? KeyUp : v));
const interval = (value: number) => `${Math.floor(value * 10) / 10} ms`;

const plainCap = {},
  fadedCap = {opacity: 0.4},
  missingCap = {outline: '2px solid var(--test-outline)'};
const downCap = {
  '--face1': 'var(--down-top)',
  '--face2': 'var(--down-bottom)',
  color: '#fff',
};
const upCap = {
  '--face1': 'var(--up-top)',
  '--face2': 'var(--up-bottom)',
  color: 'var(--up-ink)',
};

export function Test(p: Props) {
  const codes = React.useMemo(
    () => p.geometry.map((k) => k.code),
    [p.geometry],
  );
  const api = useAppSelector(getSelectedKeyboardAPI),
    dev = useAppSelector(getSelectedConnectedDevice),
    def = useAppSelector(getSelectedDefinition);
  const [matrix, toggle] = useState(false),
    [keys, set] = useState<TestKeyState[]>([]),
    [warning, warn] = useState(''),
    [paused, pause] = p.testPaused,
    [foreground, focus] = useState(
      () => document.hasFocus() && !document.hidden,
    ),
    [limit, threshold] = useState<Threshold>(30),
    [view, show] = useState<'状态' | '未测试'>('状态');
  const [stats, replace] = useState(keyStats);
  const [info, update] = useState<ReturnType<typeof stats.press>>();
  const running = foreground && !paused && !p.hubOpen;
  const pid = dev?.vendorId === 0x320f ? dev.productId : undefined;
  const series = rateSeries(pid, dev?.path);
  const native = !!desktop?.rawTiming && (pid === 0x5088 || pid === 0x5055);
  const reader = useRef<ReturnType<typeof startTiming> | undefined>(undefined);
  const [sync, setSync] = useState<Sync>();
  const [clock, setClock] = useState<ClockStatus>();
  const [, refresh] = useState(0);
  const timing = useCallback(
    (channel?: TimingChannel) => {
      reader.current?.stop();
      reader.current = undefined;
      setSync(undefined);
      setClock(undefined);
      if (channel && native)
        reader.current = startTiming(channel, (s, c) => {
          setSync(s);
          setClock(c);
        });
    },
    [native],
  );
  const source = useRef(dev?.path);
  useEffect(() => {
    if (source.current === dev?.path) return;
    source.current = dev?.path;
    replace(keyStats());
    update(undefined);
    set([]);
  }, [dev?.path]);
  const [states, clear] = useMatrixTest(
    matrix && running,
    api || undefined,
    dev || undefined,
    def || undefined,
    () => {
      toggle(false);
      warn('矩阵读取失败，已切回系统按键');
    },
  );
  function reset() {
    replace(keyStats());
    update(undefined);
    clear([]);
    set([]);
    warn('');
  }
  useEffect(() => {
    const suspend = () => {
      stats.blur();
      set(releaseHeld);
      clear(releaseHeld);
      focus(false);
    };
    const sync = () => {
      if (
        document.hidden ||
        !document.hasFocus() ||
        document.querySelector('dialog[open]')
      )
        suspend();
      else focus(true);
    };
    const dialog = document.querySelector('.closeDialog');
    const observer = new MutationObserver(sync);
    if (dialog)
      observer.observe(dialog, {attributes: true, attributeFilter: ['open']});
    window.addEventListener('blur', suspend);
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', sync);
    sync();
    return () => {
      observer.disconnect();
      window.removeEventListener('blur', suspend);
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [stats, clear, p.hubOpen]);
  useEffect(() => {
    if (!running || matrix) return;
    const handle = (e: KeyboardEvent) => {
      const handledAt = performance.now();
      if (
        (native && !e.isTrusted) ||
        document.hidden ||
        document.querySelector('dialog[open]')
      )
        return;
      const idx = codes.indexOf(e.code === 'F13' ? 'AudioVolumeMute' : e.code);
      if (!e.code || e.code === 'Fn' || idx < 0) return;
      e.preventDefault();
      if (e.repeat) return;
      const down = e.type === 'keydown';
      if (down) {
        const next = stats.press(idx, e.timeStamp, handledAt, native);
        if (!next) return;
        if (native && reader.current) {
          const session = reader.current;
          void session.read(e.code, handledAt).then((value) => {
            if (
              value &&
              session === reader.current &&
              stats.calibrated(idx, next.total, value)
            )
              refresh((v) => v + 1);
          });
        }
        update(next);
        warn('');
      } else stats.release(idx);
      set((old) => {
        if (!down && old[idx] !== KeyDown) return old;
        const next = old.slice();
        next[idx] = down ? KeyDown : KeyUp;
        return next;
      });
    };
    // Sample on capture before target and bubble handlers add their own work.
    window.addEventListener('keydown', handle, true);
    window.addEventListener('keyup', handle, true);
    return () => {
      window.removeEventListener('keydown', handle, true);
      window.removeEventListener('keyup', handle, true);
    };
  }, [matrix, running, stats, native, codes]);
  const status = p.geometry.map(({row, col}, i) =>
    matrix ? states[row * (def?.matrix.cols || 16) + col] || 0 : keys[i] || 0,
  );
  const {missing, total, tested, allowed} = testCoverage(codes, status, matrix);
  const held = status.filter((v) => v === KeyDown).length;
  const hits = !matrix ? stats.suspects(limit) : [];
  const report = useRef<HTMLDialogElement>(null);
  const [summary, describe] = useState('');
  const [copied, ack] = useState(false);
  const rateReport = useRef('');
  function showReport() {
    ack(false);
    describe(
      testReport({
        stats,
        pid,
        matrix,
        tested,
        total,
        missing: missing.length,
        held,
        rate: rateReport.current,
        info,
        limit,
        hits,
      }),
    );
    report.current?.showModal();
  }

  function name(i: number) {
    if (codes[i] === 'AudioVolumeMute') return 'F13 / 静音';
    if (['Shift', 'Ctrl', 'Alt'].includes(p.printed[i]))
      return (codes[i].endsWith('Left') ? '左 ' : '右 ') + p.printed[i];
    return p.printed[i];
  }
  function paint(i: number) {
    const down = status[i] === KeyDown;
    if (!down && view === '未测试')
      return status[i] || !allowed[i] ? fadedCap : missingCap;
    return down ? downCap : status[i] ? upCap : plainCap;
  }
  const label = native ? '主机输入延迟' : '应用输入延迟';
  function delayText(i: number) {
    const reading = stats.reading(i);
    if (reading) return readingText(reading);
    const fallback = stats.applicationDelay(i);
    if (fallback != null) return formatInputDelay(fallback) + '*';
    const ms = stats.inputDelay(i);
    return ms == null ? undefined : formatInputDelay(ms);
  }
  function caption(i: number) {
    const value = delayText(i);
    if (value == null) return;
    return {
      value,
      title:
        name(i) +
        ' · ' +
        (value.endsWith('*') ? '应用输入延迟' : label) +
        ' ' +
        value +
        ' ms' +
        (stats.bound(i) != null
          ? ' · 时钟校准 ±' + formatInputDelay(stats.bound(i)!) + ' ms'
          : value.endsWith('*')
            ? ' · 应用事件等待时间，未计入主机统计'
            : ''),
    };
  }
  const latest = info && delayText(info.index);
  const clockState = clock
    ? (
        {
          calibrating: '校准中',
          retrying: '正在复校',
          drift: '时钟偏移异常',
          ready: '已校准',
          unavailable: '校准不可用',
        } as const
      )[clock.phase] +
      ' · 重试 ' +
      clock.retries +
      ' 次 · 漂移 ' +
      clock.drifts +
      ' 次。'
    : '';
  return (
    <section className="surface testPage">
      <div className="row testBar">
        <h2>
          {tested} / {total}
        </h2>
        <nav aria-label="测试来源">
          {['系统按键', '键盘矩阵'].map((text, i) => (
            <button
              key={text}
              disabled={i === 1 && (!dev || !def || !api)}
              aria-pressed={matrix === !!i}
              className={matrix === !!i ? 'on' : ''}
              onClick={() => {
                if (matrix === !!i) return;
                reset();
                toggle(!!i);
                show('状态');
              }}
            >
              {text}
            </button>
          ))}
        </nav>
        {!matrix && view === '状态' && (
          <span
            className="delayLabel"
            title={
              native
                ? '从 KeyPulse 收到设备原始输入到界面处理按键，不含轴体、无线和 USB 传输。' +
                  (sync
                    ? '时钟校准范围 ±' + formatInputDelay(sync.radius) + ' ms。'
                    : '等待时钟校准。') +
                  clockState +
                  '≤ 表示上界。* 表示应用事件等待时间，不计入主机统计。'
                : '从按键事件时间戳到应用开始处理，可包含其他键盘。'
            }
          >
            {latest?.endsWith('*') ? '应用输入延迟' : label}{' '}
            <b>{latest ?? '—'} ms</b>
          </span>
        )}
        <button
          className="end outline"
          onClick={() => {
            stats.blur();
            set(releaseHeld);
            clear(releaseHeld);
            pause(!paused);
          }}
        >
          {paused ? '继续测试' : '暂停测试'}
        </button>
        <button
          className="outline"
          onClick={() => {
            if (!matrix) resetRate(pid);
            reset();
          }}
        >
          重置
        </button>
      </div>
      <dialog
        ref={report}
        className="testReport"
        onClose={() => {
          if (document.hasFocus() && !document.hidden && !p.hubOpen)
            focus(true);
        }}
      >
        <h2>测试报告</h2>
        <pre>{summary}</pre>
        <div className="row">
          <button onClick={() => report.current?.close()}>关闭</button>
          <button
            className="primary end"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(summary);
                ack(true);
              } catch {
                warn('复制失败，可选中报告文字复制');
              }
            }}
          >
            {copied ? '已复制' : '复制报告'}
          </button>
        </div>
      </dialog>
      <progress aria-label="已测按键" max={total} value={tested} />
      {!matrix && (
        <InputMetrics
          key={series}
          series={series}
          report={rateReport}
          pid={pid}
          timing={timing}
          running={running}
          stats={stats}
        />
      )}
      <Board
        p={p}
        paint={paint}
        caption={!matrix && view === '状态' ? caption : undefined}
      />
      <div className="row testSummary">
        <b>
          {!running
            ? '已暂停'
            : warning ||
              (matrix
                ? '矩阵测试'
                : info
                  ? `${name(info.index)} × ${info.count}`
                  : '等待按键')}
        </b>
        {!matrix && info?.gap !== undefined && (
          <span>同键间隔 {interval(info.gap)}</span>
        )}
        <span>按住 {held}</span>
        {!matrix && (
          <>
            <span>最多同时 {info?.simultaneous ?? 0}</span>
            <span>总计 {info?.total ?? 0}</span>
          </>
        )}
        <button
          className="outline"
          onClick={() => {
            stats.blur();
            set(releaseHeld);
            clear(releaseHeld);
            focus(false);
            showReport();
          }}
        >
          测试报告
        </button>
        <nav className="end" aria-label="键盘视图">
          {(['状态', '未测试'] as const).map((text) => (
            <button
              key={text}
              className={view === text ? 'on' : ''}
              aria-pressed={view === text}
              onClick={() => show(text)}
            >
              {text}
              {text === '未测试' && ` ${missing.length}`}
            </button>
          ))}
        </nav>
      </div>
      {view === '未测试' ? (
        <div className="testResults">
          <div className="row">
            <b>未测试 · {missing.length}</b>
            {!matrix && total < codes.length && (
              <span>
                {codes.includes('') ? '分键和 Fn' : 'Fn'} 可切到键盘矩阵测试
              </span>
            )}
          </div>
          <div className="testChips">
            {missing.length
              ? missing.map((i) => <span key={i}>{name(i)}</span>)
              : matrix
                ? '全部按键已测试'
                : '全部可识别按键已测试'}
          </div>
        </div>
      ) : (
        !matrix && (
          <div className="testResults">
            <div className="row">
              <b title="同一键连续两次按下的间隔，不计长按自动重复。短间隔仅供排查。">
                短间隔复按
              </b>
              <span className="hitCount">
                {hits.length} 键 ·{' '}
                {hits.reduce((sum, item) => sum + item.hits, 0)} 次
              </span>
              <nav className="end" aria-label="复按间隔阈值">
                {thresholds.map((ms) => (
                  <button
                    key={ms}
                    className={limit === ms ? 'on' : ''}
                    aria-pressed={limit === ms}
                    onClick={() => threshold(ms)}
                  >
                    &lt; {ms} ms
                  </button>
                ))}
              </nav>
            </div>
            {hits.length > 0 && (
              <div className="testChips flaggedKeys">
                {hits.map(({index, min, hits}) => (
                  <span key={index}>
                    <b>{name(index)}</b> {hits} 次 · 最短 {interval(min)}
                  </span>
                ))}
              </div>
            )}
          </div>
        )
      )}
    </section>
  );
}
