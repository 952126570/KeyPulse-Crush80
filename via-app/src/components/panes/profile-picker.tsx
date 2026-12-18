import React, {useRef, useState} from 'react';
import {restoreScope} from '../../device/key-safety';
import {library, Layout, Profile} from './key-profiles';
export function ProfilePicker({
  db,
  splits,
  transfer,
  current,
  prepare,
  load,
  disabled,
  staged,
  layer,
  position,
  keyName,
}: {
  splits: number;
  db: ReturnType<typeof library>;
  transfer?: {from: string; open: () => void};
  current: () => Layout;
  prepare: () => Promise<boolean>;
  load: (layout: Layout, review?: boolean, mask?: number) => number;
  layer: number;
  position: number;
  keyName: string;
  disabled: boolean;
  staged: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, type] = useState(''),
    [message, say] = useState(''),
    [profiles, show] = useState<Profile[]>([]),
    [auto, history] = useState<Profile[]>([]);
  function refresh() {
    show([]);
    history([]);
    show(db.read());
    const recent = db.read(true),
      first = db.baseline();
    history(
      first &&
        !recent.some(
          (p) =>
            p.time === first.time &&
            JSON.stringify(p.layout) === JSON.stringify(first.layout),
        )
        ? [...recent, first]
        : recent,
    );
  }
  function run(fn: () => void) {
    try {
      say('');
      fn();
    } catch (e) {
      say(
        e instanceof Error && e.constructor === Error
          ? e.message
          : '无法访问本地方案',
      );
    }
  }
  function row(item: Profile, automatic: boolean) {
    function checkCurrent() {
      const list = automatic ? [...db.read(true), db.baseline()] : db.read();
      if (!list.some((p) => p && JSON.stringify(p) === JSON.stringify(item)))
        throw Error('方案已变化，请重新打开');
    }
    function restore(index?: number) {
      run(() => {
        checkCurrent();
        const before = current();
        const next = restoreScope(before, item.layout, layer, index);
        if (next[layer].every((v, i) => v === before[layer][i])) {
          say('所选范围与当前键位相同');
          return;
        }
        dialog.current?.close();
        load(next, true);
      });
    }
    return (
      <div
        className="row"
        key={(automatic ? 'a' : 'p') + item.name + item.time}
      >
        <div>
          <b>{item.name}</b>
          <small>{new Date(item.time).toLocaleString('zh-CN')}</small>
        </div>
        <>
          <button className="end outline" onClick={() => restore(position)}>
            恢复此键
          </button>
          <button className="outline" onClick={() => restore()}>
            恢复本层
          </button>
        </>
        <button
          className="outline"
          onClick={() =>
            run(() => {
              checkCurrent();
              if (staged && !confirm('替换当前待应用的更改？')) return;
              const count = load(item.layout, false, item.splits);
              if (
                count ||
                staged ||
                (item.splits !== undefined && item.splits !== splits)
              )
                dialog.current?.close();
              else say('与当前键位相同');
            })
          }
        >
          {automatic ? '载入全部' : '载入'}
        </button>
        {!automatic && (
          <button
            onClick={() =>
              run(() => {
                if (confirm('删除「' + item.name + '」？')) {
                  db.remove(item.name, item);
                  refresh();
                }
              })
            }
          >
            删除
          </button>
        )}
      </div>
    );
  }
  return (
    <>
      <button
        className="end outline profileOpen"
        disabled={disabled}
        onClick={async () => {
          if (!(await prepare())) return;
          dialog.current?.showModal();
          run(refresh);
        }}
      >
        键位方案
      </button>
      <dialog className="profileDialog" ref={dialog}>
        <div className="row">
          <h2>键位方案</h2>
          <button className="end" onClick={() => dialog.current?.close()}>
            关闭
          </button>
        </div>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => {
              db.save(name, current(), false, splits);
              type('');
              refresh();
              say('已保存到此电脑');
            });
          }}
        >
          <input
            aria-label="方案名称"
            maxLength={24}
            placeholder="方案名称"
            value={name}
            onChange={(e) => type(e.target.value)}
          />
          <button className="primary" type="submit" disabled={!name.trim()}>
            {staged ? '保存含待应用的键位' : '保存当前键位'}
          </button>
        </form>
        {transfer && (
          <button
            className="transferOpen"
            disabled={disabled || staged}
            title={staged ? '请先处理待应用的键位' : undefined}
            onClick={() => {
              dialog.current?.close();
              transfer.open();
            }}
          >
            从 {transfer.from} 复用配置
          </button>
        )}
        <small role="status">{message}</small>
        <div className="reviewList">
          {profiles.map((p) => row(p, false))}
          {auto.length > 0 && (
            <h3>
              写入前的键位 · L{layer} · {keyName}
            </h3>
          )}
          {auto.map((p) => row(p, true))}
        </div>
      </dialog>
    </>
  );
}
