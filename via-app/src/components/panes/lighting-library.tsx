import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {
  changeShelf,
  readShelf,
  sameScene,
  type LightingKey,
  type Presets,
  type Rules,
} from '../../library/lighting-store';
import type {Scene} from './scenes';
import {PresetGlyph} from './light-glyph';
import {programs} from './programs';
import {effects} from './studio-context';
import './lighting-library.css';

const channel = (key: LightingKey) =>
  key === 'kp.mine' ? 'kp-presets' : 'kp-rules';
export function useShelf<K extends LightingKey>(key: K) {
  const [state, set] = useState(() => readShelf(key));
  useEffect(() => {
    const refresh = () => {
      const next = readShelf(key);
      set((previous) =>
        previous.source === next.source && previous.issue === next.issue
          ? previous
          : next,
      );
    };
    const external = (e: StorageEvent) => {
      if (e.key === null || e.key === key) refresh();
    };
    window.addEventListener('storage', external);
    window.addEventListener(channel(key), refresh);
    window.addEventListener('kp-library', refresh);
    return () => {
      window.removeEventListener('storage', external);
      window.removeEventListener(channel(key), refresh);
      window.removeEventListener('kp-library', refresh);
    };
  }, [key]);
  return state;
}
export function saveLocal(
  book: Presets | Rules,
  apply: () => void,
  warn: (s: string) => void,
) {
  try {
    apply();
    warn('');
    return true;
  } catch (err) {
    warn(
      err instanceof Error && err.constructor === Error
        ? err.message
        : '保存失败，请检查本地存储空间',
    );
    return false;
  } finally {
    // Also refresh after a conflict or an unconfirmed write. Editors keep their original baseline.
    window.dispatchEvent(new Event(channel(book.key)));
  }
}
export function Modal({
  title,
  close,
  children,
  kind,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
  kind: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      className={'lightingDialog ' + kind}
      aria-label={title}
      ref={ref}
      onClose={(e) => {
        e.stopPropagation();
        close();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="row">
        <h2>{title}</h2>
        <button
          type="button"
          className="end"
          aria-label="关闭"
          onClick={() => ref.current?.close()}
        >
          ×
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function ShelfNotice({book}: {book: Presets | Rules}) {
  const [repair, open] = useState<Presets | Rules>();
  const [error, warn] = useState('');
  const rules = book.key === 'kp.rules';
  const group = rules ? '联动规则' : '灯光预设';
  const clear = () => {
    open(undefined);
    warn('');
  };
  const {issue, skipped} = book;
  if (!issue && !repair) return null;
  const retry = issue === 'unavailable';
  return (
    <>
      {issue && (
        <div className="row shelfNotice" role="alert">
          <span>
            {group} ·{' '}
            {retry
              ? '无法读取'
              : issue === 'overflow'
                ? '超出上限，请先删除多余项目'
                : issue === 'invalid'
                  ? '列表损坏'
                  : `${skipped} 项异常或重复`}
            {rules ? '，联动已暂停' : ''}
          </span>
          {issue !== 'overflow' && (
            <button
              className="end outline"
              onClick={() =>
                retry
                  ? window.dispatchEvent(new Event(channel(book.key)))
                  : open(book)
              }
            >
              {retry ? '重试' : '查看并清理'}
            </button>
          )}
        </div>
      )}
      {repair && (
        <Modal title={'清理' + group + '？'} close={clear} kind="repairShelf">
          <p>
            {repair.issue === 'invalid'
              ? `无法解析列表。确认后会清空本机的全部${group}，无法撤销。`
              : `保留 ${repair.items.length} 项，移除 ${repair.skipped} 项异常或重复记录。重复时保留第一条有效记录。`}
          </p>
          {rules && !!repair.items.length && (
            <p>保留的规则将全部暂停，需手动启用。</p>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="row actions">
            <button className="end" onClick={clear}>
              取消
            </button>
            <button
              className="danger"
              onClick={() => {
                if (
                  saveLocal(
                    repair,
                    () => {
                      changeShelf(repair, {kind: 'repair'});
                    },
                    warn,
                  )
                )
                  clear();
              }}
            >
              确认清理
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
export function SceneInfo({scene}: {scene: Scene}) {
  const [brightness, mode, speed] = scene.v;
  return (
    <div className="sceneInfo">
      <PresetGlyph scene={scene} />
      <span>
        {scene.program === undefined ? effects[mode] : programs[scene.program]}
      </span>
      <span>亮度 {brightness}</span>
      <span>速度 {speed}</span>
    </div>
  );
}
export type EditPreset = {book: Presets; index?: number; current?: Scene};
export function PresetDialog({
  task,
  close,
}: {
  task: EditPreset;
  close: (saved?: boolean) => void;
}) {
  const {book, index, current} = task;
  const old = index === undefined ? undefined : book.items[index];
  const [name, type] = useState(old?.name ?? '');
  const [error, warn] = useState('');
  const [remove, ask] = useState(false);
  const [replace, toggle] = useState(false);
  const scene = old && !replace ? old : current!;
  const changed =
    current && old && !sameScene(old, {...current, name: old.name});
  const duplicate = book.items.some(
    (s, i) => i !== index && s.name === name.trim(),
  );
  const unavailable = !!book.issue;
  const status = error || (duplicate ? '预设名称已存在' : '');
  return (
    <Modal
      title={remove ? '删除预设？' : old ? '编辑预设' : '保存预设'}
      kind="presetEdit"
      close={() => close()}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (remove) return;
          if (
            saveLocal(
              book,
              () =>
                changeShelf(book, {
                  kind: 'save',
                  index,
                  scene: {...scene, name: name.trim()},
                }),
              warn,
            )
          )
            close(true);
        }}
      >
        {remove ? (
          <p>删除「{old?.name}」后无法撤销。已有联动保留原灯效。</p>
        ) : (
          <>
            <label>
              预设名称
              <input
                aria-label="预设名称"
                maxLength={16}
                autoFocus
                disabled={unavailable}
                value={name}
                onChange={(e) => {
                  type(e.target.value);
                  warn('');
                }}
              />
            </label>
            {changed && (
              <label className="row replacePreset">
                <input
                  type="checkbox"
                  checked={replace}
                  onChange={(e) => toggle(e.target.checked)}
                />
                用当前灯效替换
              </label>
            )}
            <SceneInfo scene={scene} />
            {old && <p>已有联动保留原灯效，可在设置中重新选择。</p>}
          </>
        )}
        {status && <p role="alert">{status}</p>}
        <div className="row actions">
          {old && !remove && (
            <button
              className="danger"
              type="button"
              onClick={() => {
                warn('');
                ask(true);
              }}
            >
              删除
            </button>
          )}
          <button
            className="end"
            type="button"
            onClick={() => (remove ? ask(false) : close())}
          >
            {remove ? '返回' : '取消'}
          </button>
          {remove ? (
            <button
              key="remove"
              className="danger"
              type="button"
              onClick={() => {
                if (
                  saveLocal(
                    book,
                    () => changeShelf(book, {kind: 'remove', index: index!}),
                    warn,
                  )
                )
                  close(true);
              }}
            >
              确认删除
            </button>
          ) : (
            <button
              key="save"
              type="submit"
              className="primary"
              disabled={
                unavailable ||
                !name.trim() ||
                duplicate ||
                (!!old && !replace && name.trim() === old.name)
              }
            >
              {replace ? '确认替换' : '保存'}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
export function ShelfPages({
  current,
  last,
  show,
}: {
  current: number;
  last: number;
  show: (page: number) => void;
}) {
  if (last < 1) return null;
  return (
    <div className="row presetPages">
      <button
        className="end"
        disabled={!current}
        onClick={() => show(current - 1)}
      >
        上一页
      </button>
      {current + 1} / {last + 1}
      <button disabled={current === last} onClick={() => show(current + 1)}>
        下一页
      </button>
    </div>
  );
}
export function ManagePresets() {
  const book = useShelf('kp.mine');
  const [open, show] = useState(false),
    [task, edit] = useState<EditPreset>();
  const [query, search] = useState('');
  const canEdit = !book.issue || book.issue === 'overflow';
  const [page, showPage] = useState(0);
  const matches = React.useMemo(() => {
    const term = query.trim().toLowerCase();
    return open
      ? book.items
          .map((scene, index) => ({scene, index}))
          .filter(({scene}) => scene.name.toLowerCase().includes(term))
      : [];
  }, [open, book, query]);
  const size = 12,
    last = Math.max(0, Math.ceil(matches.length / size) - 1),
    current = Math.min(page, last);
  return (
    <>
      <button
        className="outline managePresets"
        onClick={() => {
          search('');
          showPage(0);
          show(true);
        }}
      >
        管理预设
      </button>
      {open && (
        <Modal
          title="灯光预设"
          kind="manageLighting"
          close={() => {
            show(false);
            edit(undefined);
          }}
        >
          <ShelfNotice book={book} />
          {(book.items.length > 8 || query) && (
            <input
              type="search"
              aria-label="搜索预设"
              placeholder="搜索预设"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                showPage(0);
              }}
            />
          )}
          {!matches.length && !book.issue && (
            <p>{query ? '没有匹配的预设' : '暂无预设'}</p>
          )}
          {!!matches.length && (
            <div className="reviewList" key={current}>
              {matches
                .slice(current * size, (current + 1) * size)
                .map(({scene, index}) => (
                  <div className="row" key={scene.name}>
                    <div>
                      <b>{scene.name}</b>
                      <SceneInfo scene={scene} />
                    </div>
                    <button
                      className="end outline"
                      disabled={!canEdit}
                      onClick={() => edit({book, index})}
                    >
                      编辑
                    </button>
                  </div>
                ))}
            </div>
          )}
          <ShelfPages current={current} last={last} show={showPage} />
          {task && <PresetDialog task={task} close={() => edit(undefined)} />}
        </Modal>
      )}
    </>
  );
}
