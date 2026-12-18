import React, {useState, useMemo, useEffect} from 'react';
import {desktop} from '../../platform/desktop';
import {readShelf} from '../../library/lighting-store';
import {readSnapshots} from '../../library/snapshot';
import {local} from '../../library/local';
import {
  linkBook,
  localProfiles,
  resolveLink,
  validApp,
  type RequestProfile,
} from '../../library/profile-hub';
import {library, layoutKey} from './key-profiles';
import {Modal} from './lighting-library';
import {effects} from './studio-context';
import {PresetGlyph} from './light-glyph';
import './profile-hub.css';
const tabs = ['整机方案', '键位方案', '硬件灯光', '应用关联'];
export function ProfileHub({
  id,
  protocol,
  count,
  size,
  disabled,
  blocked,
  open,
  close,
  preview,
  manage,
}: {
  id: number;
  protocol: number;
  count: number;
  size: number;
  disabled: boolean;
  blocked: () => boolean;
  open: boolean;
  close: (next: boolean) => void;
  preview: (profile: RequestProfile) => void;
  manage: () => void;
}) {
  const [revision, refresh] = useState(0),
    [tab, choose] = useState(0),
    [error, warn] = useState(''),
    [exe, type] = useState(''),
    [token, pick] = useState(''),
    [front, focus] = useState('');
  const book = useMemo(() => linkBook(id, protocol), [id, protocol]);
  const links = useMemo(() => book.read(), [book, revision, open]);
  const archive = useMemo(
    () =>
      open || links.items.length
        ? readSnapshots(id, local)
        : {source: undefined, items: [], damaged: false},
    [id, revision, open, links],
  );
  const rows = useMemo(
    () => localProfiles(archive, protocol),
    [archive, protocol],
  );
  const linked = links.items.filter((l) => resolveLink(rows, l.target));
  const active = !!linked.length && !archive.damaged;
  const suggested = active
    ? resolveLink(rows, linked.find((l) => l.exe === front)?.target)
    : undefined;
  const reload = () => refresh((v) => v + 1);
  useEffect(() => {
    window.addEventListener('storage', reload);
    window.addEventListener('kp-library', reload);
    window.addEventListener('kp-profiles', reload);
    return () => {
      window.removeEventListener('storage', reload);
      window.removeEventListener('kp-library', reload);
      window.removeEventListener('kp-profiles', reload);
    };
  }, []);
  useEffect(() => {
    if (!active) {
      focus('');
      return;
    }
    const off = desktop?.foreground((name) => {
      if (name !== 'keypulse.exe') focus(name);
    });
    const pause = desktop?.onPause?.(() => focus(''));
    return () => {
      off?.();
      pause?.();
    };
  }, [active]);
  useEffect(() => {
    if (open) {
      choose(0);
      warn('');
      pick('');
      type('');
    }
  }, [open]);
  const layouts = useMemo(() => {
    if (!open || tab !== 1) return;
    try {
      const key = layoutKey(id, protocol, count, size),
        source = local.getItem(key);
      return {
        items: library(id, protocol, count, size).read(),
        current: () => local.getItem(key) === source,
      };
    } catch {
      return;
    }
  }, [open, tab, revision, id, protocol, count, size]);
  const lights = useMemo(
    () => (open && tab === 2 ? readShelf('kp.mine') : undefined),
    [open, tab, revision],
  );
  const scenes = lights?.items.filter((x) => x.program === undefined) ?? [];
  const [query, filter] = useState('');
  const match = (s: string) =>
    s.toLowerCase().includes(query.trim().toLowerCase());
  const frozen = disabled || blocked();
  const current = () =>
    archive.source !== undefined &&
    readSnapshots(id, local).source === archive.source;
  function inspect(item: RequestProfile) {
    if (frozen || blocked()) return;
    try {
      if (!item.current()) throw Error();
      close(false);
      preview(item);
    } catch {
      warn('来源已变化，请重新打开');
    }
  }
  function link(name: string, target?: string) {
    try {
      if (target && (!current() || !resolveLink(rows, target)))
        throw Error('请选择可用的整机方案');
      book.change(links, name, target);
      reload();
      type('');
      pick('');
      warn('');
    } catch (e) {
      warn(
        e instanceof Error && !(e instanceof DOMException)
          ? e.message
          : '本机关联保存失败',
      );
    }
  }
  const app = exe.trim().toLowerCase();
  const duplicate = links.items.some((x) => x.exe === app);
  useEffect(() => filter(''), [tab, open]);
  return (
    <>
      <button
        className={'profileHubButton' + (suggested ? ' recommended' : '')}
        title={suggested ? front + ' · ' + suggested.name : '快捷切换方案'}
        disabled={disabled}
        onClick={() => close(true)}
      >
        {suggested ? '推荐 · ' + (suggested.title || front) : '切换方案'}{' '}
        <span aria-hidden="true">⌄</span>
      </button>
      {open && (
        <Modal kind="profileHub" title="切换方案" close={() => close(false)}>
          <nav>
            {tabs.map((name, i) => (
              <button
                key={name}
                aria-pressed={i === tab}
                className={i === tab ? 'on' : ''}
                onClick={() => {
                  choose(i);
                  warn('');
                }}
              >
                {name}
              </button>
            ))}
          </nav>
          {tab !== 3 && (
            <input
              type="search"
              aria-label="查找方案"
              value={query}
              placeholder="查找方案"
              onChange={(e) => filter(e.target.value)}
            />
          )}
          {tab === 0 && archive.damaged && (
            <p role="alert">本地快照读取不完整，请在配置备份中核对</p>
          )}
          {tab === 1 && !layouts && <p role="alert">键位方案无法读取</p>}
          {tab === 2 && lights?.issue && <p role="alert">请在灯光页检查预设</p>}
          {tab !== 3 && (
            <div className="hubRows">
              {tab === 0 &&
                [...rows]
                  .sort(
                    (a, b) => Number(b === suggested) - Number(a === suggested),
                  )
                  .filter((r) => match(r.name))
                  .map((r) => (
                    <div className="row" key={r.index}>
                      <div>
                        <b>{r.title || r.time}</b>
                        {r === suggested ? (
                          <em>{front} 推荐</em>
                        ) : (
                          r.pinned && <em>置顶</em>
                        )}
                        <div>
                          {r.title ? r.time + ' · ' : ''}
                          {r.data.layers.length} 层 ·{' '}
                          {r.data.macros?.filter(Boolean).length ?? 0} 个宏{' '}
                          {r.data.lighting
                            ? ' · ' + effects[r.data.lighting[1]]
                            : ''}
                        </div>
                      </div>
                      <button
                        className="outline end"
                        disabled={frozen}
                        onClick={() =>
                          inspect({
                            kind: 'snapshot',
                            name: r.name,
                            raw: r.raw,
                            current,
                          })
                        }
                      >
                        查看差异
                      </button>
                    </div>
                  ))}
              {tab === 1 &&
                layouts?.items.map(
                  (r, i) =>
                    match(r.name) && (
                      <div className="row" key={i}>
                        <div>
                          <b>{r.name}</b>
                          <div>
                            {r.layout.length} 层 ·{' '}
                            {new Date(r.time).toLocaleString('zh-CN')}
                          </div>
                        </div>
                        <button
                          className="outline end"
                          disabled={frozen}
                          onClick={() =>
                            inspect({
                              kind: 'layout',
                              name: r.name,
                              layout: r.layout,
                              splits: r.splits,
                              current: layouts.current,
                            })
                          }
                        >
                          查看差异
                        </button>
                      </div>
                    ),
                )}
              {tab === 2 &&
                scenes
                  .filter((r) => match(r.name))
                  .map((r) => (
                    <div className="row" key={r.name}>
                      <PresetGlyph scene={r} />
                      <div>
                        <b>{r.name}</b>
                        <div>
                          {effects[r.v[1]]} · 亮度 {r.v[0]} / 9
                        </div>
                      </div>
                      <button
                        className="outline end"
                        disabled={frozen || !!lights?.issue}
                        onClick={() =>
                          inspect({
                            kind: 'light',
                            name: r.name,
                            lighting: r.v,
                            current: () =>
                              local.getItem('kp.mine') === lights?.source,
                          })
                        }
                      >
                        查看差异
                      </button>
                    </div>
                  ))}
            </div>
          )}
          {tab === 3 && (
            <>
              <form
                className="linkForm"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!duplicate && validApp(app) && token) link(app, token);
                }}
              >
                <input
                  aria-label="应用文件名"
                  placeholder="应用名，如 code.exe"
                  maxLength={255}
                  value={exe}
                  onChange={(e) => type(e.target.value)}
                />
                <select
                  value={token}
                  onChange={(e) => pick(e.target.value)}
                  aria-label="关联整机方案"
                >
                  <option value="">选择整机方案</option>
                  {rows.map((r) => (
                    <option
                      key={r.index}
                      value={r.token}
                      disabled={!resolveLink(rows, r.token)}
                    >
                      {r.name}
                    </option>
                  ))}
                </select>
                <button
                  className="primary"
                  disabled={
                    disabled ||
                    duplicate ||
                    !validApp(app) ||
                    !token ||
                    archive.damaged ||
                    links.source === undefined
                  }
                >
                  关联
                </button>
              </form>
              <p>
                {links.source === undefined
                  ? '关联记录无法读取'
                  : duplicate
                    ? '该应用已有方案，请先移除旧关联'
                    : !rows.length
                      ? '请先在配置备份保存整机快照'
                      : '切换到关联应用时推荐方案，确认后才会写入键盘。'}
              </p>
              <div className="hubLinks">
                {links.items.map((r) => (
                  <div className="row" key={r.exe}>
                    <div>
                      <b>{r.exe}</b>
                      <div>
                        {resolveLink(rows, r.target)?.name ?? '方案已失效'}
                      </div>
                    </div>
                    <button
                      disabled={disabled}
                      className="end"
                      onClick={() => link(r.exe)}
                    >
                      移除
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="row hubFooter">
            {frozen && !disabled && <span>请先处理未保存的更改</span>}
            <button
              className="outline end"
              disabled={frozen}
              onClick={() => {
                close(false);
                manage();
              }}
            >
              管理配置
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
