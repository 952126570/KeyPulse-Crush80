import {preferences} from '../../library/preferences';
import {ManagePresets} from './lighting-library';
import React, {useEffect, useRef, useState} from 'react';
import {desktop} from '../../platform/desktop';
import {
  inventory,
  serialize,
  parseLibrary,
  preview,
  commitImport,
  type Group,
  type Plan,
} from '../../library/archive';
import {encryptLibrary, decryptLibrary, maxFile} from '../../library/crypto';

const describe = (err: unknown) =>
  typeof err === 'string'
    ? err
    : err instanceof Error && err.constructor === Error
      ? err.message
      : '本地资料不可用，请检查存储空间或文件权限';
function readLibrary() {
  try {
    return inventory();
  } catch {
    return {groups: [], damaged: ['本地存储']};
  }
}
export function LibraryPanel() {
  const box = useRef<HTMLDialogElement>(null),
    picker = useRef<HTMLInputElement>(null);
  const [local, refresh] = useState(readLibrary);
  const [page, setPage] = useState<'export' | 'open' | 'preview'>('export');
  const [file, setFile] = useState<File>();
  const [plan, setPlan] = useState<Plan[]>([]);
  const [selected, choose] = useState<string[]>([]);
  const [busy, wait] = useState(false),
    [error, warn] = useState(''),
    [notice, say] = useState('');
  const [password, setPassword] = useState(''),
    [confirm, repeat] = useState('');
  const {unavailable, recovery} = React.useSyncExternalStore(
    preferences.subscribe,
    preferences.get,
  );
  const total = local.groups.reduce((sum, g) => sum + g.items.length, 0);
  const chosen = plan.filter((p) => selected.includes(p.key));
  const count = chosen.reduce((sum, p) => sum + p.added, 0);
  useEffect(() => {
    const reload = () => refresh(readLibrary());
    window.addEventListener('kp-library', reload);
    window.addEventListener('kp-rules', reload);
    window.addEventListener('kp-presets', reload);
    window.addEventListener('storage', reload);
    return () => {
      window.removeEventListener('kp-library', reload);
      window.removeEventListener('kp-rules', reload);
      window.removeEventListener('kp-presets', reload);
      window.removeEventListener('storage', reload);
    };
  }, []);
  function clear() {
    setPassword('');
    repeat('');
    warn('');
    setPlan([]);
    setFile(undefined);
    choose([]);
  }
  function start(input?: File) {
    clear();
    say('');
    if (input && input.size > maxFile) {
      say('资料包过大，请选择不超过 6 MB 的文件');
      return;
    }
    const current = readLibrary();
    refresh(current);
    if (input) {
      setFile(input);
      setPage('open');
    } else {
      choose(current.groups.map((g) => g.key));
      setPage('export');
    }
    box.current?.showModal();
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    wait(true);
    warn('');
    try {
      if (page === 'export') {
        if (!desktop?.saveExport) throw Error('请使用 KeyPulse 桌面版导出');
        if (password !== confirm) throw Error('两次密码不一致');
        const groups = local.groups.filter((g) => selected.includes(g.key));
        const data = await encryptLibrary(serialize(groups), password);
        if (!box.current?.open) return;
        if (!(await desktop.saveExport('library', data))) return;
        say(
          `已加密导出 ${groups.reduce((sum, g) => sum + g.items.length, 0)} 项资料`,
        );
      } else if (page === 'open' && file) {
        const parsed = parseLibrary(
          await decryptLibrary(await file.text(), password),
        );
        if (!box.current?.open) return;
        const next = preview(parsed);
        setPassword('');
        setFile(undefined);
        setPlan(next);
        choose(next.filter((p) => p.added).map((p) => p.key));
        setPage('preview');
        return;
      } else if (page === 'preview') {
        commitImport(chosen);
        refresh(readLibrary());
        window.dispatchEvent(new Event('kp-library'));
        say(
          `已导入 ${count} 项到本机${chosen.some((p) => p.key === 'kp.rules') ? '，新联动已暂停' : ''}`,
        );
      }
      box.current?.close();
    } catch (err) {
      if (page === 'preview') {
        preferences.checkImport();
        window.dispatchEvent(new Event('kp-library'));
      }
      warn(describe(err));
    } finally {
      wait(false);
    }
  }
  function toggle(key: string, disabled = false) {
    return (
      <input
        type="checkbox"
        disabled={busy || disabled}
        checked={selected.includes(key)}
        onChange={(e) =>
          choose(
            e.target.checked
              ? [...selected, key]
              : selected.filter((k) => k !== key),
          )
        }
      />
    );
  }
  function exportRow(g: Group) {
    return (
      <label className="row" key={g.key}>
        {toggle(g.key)}
        {g.label}
        <b className="end">{g.items.length} 项</b>
      </label>
    );
  }
  return (
    <section className="surface libraryPanel">
      <div className="row">
        <h2>本地资料</h2>
        <span className="count">{total} 项</span>
        <ManagePresets />
        <button
          type="button"
          className="outline"
          data-library="export"
          disabled={!total || busy}
          onClick={() => start()}
        >
          加密导出
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || unavailable || recovery === 'failed'}
          onClick={() => picker.current?.click()}
        >
          导入资料包
        </button>
        <input
          type="file"
          aria-label="选择资料包"
          ref={picker}
          hidden
          accept=".keypulse"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) start(f);
          }}
        />
      </div>
      {notice && <p role="status">{notice}</p>}
      {unavailable && <p role="alert">暂时无法读取本地资料，请重试存储。</p>}
      {recovery && (
        <p role="status">
          {recovery === 'restored'
            ? '已撤销上次未完成的导入。'
            : '无法核对上次导入，请重试恢复后再修改资料。'}
          {recovery === 'failed' && (
            <button
              className="outline"
              disabled={busy}
              onClick={() => {
                preferences.refresh();
                window.dispatchEvent(new Event('kp-library'));
              }}
            >
              重试恢复
            </button>
          )}
        </p>
      )}
      {!unavailable && !!local.damaged.length && (
        <p role="alert">无法导出异常数据 · {local.damaged.join('、')}</p>
      )}
      <dialog
        className="libraryDialog"
        ref={box}
        onClose={clear}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
        aria-labelledby="libraryTitle"
      >
        <form onSubmit={submit}>
          <h2 id="libraryTitle">
            {page === 'export'
              ? '加密导出'
              : page === 'open'
                ? '打开资料包'
                : '确认导入'}
          </h2>
          {page === 'export' && (
            <>
              <div className="reviewList">{local.groups.map(exportRow)}</div>
              <p>快照可能包含宏。请记住密码，遗失后无法找回。</p>
            </>
          )}
          {page === 'open' && <p className="fileName">{file?.name}</p>}
          {page === 'preview' ? (
            <>
              <p>仅合并到本机。保留已有资料，新联动默认暂停。</p>
              <div className="reviewList">
                {plan.map((p) => (
                  <div className="planGroup" key={p.key}>
                    <label className="row">
                      {toggle(p.key, !p.added)}
                      {p.label}
                      <b className="end">新增 {p.added} 项</b>
                    </label>
                    {!!(p.skipped + p.renamed + p.conflicts + p.full) && (
                      <p>
                        {[
                          p.skipped && `重复 ${p.skipped} 项`,
                          p.renamed && `改名 ${p.renamed} 项`,
                          p.conflicts && `保留本机规则 ${p.conflicts} 项`,
                          p.full && `快照已满，跳过 ${p.full} 项`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    {!!p.names.length && (
                      <details>
                        <summary>查看新增项目</summary>
                        <ul>
                          {p.names.map((name, i) => (
                            <li key={i}>{name}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
              <label>
                资料包密码
                <input
                  type="password"
                  autoComplete="off"
                  placeholder="至少 8 个字符"
                  maxLength={128}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={busy}
                />
              </label>
              {page === 'export' && (
                <label>
                  确认密码
                  <input
                    type="password"
                    autoComplete="off"
                    maxLength={128}
                    value={confirm}
                    onChange={(e) => repeat(e.target.value)}
                    disabled={busy}
                  />
                </label>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="row actions">
            <button
              className="end outline"
              type="button"
              disabled={busy}
              onClick={() => box.current?.close()}
            >
              {page === 'preview' && !count ? '关闭' : '取消'}
            </button>
            <button
              className="primary"
              type="submit"
              disabled={
                busy ||
                (page === 'preview'
                  ? !count
                  : password.length < 8 ||
                    (page === 'export' && (!selected.length || !confirm)))
              }
            >
              {busy
                ? '正在处理…'
                : page === 'export'
                  ? '选择保存位置'
                  : page === 'open'
                    ? '解密并预览'
                    : `导入 ${count} 项`}
            </button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
