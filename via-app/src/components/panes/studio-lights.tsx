import {desktop} from 'src/platform/desktop';
import {keyTriggered, triggerTab} from './light-preview';
import {programs, descriptions, sample, frameAt} from './programs';
import type {Scene} from './scenes';
import {ids, lighting, paint, valid} from './scenes';
import {Palette, SceneShelf} from './scene-shelf';
import {dynamic} from './dynamic';
import {liveLights} from './live-lights';
import React, {useState, useEffect, useRef} from 'react';
import {useAppSelector} from 'src/store/hooks';
import {getSelectedKeyboardAPI} from 'src/store/devicesSlice';
import {
  getSelectedCustomMenuData,
  getCustomCommands,
  updateV3MenuData,
} from 'src/store/menusSlice';
import {Props, useAction, effects} from './studio-context';
import {useLightWatch} from './use-light-watch';
import {LightShortcuts} from './light-shortcuts';
import {supportsLightKeys} from '../../device/light-actions';
import {Board} from './studio-board';
import {glyph} from './light-glyph';
const glyphs = [...effects, ...programs].map((_, i) => glyph(i));
export function Lights(p: Props) {
  const {dev, run, message, active, dispatch, say} = useAction(p, 'lighting'),
    api = useAppSelector(getSelectedKeyboardAPI),
    data = useAppSelector(getSelectedCustomMenuData),
    commands = useAppSelector(getCustomCommands) as Record<string, number[]>;
  const visible = p.page === '灯光效果';
  const [background, backgrounded] = useState(() => document.hidden);
  useEffect(() => {
    if (!visible) return;
    const update = () => backgrounded(document.hidden);
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, [visible]);
  const live = useRef({visible, busy: p.busy});
  live.current = {visible, busy: p.busy};
  const actual = lighting(data, commands);
  const previewPanel = useRef<HTMLElement>(null);
  const [hover, peek] = useState<number[] | null>(null);
  const [program, selectProgram] = useState<number>();
  const stream = program === undefined ? '' : programs[program];
  const params = useRef<number[]>([]);
  const [frame, renderFrame] = useState<number[] | null>(null);
  const [previewName, previewTitle] = useState('');
  const previewTimer = useRef<ReturnType<typeof setInterval>>();
  const hoverDelay = useRef<ReturnType<typeof setTimeout>>();
  const previewPress = useRef(-Infinity);
  useEffect(() => {
    if (previewName !== programs[8]) return;
    const press = (e: KeyboardEvent) => {
      if (!e.repeat) previewPress.current = performance.now();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [previewName]);
  function previewScene(s: Scene | null) {
    clearTimeout(hoverDelay.current);
    clearInterval(previewTimer.current);
    previewTitle('');
    if (!s || s.program === undefined) {
      peek(s?.v ?? null);
      return;
    }
    const k = s.program;
    previewTitle(programs[k]);
    previewPress.current = -Infinity;
    const start = performance.now();
    const step = () =>
      peek(
        k === 8
          ? frameAt(8, 0, s.v, performance.now() - previewPress.current)
          : sample(k, s.v, performance.now() - start),
      );
    step();
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      previewTimer.current = setInterval(step, 120);
  }
  function hoverScene(s: Scene | null) {
    previewScene(null);
    if (!s || (s.program === program && s.v.join() === values.join())) return;
    hoverDelay.current = setTimeout(() => {
      if (live.current.visible && !document.hidden) previewScene(s);
    }, 180);
  }
  useEffect(() => {
    const reset = () => previewScene(null);
    window.addEventListener('blur', reset);
    document.addEventListener('visibilitychange', reset);
    return () => {
      clearTimeout(hoverDelay.current);
      clearInterval(previewTimer.current);
      window.removeEventListener('blur', reset);
      document.removeEventListener('visibilitychange', reset);
    };
  }, []);
  useEffect(() => {
    if (!visible) previewScene(null);
  }, [visible]);
  useEffect(() => desktop?.onStop(() => halt.current?.()), []);
  const halt = useRef<null | (() => void)>(null);
  useEffect(() => {
    const close = (e: BeforeUnloadEvent) => {
      if (!p.flushLights.current) return;
      e.preventDefault();
      e.returnValue = false;
      p.flushLights.current(() => {
        if (desktop) desktop.quit();
        else window.close();
      });
    };
    window.addEventListener('beforeunload', close);
    return () => window.removeEventListener('beforeunload', close);
  }, []);
  const [draft, set] = useState<number[] | null>(null);
  const values = draft ?? actual;
  const [bright, mode, speed, hue, sat] = values;
  const [remembered] = useState(() => {
    try {
      return Number(localStorage.getItem('kp.lastMode'));
    } catch {
      return 6;
    }
  });
  const lastMode = useRef(
    Number.isInteger(remembered) && remembered >= 1 && remembered <= 18
      ? remembered
      : 6,
  );
  useEffect(() => {
    if (mode && mode <= 18 && !halt.current) {
      lastMode.current = mode;
      try {
        localStorage.setItem('kp.lastMode', String(mode));
      } catch {
        /* Session fallback. */
      }
    }
  }, [mode]);
  const readState = useAppSelector((s) => s.menus.status);
  const ready = valid(actual) && readState !== 'failed';
  const endEdit = useRef<(() => void) | undefined>();
  const current = useRef<ReturnType<typeof liveLights> | null>(null);
  const [syncing, sync] = useState(false),
    [failed, fail] = useState(false);
  const leave = useRef<null | ((ok: boolean) => void)>(null);
  useEffect(
    () => () => {
      halt.current?.();
      current.current?.cancel();
      endEdit.current?.();
      current.current = null;
      p.flushLights.current = null;
    },
    [],
  );
  const latest = useRef(values);
  latest.current = values;
  const update = (idx: number, n: number) =>
    apply(latest.current.map((x, i) => (i === idx ? n : x)));
  const apply = (v: number[]) => {
    if (!valid(v)) return;
    if (halt.current) {
      params.current = v;
      latest.current = v;
      set(v);
      return;
    }
    previewScene(null);
    if (
      !ready ||
      !dev ||
      !api ||
      p.busy ||
      failed ||
      leave.current ||
      !active()
    )
      return;
    if (!current.current) {
      if (actual.join() === v.join()) return;
      const release = p.session.begin('light-edit');
      if (!release) return;
      endEdit.current = release;
      sync(true);
      say('同步中…');
      current.current = liveLights(actual, {
        active,
        send: (i, v) => api.setCustomMenuValue(...commands[ids[i]], ...v),
        save: () => api.commitCustomMenu(3),
        pacing: () => api.backgroundDelay(),
        read: async (single) => {
          await dispatch(
            updateV3MenuData(
              dev,
              single === undefined ? undefined : ids[single],
            ),
          );
          const result = dispatch((_, get) => getSelectedCustomMenuData(get()));
          return ids.flatMap((id, i) =>
            result ? (result[id] as number[]).slice(0, i === 3 ? 2 : 1) : [],
          );
        },
        finish(ok) {
          release();
          endEdit.current = undefined;
          current.current = null;
          p.flushLights.current = null;
          sync(false);
          fail(!ok);
          set(null);
          say(ok ? '' : '灯光同步未确认，请重新读取后再调整');
          const next = leave.current;
          leave.current = null;
          next?.(ok);
          if (!ok) window.dispatchEvent(new Event('kp-retry'));
        },
      });
      p.flushLights.current = (next, failed) => {
        leave.current = (ok) => (ok ? next() : failed?.());
        current.current?.flush();
      };
    }
    latest.current = v;
    set(v);
    current.current.replace(v);
  };
  const read = () =>
    run(async () => {
      if (!dev || current.current) throw Error('请等待灯光同步完成');
      await dispatch(updateV3MenuData(dev));
      if (
        !valid(
          dispatch((_, get) =>
            lighting(getSelectedCustomMenuData(get()), commands),
          ),
        )
      )
        throw Error('读取失败，请唤醒键盘后重试');
      set(null);
      fail(false);
      return '';
    });
  // Read the initial snapshot before starting foreground checks.
  useEffect(() => {
    if (!visible || !dev) return;
    const timer = setTimeout(() => {
      if (
        !live.current.busy &&
        !halt.current &&
        active() &&
        !p.flushLights.current &&
        !current.current
      )
        void read();
    }, 0);
    return () => clearTimeout(timer);
  }, [visible, dev?.path]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const wake = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (
          live.current.visible &&
          active() &&
          !p.flushLights.current &&
          !live.current.busy
        )
          void read();
      }, 1500);
    };
    window.addEventListener('kp-wake', wake);
    return () => {
      window.removeEventListener('kp-wake', wake);
      clearTimeout(timer);
    };
  }, [p.busy, dev?.path]);
  const [editingPreset, setEditingPreset] = useState(false);
  const clearPreview = React.useCallback(() => previewScene(null), []);
  useLightWatch(
    p,
    visible &&
      ready &&
      !failed &&
      !syncing &&
      !p.busy &&
      !p.hubOpen &&
      !editingPreset &&
      program === undefined,
    clearPreview,
  );
  const defaults = (k: number) => [
    bright || 6,
    6,
    speed,
    [0, 248, 10, 187, 125, 12, 30, 50, 147, 214, hue, hue][k],
    k >= 10 ? sat : 220,
  ];
  function launch(k: number, v: number[]) {
    if (
      !api ||
      !active() ||
      p.session.occupied() ||
      !valid(v) ||
      current.current ||
      halt.current
    )
      return;
    params.current = v;
    selectProgram(k);
    p.setPlaying(programs[k]);
    set(v);
    say('');
    let next: (() => void) | undefined;
    let onFailure: (() => void) | undefined;
    halt.current = dynamic(
      k,
      actual,
      api,
      active,
      (v) => {
        if (live.current.visible && !document.hidden) renderFrame(v);
      },
      (error) => {
        halt.current = null;
        p.flushLights.current = null;
        p.setPlaying('');
        selectProgram(undefined);
        renderFrame(null);
        set(null);
        say(error);
        if (error.includes('重新读取')) {
          fail(true);
          onFailure?.();
          return;
        }
        next?.();
      },
      () => params.current,
      p.session.occupied,
    );
    p.flushLights.current = (fn, failed) => {
      next = fn;
      onFailure = failed;
      halt.current?.();
    };
  }
  function select(s: Scene) {
    previewScene(null);
    if (failed || p.busy) return;
    const go = () =>
      s.program === undefined ? apply(s.v) : launch(s.program, s.v);
    if (halt.current) {
      p.flushLights.current?.(go);
    } else go();
  }
  const shown = hover ?? frame ?? values;
  const reactive = keyTriggered(shown[1]);
  const interactive = !!shown[0] && (reactive || [16, 18].includes(shown[1]));
  if (!visible) return null;
  if (!ready)
    return (
      <section className="surface">
        {readState === 'loading' || (readState === 'unverified' && !message) ? (
          <span role="status">正在读取灯光…</span>
        ) : (
          <>
            <h2>未读取到完整的灯光参数</h2>
            <button disabled={p.busy} onClick={read}>
              重新读取
            </button>
            {message}
          </>
        )}
      </section>
    );
  return (
    <>
      <div className="lightLayout" data-suspended={background || undefined}>
        <section
          className="surface lightBoard"
          ref={previewPanel}
          tabIndex={-1}
          aria-label="灯光预览"
        >
          <div className="row">
            <b>
              {hover
                ? '预览 · ' + (previewName || effects[hover[1]])
                : reactive
                  ? effects[shown[1]] + ' · 按键或点击预览'
                  : '模拟预览'}
            </b>
            {supportsLightKeys(dev) && !stream && (
              <LightShortcuts p={p} syncing={syncing} />
            )}
            {stream && (
              <button className="end" onClick={() => halt.current?.()}>
                停止 · {stream}
              </button>
            )}
          </div>
          <Board
            p={p}
            previewMode={interactive && !background ? shown[1] : 0}
            speed={shown[2]}
            paint={(i) =>
              paint(
                shown,
                p.geometry[i].x + p.geometry[i].w / 2,
                p.geometry[i].y,
                i,
              )
            }
          />
        </section>
        <section className="surface lightTools">
          <div className="row">
            <b>{stream || effects[mode]}</b>
            <Palette
              v={values}
              apply={apply}
              disabled={p.busy || failed || program === 11 || !mode}
            />
            <button
              className="end powerSwitch"
              role="switch"
              aria-label="主灯模式"
              title="切换主灯模式，实体总开关和主灯开关状态无法读取"
              aria-checked={!!mode}
              disabled={p.busy || failed}
              onClick={() =>
                select({
                  name: '',
                  v: [
                    mode ? bright : bright || 5,
                    mode ? 0 : lastMode.current,
                    speed,
                    hue,
                    sat,
                  ],
                })
              }
            >
              <i />
            </button>
          </div>
          {[0, 2, 3, 4].map((i, j) => {
            const name = ['亮度', '速度', '色相', '饱和度'][j],
              max = [9, 4, 255, 255][j];
            return (
              <div className="lightParam" key={i}>
                <label htmlFor={'led' + i}>
                  {name}
                  <b className="end">
                    {i === 3
                      ? Math.round((hue * 360) / 255) + '°'
                      : i === 4
                        ? Math.round((sat * 100) / 255) + '%'
                        : values[i] + ' / ' + max}
                  </b>
                </label>
                <input
                  type="range"
                  id={'led' + i}
                  onPointerDown={() => previewScene(null)}
                  onPointerUp={() => {
                    // Only pointer gestures return focus. Tab and arrows retain native range behavior.
                    previewPanel.current?.focus({preventScroll: true});
                  }}
                  min={0}
                  max={max}
                  aria-label={name}
                  disabled={
                    p.busy ||
                    failed ||
                    (program === 11 && i !== 0) ||
                    (program === 10 && i === 2) ||
                    (!mode && i !== 0)
                  }
                  value={values[i]}
                  style={{
                    background:
                      i === 3
                        ? 'linear-gradient(90deg,#ff4151,#ffea35,#26e681,#26dcff,#4554ff,#eb42fa,#ff4151)'
                        : i === 4
                          ? `linear-gradient(90deg,#b8bdc7,hsl(${(hue * 360) / 255} 100% 55%))`
                          : `linear-gradient(90deg,var(--accent) ${(values[i] * 100) / max}%,var(--line) 0)`,
                  }}
                  onChange={(e) => update(i, +e.target.value)}
                />
              </div>
            );
          })}
        </section>
      </div>
      <SceneShelf
        v={values}
        program={program}
        disabled={p.busy || failed || syncing}
        apply={select}
        hover={hoverScene}
        onEditing={setEditingPreset}
        feedback={
          <>
            <small className="end" role="status">
              {message}
            </small>
            <button disabled={p.busy || syncing || !!stream} onClick={read}>
              重新读取
            </button>
          </>
        }
      >
        {(triggered: boolean) => (
          <div className="effectGrid">
            {[...effects.slice(1), ...programs].map((name, index) => {
              const id = index + 1,
                k = id - 19,
                software = k >= 0;
              if (triggerTab(id, software ? k : undefined) !== triggered)
                return null;
              const scene: Scene = {
                name,
                v: software ? defaults(k) : [bright || 5, id, speed, hue, sat],
                program: software ? k : undefined,
              };
              return (
                <button
                  key={id}
                  data-mode={software ? undefined : id}
                  data-program={software ? k : undefined}
                  className={software ? 'programCard' : ''}
                  aria-pressed={
                    software ? program === k : !stream && mode === id
                  }
                  title={
                    software
                      ? '软件灯效 · ' + descriptions[k] + ' · 退出软件后停止'
                      : name
                  }
                  disabled={p.busy || failed || (software && syncing)}
                  onMouseEnter={() => hoverScene(scene)}
                  onMouseLeave={() => previewScene(null)}
                  onClick={() => {
                    if (software && program === k) {
                      previewScene(null);
                      halt.current?.();
                    } else select(scene);
                  }}
                >
                  {software &&
                  ((previewName === name && hover) || (program === k && frame))
                    ? glyph(id, (previewName === name ? hover : frame)!)
                    : glyphs[id]}
                  {name}
                  {software && (
                    <svg
                      className="desktopMark"
                      viewBox="0 0 16 16"
                      aria-label="软件灯效"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                    >
                      <rect x="1.5" y="2.5" width="13" height="9" rx="1.5" />
                      <path d="M8 12v2m-3 0h6" />
                    </svg>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </SceneShelf>
    </>
  );
}
