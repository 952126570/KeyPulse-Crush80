import React from 'react';
import {
  getSelectedKeyboardAPI,
  getSelectedConnectedDevice,
} from 'src/store/devicesSlice';
import {getSelectedDefinition} from 'src/store/definitionsSlice';
import {useAppSelector} from 'src/store/hooks';
import {TestKeyState} from 'src/types/types';
import {useMatrixTest} from 'src/utils/use-matrix-test';
import {mapEvtToKeycode} from 'src/utils/key-event';
import {comboSide} from './studio-edits';
export function KeyLocator({
  positions,
  finish,
}: {
  positions: number[];
  finish: (i?: number, error?: string) => void;
}) {
  const api = useAppSelector(getSelectedKeyboardAPI),
    dev = useAppSelector(getSelectedConnectedDevice),
    def = useAppSelector(getSelectedDefinition);
  const ref = React.useRef<HTMLDialogElement>(null);
  const [states] = useMatrixTest(
    true,
    api || undefined,
    dev || undefined,
    def || undefined,
    () => finish(undefined, '矩阵读取失败'),
  );
  React.useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    const close = () => finish();
    const timer = window.setTimeout(close, 12000);
    window.addEventListener('blur', close);
    window.addEventListener('kp-close-open', close);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('blur', close);
      window.removeEventListener('kp-close-open', close);
      dialog.close();
    };
  }, []);
  React.useEffect(() => {
    const i = positions.findIndex(
      (pos) => states[pos] === TestKeyState.KeyDown,
    );
    if (i >= 0) finish(i);
  }, [states]);
  return (
    <dialog
      className="locateDialog"
      ref={ref}
      onCancel={() => finish()}
      aria-label="定位按键"
    >
      <div className="row">
        <b>请按下要定位的键</b>
        <button className="outline" onClick={() => finish()}>
          取消
        </button>
      </div>
    </dialog>
  );
}
export function RecordCombo({
  accept,
  disabled,
}: {
  accept: (code: string, mask: number, right: boolean) => void;
  disabled: boolean;
}) {
  const [active, toggle] = React.useState(false),
    [error, warn] = React.useState('');
  React.useLayoutEffect(() => {
    if (!active || disabled) {
      if (disabled) toggle(false);
      return;
    }
    const held = new Set<string>();
    const stop = () => toggle(false);
    const capture = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat || e.isComposing) return;
      if (e.type === 'keyup') {
        held.delete(e.code);
        return;
      }
      if (e.code === 'Escape') {
        stop();
        return;
      }
      if (/^(Control|Shift|Alt|Meta)(Left|Right)$/.test(e.code)) {
        held.add(e.code);
        return;
      }
      const code = mapEvtToKeycode(e);
      try {
        if (!code || e.getModifierState('AltGraph'))
          throw Error('无法录入该组合，请手动选择');
        const mask =
          Number(e.ctrlKey) +
          2 * Number(e.shiftKey) +
          4 * Number(e.altKey) +
          8 * Number(e.metaKey);
        accept(code.slice(3), mask, comboSide([...held]));
      } catch (err) {
        warn((err as Error).message);
      }
      stop();
    };
    window.addEventListener('keydown', capture, true);
    window.addEventListener('keyup', capture, true);
    window.addEventListener('blur', stop);
    window.addEventListener('kp-close-open', stop);
    return () => {
      window.removeEventListener('keydown', capture, true);
      window.removeEventListener('keyup', capture, true);
      window.removeEventListener('blur', stop);
      window.removeEventListener('kp-close-open', stop);
    };
  }, [active, disabled]);
  return (
    <div className="row comboCapture">
      <button
        disabled={disabled}
        className="outline"
        aria-pressed={active}
        onBlur={() => toggle(false)}
        onClick={() => {
          warn('');
          toggle(!active);
        }}
      >
        {active ? '请按组合键 · Esc 取消' : '录入组合键'}
      </button>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
