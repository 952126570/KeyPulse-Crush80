import React, {useRef, useState} from 'react';
import {ensureLayers, getSelectedRawLayers} from 'src/store/keymapSlice';
import {useAppDispatch, useAppSelector} from 'src/store/hooks';
import {actions} from './key-profiles';
import {indexHardwareBindings} from '../../device/light-bindings';
import {mainLights} from '../../device/light-actions';
import type {Props} from './studio-context';

export function LightShortcuts({p, syncing}: {p: Props; syncing: boolean}) {
  return <Shortcuts p={p} syncing={syncing} lighting />;
}
export function DeviceShortcuts({p}: {p: Props}) {
  return <Shortcuts p={p} syncing={false} lighting={false} />;
}
function Shortcuts({
  p,
  syncing,
  lighting,
}: {
  p: Props;
  syncing: boolean;
  lighting: boolean;
}) {
  const label = lighting ? '灯光快捷键' : '硬件快捷键';
  const dialog = useRef<HTMLDialogElement>(null);
  const dispatch = useAppDispatch();
  const layers = useAppSelector(getSelectedRawLayers);
  const [status, setStatus] = useState<string>();
  const bindings = React.useMemo(
    () =>
      status === ''
        ? indexHardwareBindings(layers, p.geometry, p.printed)
        : new Map<number, string[]>(),
    [status, layers, p.geometry, p.printed],
  );
  function row(code: number, label: string) {
    const keys = bindings.get(code);
    return (
      <div className="row" key={code}>
        {label}
        <span className="end">
          {keys?.length
            ? keys.map((key, i) => <kbd key={i}>{key}</kbd>)
            : '未绑定'}
        </span>
      </div>
    );
  }
  const assigned = mainLights.filter(({n}) => bindings.has(n));
  async function open() {
    const release = p.session.begin('read');
    if (!release) return;
    dialog.current?.showModal();
    setStatus('正在读取键位…');
    try {
      await dispatch(ensureLayers(p.session.active));
      if (dialog.current?.open && p.session.active()) setStatus('');
    } catch {
      if (dialog.current?.open && p.session.active())
        setStatus('键位读取失败，请关闭后重试');
    } finally {
      release();
    }
  }
  return (
    <>
      <button className="end" disabled={p.busy || syncing} onClick={open}>
        {label}
      </button>
      <dialog
        onClose={() => setStatus(undefined)}
        ref={dialog}
        className="lightShortcuts"
        aria-label={label}
      >
        <div className="row">
          <b>{label}</b>
          <button
            className="end"
            aria-label="关闭快捷键"
            onClick={() => dialog.current?.close()}
          >
            ×
          </button>
        </div>
        {status === undefined ? null : status ? (
          <p role="status">{status}</p>
        ) : !lighting ? (
          <>
            <section>
              <h3>键盘功能</h3>
              {[15, 13, 5, 6].map((i) => row(0x7f00 + i, actions[i][0]))}
            </section>
            <section>
              <h3>连接切换</h3>
              {[4, 0, 1, 2, 3].map((i) => row(0x7f00 + i, actions[i][0]))}
            </section>
          </>
        ) : (
          <>
            <section>
              <h3>主灯</h3>
              {row(0x7f0e, '全灯总开关')}
              {assigned.map(({n, name}) => row(n, name))}
            </section>
            {['侧边灯条', '标志灯'].map((title, group) => {
              const base = group ? 0x7f07 : 0x7f0a;
              return (
                <section key={title}>
                  <h3>{title}</h3>
                  {row(base + 2, '开关')}
                  {row(base, '切换模式')}
                  {row(base + 1, '切换颜色')}
                </section>
              );
            })}
          </>
        )}
      </dialog>
    </>
  );
}
