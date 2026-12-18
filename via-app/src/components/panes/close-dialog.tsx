import React, {useEffect, useRef, useState} from 'react';
import {desktop} from 'src/platform/desktop';
import type {Props} from './studio-context';
import './close-dialog.css';

function SymbolIcon({path}: {path: string}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}
const actions = [
  [
    'tray',
    '最小化到托盘',
    '在后台运行，保留当前操作',
    'M12 3v11m-4-4 4 4 4-4M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  ],
  [
    'exit',
    '退出应用',
    '停止软件灯效并关闭 KeyPulse',
    'M12 3v9M6.5 5.8a8.5 8.5 0 1 0 11 0',
  ],
] as const;

export function CloseDialog({flushLights}: Pick<Props, 'flushLights'>) {
  const box = useRef<HTMLDialogElement>(null);
  const remember = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const [working, setWorking] = useState(false);
  const [error, warn] = useState('');
  function show() {
    const dialog = box.current;
    if (!dialog || dialog.open) return;
    if (remember.current) remember.current.checked = false;
    warn('');
    window.dispatchEvent(new Event('kp-close-open'));
    dialog.showModal();
    dialog.querySelector<HTMLButtonElement>('[data-action="tray"]')?.focus();
  }
  async function choose(action: 'tray' | 'exit', save: boolean) {
    if (pending.current || !desktop?.resolveClose) return;
    pending.current = true;
    setWorking(true);
    warn('');
    try {
      if (action === 'exit' && flushLights.current) {
        const flush = flushLights.current;
        await new Promise<void>((ok, fail) =>
          flush(ok, () => fail('灯光同步未确认，请重新读取后再试')),
        );
      }
      if (!box.current) return;
      const done = await desktop.resolveClose(action, save);
      if (done) {
        box.current?.close();
        if (save) window.dispatchEvent(new Event('kp-close-changed'));
      }
    } catch (err) {
      show();
      warn(typeof err === 'string' ? err : '操作失败，请重试');
    } finally {
      pending.current = false;
      setWorking(false);
    }
  }
  useEffect(
    () =>
      desktop?.onClose?.((action) => {
        if (pending.current) return;
        if (action === 'exit') void choose('exit', false);
        else show();
      }),
    [],
  );
  return (
    <dialog
      ref={box}
      className="closeDialog"
      aria-labelledby="close-title"
      aria-busy={working}
      onKeyDown={(e) => e.stopPropagation()}
      onKeyUp={(e) => e.stopPropagation()}
      onCancel={(e) => {
        if (pending.current) e.preventDefault();
      }}
      onClick={(e) => {
        if (!pending.current && e.target === e.currentTarget) {
          const r = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            e.currentTarget.close();
        }
      }}
    >
      <div className="closeHeading">
        <h2 id="close-title">关闭 KeyPulse</h2>
        <button
          aria-label="取消关闭"
          disabled={working}
          onClick={() => box.current?.close()}
        >
          <SymbolIcon path="M6 6l12 12M6 18 18 6" />
        </button>
      </div>
      {actions.map(([action, title, description, path]) => (
        <button
          key={action}
          className="closeOption"
          data-action={action}
          disabled={working}
          onClick={() => void choose(action, !!remember.current?.checked)}
        >
          <span className="closeGlyph">
            <SymbolIcon path={path} />
          </span>
          <span>
            {title}
            <small>{description}</small>
          </span>
          <SymbolIcon path="m9 6 6 6-6 6" />
        </button>
      ))}
      <label>
        <input type="checkbox" ref={remember} disabled={working} />
        记住我的选择
      </label>
      {error && <div role="alert">{error}</div>}
    </dialog>
  );
}
