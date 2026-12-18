import React, {useLayoutEffect, useMemo, useRef, useState} from 'react';
import {
  anyKeycodeToString,
  decodeAdvanced,
  hexKey,
  modifiers,
  parseKeycode,
  wrapModifiers,
} from '../../utils/advanced-keys';
import {
  bindingError,
  macroIndex,
  systemKeyWarning,
  BindingLimits,
} from '../../device/key-safety';
import {RecordCombo} from './key-capture';
import {mainLight} from '../../device/light-actions';
import './advanced-key-dialog.css';

const modes = ['组合键', '层操作', '点按 / 长按', '键码输入'] as const;
const layerActions = {
  MO: '按住切层',
  TG: '开关层',
  TO: '切换到层',
  DF: '设为默认层',
  OSL: '单次切层',
  TT: '点按切换 / 按住切层',
};
const modLabels = ['Ctrl', 'Shift', 'Alt', 'Win'];
const shortKey = (s: string) => s.replace(/^KC_/, '');
type Props = {
  current: number;
  position: string;
  keys: Record<string, number>;
  reverse: Record<number, string>;
  limits: BindingLimits;
  busy: boolean;
  macroStatus: string;
  readSlots?: () => void;
  custom: string[];
  lightKeys: boolean;
  onExit: () => void;
  onConfirm: (value: number) => void;
};
export function AdvancedKeyDialog({
  current,
  position,
  keys,
  reverse,
  limits,
  busy,
  macroStatus,
  readSlots,
  custom,
  lightKeys,
  onExit,
  onConfirm,
}: Props) {
  const box = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = box.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const initial = anyKeycodeToString(current, keys, reverse);
  const decoded = decodeAdvanced(current, keys, reverse);
  const layerAction =
    decoded && decoded.action in layerActions
      ? (decoded.action as keyof typeof layerActions)
      : undefined;
  const dual = decoded?.action === 'LT' || decoded?.action === 'MT';
  const [mode, setMode] = useState<(typeof modes)[number]>(
    layerAction
      ? '层操作'
      : dual
        ? '点按 / 长按'
        : decoded?.action === 'combo' ||
            (current <= 255 && initial.startsWith('KC_'))
          ? '组合键'
          : '键码输入',
  );
  const [main, setMain] = useState(
    shortKey(
      decoded?.main ??
        (current <= 255 && initial.startsWith('KC_') ? initial : 'KC_A'),
    ),
  );
  const [action, setAction] = useState(layerAction ?? 'MO');
  const [target, setTarget] = useState(
    layerAction || decoded?.action === 'LT'
      ? decoded!.index
      : Math.min(1, limits.layers - 1),
  );
  const [hold, setHold] = useState(
    decoded?.action === 'MT' ? '修饰键' : '键盘层',
  );
  const [mask, setMask] = useState((decoded?.mask ?? 0) & 15);
  const [right, setRight] = useState(!!((decoded?.mask ?? 0) & 16));
  const [raw, setRaw] = useState(initial);
  const mainCodes = useMemo(
    () =>
      Object.keys(keys)
        .filter((s) => s.startsWith('KC_') && keys[s] <= 255)
        .map(shortKey),
    [keys],
  );
  const codes = useMemo(
    () => [
      ...Object.keys(keys).filter(
        (s) => !s.startsWith('_') && !systemKeyWarning(keys[s], keys),
      ),
      ...custom.map((_, i) => `CUSTOM(${i})`),
      ...Array.from({length: limits.macros ?? 0}, (_, i) => `MACRO(${i})`),
      ...Object.keys(layerActions).flatMap((s) =>
        Array.from({length: limits.layers}, (_, i) => `${s}(${i})`),
      ),
      'LCTL(KC_A)',
      'MT(MOD_LCTL,KC_ESC)',
      'LT(1,KC_SPC)',
      'OSM(MOD_LSFT)',
      'LM(1,MOD_LCTL)',
    ],
    [keys, custom, limits.macros, limits.layers],
  );
  const names = modifiers(mask | (right ? 16 : 0));
  const key = 'KC_' + shortKey(main.trim().toUpperCase());
  const visual =
    mode === '组合键'
      ? wrapModifiers(names, key)
      : mode === '层操作'
        ? `${action}(${target})`
        : hold === '键盘层'
          ? `LT(${target},${key})`
          : `MT(${names.map((s) => 'MOD_' + s).join(' | ')},${key})`;
  const manual = mode === '键码输入';
  const input = manual ? raw : visual;
  const parsed =
    !manual && mode !== '层操作' && !mainCodes.includes(shortKey(key))
      ? {error: '请选择有效的基础键'}
      : parseKeycode(input, keys);
  const n = parsed.value;
  const needsSlots =
    n !== undefined &&
    macroIndex(n, keys) !== undefined &&
    limits.macros === undefined;
  const issue =
    n === undefined
      ? !manual && mode === '点按 / 长按' && hold === '修饰键' && !mask
        ? '请选择长按修饰键'
        : parsed.error
      : needsSlots
        ? macroStatus
        : bindingError(n, keys, limits);
  const canonical = n === undefined ? '' : anyKeycodeToString(n, keys, reverse);
  const warning =
    n === undefined
      ? undefined
      : (systemKeyWarning(n, keys) ??
        (canonical.startsWith('0x')
          ? '原始键码，无法确认实际功能'
          : undefined));
  const chord =
    (right && mask ? '右侧 ' : '') +
    modLabels.filter((_, i) => mask & (1 << i)).join(' + ');
  const preview =
    n === undefined
      ? ''
      : manual
        ? ((lightKeys ? mainLight(n)?.name : undefined) ??
          custom[n - keys._QK_KB] ??
          canonical)
        : mode === '组合键'
          ? [chord, shortKey(key)].filter(Boolean).join(' + ')
          : mode === '层操作'
            ? layerActions[action] + ' L' + target
            : '点按 ' +
              shortKey(key) +
              ' · 长按 ' +
              (hold === '键盘层' ? 'L' + target : chord);
  const showMain = mode === '组合键' || mode === '点按 / 长按';
  const showMods =
    mode === '组合键' || (mode === '点按 / 长按' && hold === '修饰键');
  const showLayer =
    mode === '层操作' || (mode === '点按 / 长按' && hold === '键盘层');
  const changeMode = (next: (typeof modes)[number]) => {
    if (next === mode) return;
    if (next === '键码输入') setRaw(visual);
    if (manual && n !== undefined && !issue) {
      const binding = decodeAdvanced(n, keys, reverse);
      if (binding?.main) setMain(shortKey(binding.main));
      if (n <= 255 && canonical.startsWith('KC_')) {
        setMain(shortKey(canonical));
        setMask(0);
      }
      if (binding?.mask) {
        setMask(binding.mask & 15);
        setRight(!!(binding.mask & 16));
      }
      if (binding && binding.action in layerActions) {
        setAction(binding.action as keyof typeof layerActions);
        setTarget(binding.index);
      }
      if (binding?.action === 'MT') setHold('修饰键');
      if (binding?.action === 'LT') {
        setHold('键盘层');
        setTarget(binding.index);
      }
    }
    setMode(next);
  };
  return (
    <dialog
      ref={box}
      className="bindingDialog"
      aria-labelledby="binding-title"
      onCancel={(e) => {
        e.preventDefault();
        onExit();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onKeyUp={(e) => e.stopPropagation()}
    >
      <div className="row">
        <h2 id="binding-title">高级改键</h2>
        <b className="end">{position}</b>
      </div>
      <nav aria-label="改键方式">
        {modes.map((m) => (
          <button
            key={m}
            aria-pressed={mode === m}
            className={mode === m ? 'on' : ''}
            onClick={() => changeMode(m)}
          >
            {m}
          </button>
        ))}
      </nav>
      {mode === '组合键' && (
        <RecordCombo
          disabled={busy}
          accept={(code, m, r) => {
            setMain(code);
            setMask(m);
            setRight(r);
          }}
        />
      )}
      <div className="bindingFields">
        {manual && (
          <label>
            键码
            <input
              aria-label="键码"
              list="binding-codes"
              autoComplete="off"
              spellCheck={false}
              placeholder="如 LCTL(KC_A) 或 0x0104"
              value={raw}
              onFocus={(e) => e.target.select()}
              onChange={(e) => setRaw(e.target.value)}
              aria-invalid={!!issue}
            />
            <datalist id="binding-codes">
              {codes.map((s) => (
                <option key={s} value={s}>
                  {s.startsWith('CUSTOM(')
                    ? custom[Number(s.slice(7, -1))]
                    : lightKeys
                      ? mainLight(keys[s])?.name
                      : ''}
                </option>
              ))}
            </datalist>
          </label>
        )}
        {showMain && (
          <label>
            {mode === '组合键' ? '主键' : '点按'}
            <input
              aria-label="主键"
              list="binding-main"
              autoComplete="off"
              spellCheck={false}
              value={main}
              placeholder="搜索键名，如 A、ESC、F1"
              onFocus={(e) => e.target.select()}
              onChange={(e) => setMain(e.target.value)}
            />
            <datalist id="binding-main">
              {mainCodes.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </label>
        )}
        {mode === '层操作' && (
          <label>
            操作
            <select
              aria-label="层操作"
              value={action}
              onChange={(e) =>
                setAction(e.target.value as keyof typeof layerActions)
              }
            >
              {Object.entries(layerActions).map(([k, v]) => (
                <option key={k} value={k}>
                  {v} · {k}
                </option>
              ))}
            </select>
          </label>
        )}
        {mode === '点按 / 长按' && (
          <div className="row">
            <span>长按</span>
            {['键盘层', '修饰键'].map((s) => (
              <button
                key={s}
                aria-pressed={hold === s}
                onClick={() => setHold(s)}
              >
                {s}
              </button>
            ))}
          </div>
        )}
        {showMods && (
          <div className="row bindingMods">
            <select
              aria-label="修饰键方向"
              value={right ? '右侧' : '左侧'}
              onChange={(e) => setRight(e.target.value === '右侧')}
            >
              <option>左侧</option>
              <option>右侧</option>
            </select>
            {modLabels.map((s, i) => (
              <button
                key={s}
                aria-pressed={!!(mask & (1 << i))}
                onClick={() => setMask(mask ^ (1 << i))}
              >
                {s}
              </button>
            ))}
          </div>
        )}
        {showLayer && (
          <div className="row bindingLayers">
            <span>目标层</span>
            {Array.from(
              {length: Math.min(limits.layers, mode === '层操作' ? 32 : 16)},
              (_, i) => (
                <button
                  key={i}
                  aria-pressed={target === i}
                  onClick={() => setTarget(i)}
                >
                  L{i}
                </button>
              ),
            )}
          </div>
        )}
      </div>
      <div className="bindingResult" aria-live="polite">
        {issue ? (
          <div className="row" role="alert">
            {issue}
            {needsSlots && readSlots && (
              <button className="end" disabled={busy} onClick={readSlots}>
                读取宏槽位
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="row">
              <code>{initial}</code>
              <span>→</span>
              <strong title={canonical}>{preview}</strong>
              <code className="end">{hexKey(n!)}</code>
            </div>
            {warning && <div role="alert">{warning}</div>}
          </>
        )}
      </div>
      <div className="row">
        <button onClick={onExit}>取消</button>
        <button
          className="primary end"
          disabled={busy || !!issue || n === undefined || n === current}
          onClick={() => {
            if (!issue && n !== undefined && !busy) onConfirm(n);
          }}
        >
          加入更改
        </button>
      </div>
    </dialog>
  );
}
