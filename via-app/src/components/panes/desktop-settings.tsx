import {desktop} from 'src/platform/desktop';
import type {DeviceSession} from '../../device/session';
import React, {useEffect, useState} from 'react';
import {useAppDispatch, useAppSelector} from 'src/store/hooks';
import {
  getSelectedConnectedDevice,
  getSelectedKeyboardAPI,
} from 'src/store/devicesSlice';
import {
  getSelectedCustomMenuData,
  getCustomCommands,
  updateV3MenuData,
} from 'src/store/menusSlice';
import {lighting, writeScene} from './scenes';
import type {CloseAction, Prefs, Toggle, Startup} from '../../platform/desktop';
import {activeRules, assertCurrent} from '../../library/lighting-store';
import {assertImportIdle, local} from '../../library/local';
import {useShelf} from './lighting-library';
export {DesktopSettings} from './rule-settings';
export function WindowSettings() {
  const desk = desktop;
  const [prefs, set] = useState<Prefs>();
  const [pending, wait] = useState(false);
  const [error, warn] = useState('');
  async function sync(
    ...params:
      | []
      | [Toggle, boolean]
      | ['closeAction', CloseAction]
      | ['startup', Startup]
  ) {
    if (!desk || pending) return;
    const [key, value] = params;
    wait(true);
    try {
      const next = await (key === undefined
        ? desk.prefs()
        : key === 'startup'
          ? desk.setStartup?.(value, prefs?.startup ?? 'off')
          : key === 'closeAction'
            ? desk.setCloseAction?.(value)
            : desk.set(key, value));
      if (!next) throw Error();
      set(next);
      warn(key && next[key] !== value ? '系统未接受此设置' : '');
    } catch (err) {
      warn(
        typeof err === 'string'
          ? err
          : key
            ? '未能保存，请重试'
            : '无法读取窗口设置',
      );
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    void sync();
    const refresh = () => void sync();
    window.addEventListener('kp-close-changed', refresh);
    return () => window.removeEventListener('kp-close-changed', refresh);
  }, []);
  if (!desk) return null;
  return (
    <section className="surface windowSettings">
      <h2>窗口与启动</h2>
      {(
        [
          ['tray', '最小化时', '任务栏'],
          ['closeToTray', '关闭窗口时', '退出应用'],
        ] as const
      ).map(([key, title, normal]) =>
        key === 'closeToTray' && desk.setCloseAction ? (
          <label className="row setting" key={key}>
            {title}
            <select
              className="end"
              aria-label={title}
              disabled={!prefs || pending}
              value={prefs?.closeAction ?? 'ask'}
              onChange={(e) =>
                void sync('closeAction', e.target.value as CloseAction)
              }
            >
              <option value="ask">每次询问</option>
              <option value="tray">最小化到托盘</option>
              <option value="exit">退出应用</option>
            </select>
          </label>
        ) : (
          <div className="row setting" key={key}>
            {title}
            <nav className="end" aria-label={title}>
              {[normal, '系统托盘'].map((label, i) => (
                <button
                  key={label}
                  disabled={!prefs || pending}
                  aria-pressed={prefs?.[key] === !!i}
                  className={prefs?.[key] === !!i ? 'on' : ''}
                  onClick={() => void sync(key, !!i)}
                >
                  {label}
                </button>
              ))}
            </nav>
          </div>
        ),
      )}
      <label className="row setting">
        登录时启动
        {desk.setStartup ? (
          <select
            className="end"
            aria-label="登录时启动"
            disabled={!prefs || pending}
            value={prefs?.startup ?? 'off'}
            onChange={(e) => void sync('startup', e.target.value as Startup)}
          >
            {prefs?.startup === 'other' ? (
              <option value="other" disabled>
                其他版本已启用
              </option>
            ) : (
              <option value="off">关闭</option>
            )}
            <option value="window">
              {prefs?.startup === 'other' ? '改用当前版本' : '打开窗口'}
            </option>
            <option value="tray">
              {prefs?.startup === 'other' ? '改用当前版本并收起' : '收起到托盘'}
            </option>
          </select>
        ) : (
          <input
            className="end"
            type="checkbox"
            disabled={!prefs || pending}
            checked={!!prefs?.login}
            onChange={(e) => void sync('login', e.target.checked)}
          />
        )}
      </label>
      {error && (
        <div role="alert" className="row">
          {error}
          <button
            className="end outline"
            disabled={pending}
            onClick={() => void sync()}
          >
            重新读取
          </button>
        </div>
      )}
    </section>
  );
}
export function useRules(
  paused: boolean,
  session: DeviceSession,
  blocked: () => boolean,
) {
  const dispatch = useAppDispatch(),
    dev = useAppSelector(getSelectedConnectedDevice),
    api = useAppSelector(getSelectedKeyboardAPI);
  const book = useShelf('kp.rules');
  const list = React.useMemo(() => activeRules(book), [book]);
  const [front, focus] = useState<{name: string; book: typeof book}>();
  const [status, say] = useState('');
  const handled = React.useRef('');
  const current = React.useRef('');
  const name = front?.book === book ? front.name : '';
  useEffect(() => {
    handled.current = '';
    current.current = '';
    say('');
    if (!list.length || !dev) return;
    const stop = desktop?.foreground((n) => {
      current.current = n;
      focus({name: n, book});
      if (!n) say('无法读取前台应用');
    });
    return () => {
      current.current = '';
      stop?.();
    };
  }, [list, dev?.path]);
  useEffect(() => {
    if (!dev || !api || paused || !name || handled.current === name) return;
    const rule = list.find((r) => r.exe === name);
    if (!rule) {
      handled.current = name;
      return;
    }
    const active = session.active;
    const read = () =>
      dispatch((_, get) =>
        lighting(getSelectedCustomMenuData(get()), getCustomCommands(get())),
      );
    const timer = setTimeout(async () => {
      if (!active() || blocked() || current.current !== name) return;
      const release = session.begin('rule');
      if (!release) return;
      handled.current = name;
      try {
        assertImportIdle(local);
        assertCurrent(book);
        await dispatch(updateV3MenuData(dev));
        if (!active() || current.current !== name || blocked()) return;
        assertImportIdle(local);
        assertCurrent(book);
        await writeScene(api, read(), rule.scene.v, active, false);
        if (!active()) return;
        await dispatch(updateV3MenuData(dev));
        if (read().join() !== rule.scene.v.join()) throw Error();
        say('');
      } catch {
        say('应用灯光未同步');
      } finally {
        release();
      }
    }, 800);
    return () => clearTimeout(timer);
  }, [name, list, paused, dev?.path, api, session]);
  return status;
}
export function LineIcon({name}: {name: string}) {
  const paths: Record<string, string> = {
    键位映射:
      'M3 5h18v14H3z M6 9h1m3 0h1m3 0h1m2 0h1M6 12h1m3 0h1m3 0h1m2 0h1M8 15h8',
    灯光效果: 'M9 17c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9z M10 21h4',
    宏管理: 'M7 7l-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
    按键测试: 'M2 12h5l3-8 4 16 3-8h5',
    配置备份: 'M3 4h18v5H3z M5 9v11h14V9m-9 4h4',
    设置: 'M3 6h5m4 0h9M3 18h9m4 0h5M8 3h4v6H8zM12 15h4v6h-4z',
  };
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name] || paths['键位映射']} />
    </svg>
  );
}
