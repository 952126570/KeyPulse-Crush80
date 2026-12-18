import React, {useMemo, useRef, useState} from 'react';
import {
  editRange,
  editStep,
  macroKey,
  macroSteps,
  type StepAction,
} from '../../device/macro-plan';
import {useAppSelector} from 'src/store/hooks';
import {getBasicKeyToByte} from 'src/store/definitionsSlice';
import './macro-editor.css';
import {usePointerDrop} from './use-pointer-drop';

type Frame = {text: string; index: number; anchor: number};
const frame = (text: string, index = -1) => ({text, index, anchor: index});
export function useMacroEditor(
  initial: string,
  say: (message: string) => void,
  capacity: number,
) {
  const [current, update] = useState(() => frame(initial));
  const history = useRef<{undo: Frame[]; redo: Frame[]}>({undo: [], redo: []});
  const {undo, redo} = history.current;
  const {text, index, anchor} = current;
  const [clip, copy] = useState<string[]>([]);
  const start = Math.min(index, anchor),
    end = Math.max(index, anchor),
    many = end > start;
  const range = (action: 'copy' | 'paste' | 'remove') => {
    try {
      if (action === 'copy') {
        if (start >= 0) copy(steps.slice(start, end + 1).map((s) => s.raw));
        return;
      }
      if (action === 'remove') {
        if (start >= 0) set(editRange(steps, start, end + 1));
        return;
      }
      const at = end < 0 ? steps.length : end + 1;
      if (clip.length) set(editRange(steps, at, at, clip));
    } catch (error) {
      say((error as Error).message);
    }
  };
  const steps = useMemo(() => macroSteps(text), [text]);
  const [ms, delay] = useState(100);
  React.useLayoutEffect(() => {
    const step = steps[index];
    if (step?.kind === 'delay' && /^\{\s*\d{1,4}\s*\}$/.test(step.raw))
      delay(Number(step.raw.slice(1, -1)));
  }, [steps, index]);
  function load(value: string) {
    history.current = {undo: [], redo: []};
    update(frame(value));
    say('');
  }
  function set(value: string, selected = -1) {
    if (text === value) return true;
    if (value.length > 32 * capacity) {
      say('输入过长，已保留原草稿');
      return false;
    }
    undo.push(current);
    if (undo.length > 60) undo.shift();
    redo.length = 0;
    update(frame(value, selected));
    say('');
    return true;
  }
  function select(i: number, extend = false) {
    if (extend && anchor >= 0) {
      update({text, index: i, anchor});
      return;
    }
    update(frame(text, index === i ? -1 : i));
  }
  function travel(back: boolean) {
    const next = (back ? undo : redo).pop();
    if (!next) return;
    (back ? redo : undo).push(current);
    say('');
    update(next);
  }
  function change(action: StepAction, value = '', source = index) {
    try {
      const next = editStep(steps, source, action, value);
      set(next.text, next.index);
    } catch (e) {
      say(e instanceof Error ? e.message : '无法调整步骤');
    }
  }
  return {
    text,
    index,
    steps,
    ms,
    delay,
    select,
    load,
    set,
    travel,
    change,
    start,
    end,
    many,
    range,
    clip: clip.length,
    canUndo: !!undo.length,
    canRedo: !!redo.length,
  };
}

type Editor = ReturnType<typeof useMacroEditor>;
export function MacroTimeline({
  editor,
  disabled,
  recording,
  events,
  delaySupported,
}: {
  editor: Editor;
  disabled: boolean;
  recording: boolean;
  events: number;
  delaySupported: boolean;
}) {
  const {steps, index, select, change, ms, delay} = editor;
  const {basicKeyToByte: keys} = useAppSelector(getBasicKeyToByte);
  const choices = useMemo(
    () =>
      Object.keys(keys)
        .filter((code) => macroKey(code, keys))
        .map((code) => code.slice(3)),
    [keys],
  );
  const [key, setKey] = useState('');
  const code = 'KC_' + key.trim().toUpperCase().replace(/^KC_/, '');
  const selected = steps[index];
  const isDelay = !editor.many && selected?.kind === 'delay';
  const wait = steps.reduce(
    (sum, s) =>
      s.kind === 'delay' && /^\{\s*\d{1,4}\s*\}$/.test(s.raw)
        ? sum + Number(s.raw.slice(1, -1))
        : sum,
    0,
  );
  const blocked = disabled || recording;
  const drag = usePointerDrop<number>(
    '.sequence button:enabled',
    !blocked && !editor.many,
    (i, to) => change('move', String(to), i),
  );
  const strip = useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const el = strip.current?.querySelector<HTMLElement>('[aria-pressed=true]');
    if (el && strip.current) {
      const area = strip.current;
      const y =
        el.getBoundingClientRect().top - area.getBoundingClientRect().top;
      if (y < 0 || y + el.offsetHeight > area.clientHeight)
        area.scrollTop += y - 8;
    }
  }, [steps, index]);
  return (
    <>
      <div className="row macroActions">
        <b>动作序列</b>
        <span>
          {steps.length} 步{wait > 0 ? ` · 等待 ${wait} ms` : ''}
        </span>
        <button
          className="end"
          disabled={blocked || !editor.canUndo}
          onClick={() => editor.travel(true)}
        >
          撤销
        </button>
        <button
          disabled={blocked || !editor.canRedo}
          onClick={() => editor.travel(false)}
        >
          重做
        </button>
      </div>
      <div className="sequence" ref={strip}>
        {recording ? (
          <b>正在录制 · {events} 个事件</b>
        ) : steps.length ? (
          steps.map((step, i) => (
            <button
              key={i}
              aria-pressed={i >= editor.start && i <= editor.end}
              data-index={i}
              onPointerDown={drag(i)}
              data-kind={step.kind}
              title={step.raw + ' · Shift 单击连续多选'}
              disabled={disabled}
              onClick={(e) => select(i, e.shiftKey)}
            >
              <span>{i + 1}</span>
              {step.label}
            </button>
          ))
        ) : (
          <span>尚未添加动作</span>
        )}
      </div>
      <div className="row macroActions macroOrder">
        <button
          disabled={blocked || editor.many || index < 1}
          onClick={() => change('left')}
        >
          前移
        </button>
        <button
          disabled={
            blocked || editor.many || index < 0 || index === steps.length - 1
          }
          onClick={() => change('right')}
        >
          后移
        </button>
        <button
          disabled={blocked || !selected || editor.many}
          onClick={() => change('copy')}
        >
          复制一步
        </button>
        <button
          disabled={blocked || !selected}
          onClick={() => editor.range('copy')}
        >
          复制{editor.many ? ' ' + (editor.end - editor.start + 1) + ' 步' : ''}
        </button>
        {!!editor.clip && (
          <button disabled={blocked} onClick={() => editor.range('paste')}>
            粘贴 {editor.clip} 步
          </button>
        )}
        <button
          disabled={blocked || !selected}
          onClick={() =>
            editor.many ? editor.range('remove') : change('remove')
          }
        >
          删除
        </button>
        <button
          className="end"
          disabled={blocked || !selected}
          onClick={() => select(index)}
        >
          取消选择
        </button>
      </div>
      <div className="row macroInsert">
        <label>
          <input
            aria-label="插入按键"
            placeholder="键名，如 A"
            autoComplete="off"
            list="macro-key-list"
            disabled={blocked}
            onFocus={(e) => e.target.select()}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <datalist id="macro-key-list">
            {choices.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </label>
        <button
          className="outline"
          disabled={blocked || !macroKey(code, keys)}
          onClick={() => change('insert', `{${code}}`)}
        >
          插入按键
        </button>
        {delaySupported && (
          <>
            <label>
              <input
                type="number"
                min="1"
                max="9999"
                aria-label="间隔毫秒"
                value={ms || ''}
                disabled={blocked}
                onChange={(e) => delay(+e.target.value)}
              />
              ms
            </label>
            <button
              className="outline"
              disabled={blocked || ms < 1 || ms > 9999 || !Number.isInteger(ms)}
              onClick={() => change(isDelay ? 'replace' : 'insert', `{${ms}}`)}
            >
              {isDelay ? '修改间隔' : '插入间隔'}
            </button>
          </>
        )}
      </div>
    </>
  );
}
