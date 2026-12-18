import React, {useLayoutEffect, useRef, useState} from 'react';
import {effects} from './studio-context';
import {
  describeSnapshots,
  snapshotHistory,
  maxTitle,
  snapshotLimit,
  type snapshotList,
  validTitle,
  viaSnapshot,
  type SnapshotEdit,
  type SnapshotList,
} from '../../library/snapshot';
import './snapshot-shelf.css';
import {shareLayout, matchingSnapshot} from '../../library/profile-hub';

type Task = {kind: 'add' | 'repair'} | {kind: 'edit' | 'delete'; index: number};
function describeRows(archive: SnapshotList) {
  return describeSnapshots(archive).map(
    ({data: {layers, macros, lighting}, ...row}) => ({
      ...row,
      summary: [
        `${layers.length} 层`,
        macros && `${macros.filter(Boolean).length} 个宏`,
        lighting && effects[lighting[1]],
      ]
        .filter(Boolean)
        .join(' · '),
    }),
  );
}
function SnapshotDialog({
  task,
  archive,
  busy,
  close,
  apply,
  capture,
}: {
  task: Task;
  archive: SnapshotList;
  busy: boolean;
  close: () => void;
  apply: (edit: SnapshotEdit) => void;
  capture: () => string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const rows = React.useMemo(() => describeRows(archive), [archive]);
  const item = 'index' in task ? rows[task.index] : undefined;
  const [title, rename] = useState(item?.title ?? '');
  const [pinned, pin] = useState(item?.pinned ?? false);
  const [target, select] = useState('');
  const [error, warn] = useState('');
  const full = task.kind === 'add' && rows.length === snapshotLimit;
  const editing = task.kind === 'edit' || task.kind === 'add';
  const invalid = !!title.trim() && !validTitle(title.trim());
  const blocked = busy || invalid || (full && !target);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    if (editing) dialog.querySelector('input')?.select();
    else dialog.querySelector('button')?.focus();
  }, [editing]);
  function submit() {
    if (blocked) return;
    try {
      if (task.kind === 'add')
        apply({
          kind: 'add',
          raw: capture(),
          title,
          pinned,
          replace: full ? Number(target) : undefined,
        });
      else if (task.kind === 'edit')
        apply({kind: 'edit', index: task.index, title, pinned});
      else if (task.kind === 'delete')
        apply({kind: 'delete', index: task.index});
      else apply({kind: 'repair'});
      ref.current?.close();
    } catch (e) {
      warn(
        e instanceof Error && !(e instanceof DOMException)
          ? e.message
          : '无法保存，请检查本机存储',
      );
    }
  }
  return (
    <dialog
      ref={ref}
      className="snapshotDialog"
      aria-labelledby="snapshotHeading"
      onClose={close}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <h2 id="snapshotHeading">
          {
            {
              add: '保存本地快照',
              edit: '编辑快照',
              delete: '删除这份快照？',
              repair: '清除无法读取的记录？',
            }[task.kind]
          }
        </h2>
        {editing && (
          <>
            <input
              className="outline snapshotTitle"
              aria-label="快照名称"
              placeholder="快照名称，留空使用保存时间"
              maxLength={maxTitle}
              value={title}
              onChange={(e) => rename(e.target.value)}
            />
            <label>
              <input
                type="checkbox"
                checked={pinned}
                onChange={(e) => pin(e.target.checked)}
              />
              置顶并防止删除或替换
            </label>
            {full && (
              <>
                <select
                  aria-label="替换快照"
                  value={target}
                  onChange={(e) => select(e.target.value)}
                >
                  <option value="">已存满，请选择要替换的快照</option>
                  {rows
                    .filter((r) => !r.pinned)
                    .map((r) => (
                      <option key={r.index} value={r.index}>
                        {r.name}
                      </option>
                    ))}
                </select>
                {target && <p>将永久替换「{rows[Number(target)].name}」。</p>}
              </>
            )}
          </>
        )}
        {task.kind === 'delete' && <p>「{item!.name}」删除后无法恢复。</p>}
        {task.kind === 'repair' && (
          <p>
            {rows.length
              ? `保留能读取的 ${rows.length} 份快照。`
              : '没有能读取的快照，清理将清空本地快照列表。'}
            无法读取的记录会永久删除，恢复点不受影响。
          </p>
        )}
        {(invalid || error) && (
          <p role="alert">{invalid ? '请检查快照名称' : error}</p>
        )}
        <div className="row">
          <button type="button" onClick={() => ref.current?.close()}>
            取消
          </button>
          <button type="submit" className="primary end" disabled={blocked}>
            {full
              ? '确认替换'
              : task.kind === 'delete'
                ? '确认删除'
                : task.kind === 'repair'
                  ? '确认清理'
                  : '保存'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
export function SnapshotShelf({
  liveKey,
  protocol,
  db,
  busy,
  complete,
  capture,
  inspect,
  exportFile,
  onChange,
  children,
}: {
  liveKey: string;
  protocol: number;
  db: ReturnType<typeof snapshotList>;
  busy: boolean;
  complete: boolean;
  capture: () => string;
  inspect: (raw: string, name: string, current: () => boolean) => void;
  exportFile: (data: string) => void;
  onChange: () => void;
  children: React.ReactNode;
}) {
  const [archive, store] = useState(db.read);
  const [task, open] = useState<Task | null>(null);
  const rows = React.useMemo(
    () =>
      describeRows(archive).sort((a, b) => Number(b.pinned) - Number(a.pinned)),
    [archive],
  );
  const [timeline, setTimeline] = useState(false);
  const history = React.useMemo(
    () =>
      timeline && rows.length > 1
        ? snapshotHistory(archive).map(({data, delta, ...row}) => ({
            ...row,
            summary: delta,
          }))
        : null,
    [archive, timeline, rows.length],
  );
  const locked =
    rows.length === snapshotLimit && rows.every((row) => row.pinned);
  const unavailable = archive.source === undefined;
  const over = rows.length > snapshotLimit;
  return (
    <section className="surface snapshotShelf">
      <div className="row">
        <h2>本地快照</h2>
        <span className="snapshotCount">
          {rows.length} / {snapshotLimit}
        </span>
        {rows.length > 1 && (
          <button
            aria-pressed={!!history}
            className={history ? 'on' : ''}
            onClick={() => setTimeline(!timeline)}
          >
            {history ? '返回列表' : '变更时间线'}
          </button>
        )}
        <button
          className="primary end"
          disabled={busy || !complete || locked || over || archive.damaged}
          onClick={() => open({kind: 'add'})}
        >
          保存本地快照
        </button>
      </div>
      {archive.damaged && (
        <div className="row" role="alert">
          {unavailable
            ? '无法读取本地快照，请重新读取'
            : '部分快照无法读取，已暂停修改'}
          {!unavailable && (
            <button
              className="outline end"
              disabled={busy}
              onClick={() => open({kind: 'repair'})}
            >
              清理异常记录
            </button>
          )}
        </div>
      )}
      {locked && <p>快照已全部置顶，请先取消一份置顶再替换。</p>}
      {over && <p>快照超过上限，请先导出或整理。</p>}
      {children}
      {!rows.length && !archive.damaged && (
        <p className="snapshotEmpty">暂无本地快照</p>
      )}
      {history && (
        <div className="snapshotCount">按保存时间倒序，与上一份快照对比</div>
      )}
      {(history ?? rows).map((row) => (
        <div
          className="setting row snapshotRow"
          key={row.index}
          data-slot={row.index}
          role="group"
          aria-label={row.name}
        >
          <div className="snapshotInfo">
            <div>
              {liveKey && matchingSnapshot(row.raw, liveKey, protocol) && (
                <span className="currentMark">当前一致</span>
              )}
              {row.pinned && <span>置顶</span>}
              <b title={row.name}>{row.title || row.time}</b>
            </div>
            <div>
              {row.title && <time>{row.time}</time>}
              {row.summary}
            </div>
          </div>
          <div className="row end">
            <button
              className="outline"
              disabled={busy || !complete}
              onClick={() =>
                inspect(
                  row.raw,
                  '快照 · ' + row.name,
                  () => db.read().source === archive.source,
                )
              }
            >
              对比
            </button>
            <button
              disabled={busy}
              title="导出这份快照为 VIA 文件，宏内容将以明文保存"
              onClick={() => exportFile(viaSnapshot(row.raw))}
            >
              导出
            </button>
            <button
              disabled={busy}
              title="仅导出键位与硬件灯光，宏槽引用保留，不含宏内容和本机信息"
              onClick={() => exportFile(shareLayout(row.raw))}
            >
              分享无宏版
            </button>
            <button
              disabled={busy || archive.damaged}
              onClick={() => open({kind: 'edit', index: row.index})}
            >
              编辑
            </button>
            <button
              disabled={busy || archive.damaged || row.pinned}
              title={row.pinned ? '请先取消置顶' : undefined}
              onClick={() => open({kind: 'delete', index: row.index})}
            >
              删除
            </button>
          </div>
        </div>
      ))}
      {task && (
        <SnapshotDialog
          task={task}
          archive={archive}
          busy={busy || (task.kind === 'add' && !complete)}
          close={() => open(null)}
          capture={capture}
          apply={(action) => {
            const next = db.change(archive, action);
            open(null);
            store(next);
            onChange();
          }}
        />
      )}
    </section>
  );
}
