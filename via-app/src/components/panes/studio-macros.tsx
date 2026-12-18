import {switches, boardLayout, requiredMask, visibleMask} from './split-layout';
import {MacroTimeline, useMacroEditor} from './macro-editor';
import {MacroCapacityError} from '../../device/macro-plan';
import {
  macroStatus,
  unreadableMacro,
  macroJournal,
} from '../../device/macro-journal';
import {finishRecording} from '../../device/recording';
import {drafts} from '../../device/drafts';
import React, {useState, useEffect} from 'react';
import {useAppSelector} from 'src/store/hooks';
import {
  getMacroCount,
  getIsDelaySupported,
  getExpressions,
  getMacroBufferSize,
  saveMacros,
  restoreMacros,
  loadMacros,
  getIsMacroFeatureSupported,
} from 'src/store/macrosSlice';
import {preferences} from '../../library/preferences';
import {
  rawSequenceToOptimizedSequence,
  sequenceToExpression,
} from 'src/utils/macro-api/macro-api.common';
import {useKeycodeRecorder} from 'src/utils/use-keycode-recorder';
import {Props, useAction} from './studio-context';
import {useMacroCheck} from './use-macro-check';
import {getSelectedRawLayers} from 'src/store/keymapSlice';
import {
  getBasicKeyToByte,
  getSelectedDefinition,
} from 'src/store/definitionsSlice';
import {macroIndex} from '../../device/key-safety';
import {macroNames} from './studio-edits';
export function Macros(p: Props) {
  const {dev, dispatch, message, run, say, active} = useAction(p, 'macros');
  const list = useAppSelector(getExpressions),
    count = useAppSelector(getMacroCount),
    size = useAppSelector(getMacroBufferSize),
    prefs = React.useSyncExternalStore(preferences.subscribe, preferences.get);
  const [index, pick] = useState(0),
    [recording, record] = useState(false),
    [times, repeat] = useState(2);
  const layers = useAppSelector(getSelectedRawLayers),
    def = useAppSelector(getSelectedDefinition),
    {basicKeyToByte} = useAppSelector(getBasicKeyToByte);
  const labels = macroNames(dev?.vendorProductId ?? 0, dev?.protocol ?? 0);
  const [names, rename] = useState(() => labels.read());
  const layout = React.useMemo(
    () => boardLayout(visibleMask(p.geometry)),
    [p.geometry],
  );
  const bindings = React.useMemo(
    () =>
      layers.flatMap((l, layer) =>
        !def || !l.isLoaded
          ? []
          : switches.geometry.flatMap(({row, col}, i) =>
              macroIndex(
                l.keymap[row * def.matrix.cols + col],
                basicKeyToByte,
              ) === index
                ? [{layer, i}]
                : [],
            ),
      ),
    [layers, def, basicKeyToByte, index],
  );
  const editor = useMacroEditor(list[0] || '', say, size);
  const {text, set, load} = editor;
  const delaySupported = useAppSelector(getIsDelaySupported);
  const review = React.useRef<HTMLDialogElement>(null);
  const [sequence, reset] = useKeycodeRecorder(
    recording,
    delaySupported && prefs.delays,
  );
  React.useLayoutEffect(() => {
    if (p.hubOpen) record(false);
  }, [p.hubOpen]);
  const check = useMacroCheck();
  const supported = useAppSelector(getIsMacroFeatureSupported);
  const [attempt, retry] = useState(0);
  const status = React.useMemo(
    () => macroStatus(dev),
    [dev, p.busy, message, attempt, prefs],
  );
  const pending = status === 'pending';
  const recover = (restore: boolean) =>
    run(async () => {
      if (!dev) throw Error('设备已切换');
      const journal = macroJournal(dev);
      const original = journal.source();
      if (original === null) throw Error('未找到宏恢复点');
      if (
        !confirm(
          restore
            ? '请确认已连接原键盘。恢复会覆盖当前所有宏，确定继续？'
            : '保留键盘上当前的宏，并删除本机恢复点？',
        )
      )
        return '已取消';
      if (journal.source() !== original)
        throw Error('宏恢复记录已变化，请重新核对');
      if (restore) await dispatch(restoreMacros(dev));
      else {
        await dispatch(loadMacros(dev));
        const ok =
          active() && dispatch((_, get) => get().macros.status === 'supported');
        if (!ok) throw Error('未能读取完整宏区，已保留恢复点');
        journal.clear(original);
      }
      const current = dispatch((_, get) => getExpressions(get()));
      hold(drafts.macro.get(dev));
      pick(0);
      load(current[0] || '');
      reset([]);
      return restore ? '已恢复写入前的宏' : '已保留键盘当前的宏';
    });
  const [held, hold] = useState(() => drafts.macro.get(dev));
  const dirty = text !== (list[index] || '');
  const hasDraft = dirty || recording || sequence.length > 0;
  p.dirty.current = hasDraft;
  React.useLayoutEffect(() => {
    if (
      !dev ||
      pending ||
      held ||
      !supported ||
      !active() ||
      list.length !== count
    )
      return;
    drafts.macro.put(
      dev,
      dirty || sequence.length
        ? {
            index,
            text,
            before: list[index] || '',
            sequence,
          }
        : undefined,
    );
  }, [
    dev,
    active,
    pending,
    held,
    supported,
    dirty,
    text,
    index,
    list,
    count,
    sequence,
  ]);
  useEffect(() => {
    const stop = () => record(false);
    const onVisibility = () => {
      if (document.hidden) stop();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', stop);
    window.addEventListener('kp-close-open', stop);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', stop);
      window.removeEventListener('kp-close-open', stop);
    };
  }, []);
  const save = () =>
    run(async () => {
      if (!dev || list.length !== count) throw Error('未完整读取宏');
      const next = list.map((v, i) => (i === index ? text : v));
      check(next);
      if (sequence.length) throw Error('请先处理尚未追加的录制结果');
      await dispatch(saveMacros(dev, next));
      if (active())
        load(dispatch((_, get) => getExpressions(get())[index]) || '');
      return `已保存 M${index}`;
    });
  const recorded = () =>
    sequenceToExpression(
      rawSequenceToOptimizedSequence(finishRecording(sequence)),
    );
  const measure = (draft: string) =>
    check(list.map((value, i) => (i === index ? draft : value)));
  const {usage, issue} = React.useMemo(() => {
    try {
      return {usage: measure(text)};
    } catch (e) {
      return {
        usage: e instanceof MacroCapacityError ? e.used : undefined,
        issue: e instanceof Error ? e.message : '请检查宏格式',
      };
    }
  }, [text, list, index, check]);
  const appendRecording = () => {
    const add = recorded();
    if (text.endsWith('\\') && add.startsWith('{')) {
      say('反斜杠会转义录制动作，请先改用 {KC_BSLS}');
      return;
    }
    if (set(text + add)) reset([]);
  };
  const unavailable = status === 'unavailable';
  const retryButton = (
    <button
      className="outline retryJournal"
      disabled={p.busy || recording}
      onClick={() => {
        say('');
        retry((n) => n + 1);
      }}
    >
      重新读取
    </button>
  );
  if (unavailable && (!supported || held))
    return (
      <section className="surface featureRead">
        <span role="alert">{unreadableMacro}</span>
        {retryButton}
      </section>
    );
  if (pending)
    return (
      <section className="surface macroRecovery">
        <h2>上次宏写入未确认</h2>
        <p>请连接原键盘。同型号、同连接方式的键盘共用恢复点。</p>
        <div className="row">
          <button
            className="primary"
            disabled={p.busy}
            onClick={() => void recover(true)}
          >
            恢复写入前的宏
          </button>
          <button
            className="outline"
            disabled={p.busy}
            onClick={() => void recover(false)}
          >
            保留键盘当前的宏
          </button>
        </div>
        <p role="status">{message}</p>
      </section>
    );
  if (!supported)
    return <section className="surface">宏区读取失败，请重新连接键盘</section>;
  if (held) {
    const valid = held.index < count && list.length === count;
    const current = list[held.index] || '';
    const changed = valid && current !== held.before && current !== held.text;
    return (
      <section className="surface row draftPrompt">
        <div>
          <h2>宏 M{held.index} 有未保存的草稿</h2>
          <span>
            {!valid
              ? '当前宏槽位不匹配，已保留草稿'
              : changed
                ? '键盘上的宏已更改，请确认已连接原键盘'
                : '继续编辑不会写入键盘'}
            {held.sequence.length > 0 &&
              ' · ' + held.sequence.length + ' 个录制事件待追加'}
          </span>
        </div>
        <button
          className="end"
          disabled={p.busy}
          onClick={() => {
            if (confirm('放弃未保存的宏和录制结果？')) hold(undefined);
          }}
        >
          放弃草稿
        </button>
        <button
          className="primary"
          disabled={!valid || p.busy}
          data-resume="macro"
          onClick={() => {
            if (!active()) return;
            pick(held.index);
            load(held.text);
            reset(held.sequence.slice());
            hold(undefined);
            if (changed) say('键盘上的宏已变化，保存前请核对');
          }}
        >
          继续编辑
        </button>
      </section>
    );
  }
  return (
    <section className="surface macroPage">
      <div className="macroList">
        <b>宏槽位 · {count}</b>
        {Array.from({length: count}, (_, i) => (
          <button
            key={i}
            className={i === index ? 'on' : ''}
            disabled={p.busy || recording}
            onClick={() => {
              if (
                i !== index &&
                (!hasDraft || confirm('放弃当前宏的草稿和录制结果？'))
              ) {
                pick(i);
                load(list[i] || '');
                reset([]);
                say('');
              }
            }}
          >
            <span title={names[i]}>
              M{i}
              {names[i] ? ' · ' + names[i] : ''}
            </span>
            <small>{list[i] ? '已配置' : '空闲'}</small>
          </button>
        ))}
      </div>
      <div className="macroBody">
        <div className="row">
          <h2>宏 M{index}</h2>
          <input
            className="macroLabel"
            key={index}
            aria-label="本机宏名称"
            placeholder="命名这个宏"
            maxLength={24}
            defaultValue={names[index] || ''}
            disabled={p.busy || recording}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape')
                e.currentTarget.value = names[index] || '';
              if (e.key === 'Enter' || e.key === 'Escape')
                e.currentTarget.blur();
            }}
            onBlur={(e) => {
              if (e.target.value === (names[index] || '')) return;
              try {
                const data = labels.set(index, e.target.value);
                rename(data);
                e.target.value = data[index];
              } catch {
                e.target.value = names[index] || '';
                say('本机无法保存宏名称');
              }
            }}
          />
          <button
            className="outline bindMacro"
            disabled={p.busy || hasDraft || !list[index] || !!p.staged}
            onClick={() => p.openMapping(index)}
          >
            去绑定
          </button>
          <span className="end">
            {usage === undefined ? '—' : usage} / {size} 字节
          </span>
        </div>
        <progress
          aria-label="宏区用量"
          aria-invalid={!!issue}
          value={Math.min(size, usage ?? 0)}
          max={size}
        />
        {bindings.length > 0 && (
          <div className="macroBindings">
            {bindings.map(({layer, i}) => (
              <button
                key={layer + ':' + i}
                disabled={hasDraft || p.busy || !!p.staged}
                onClick={() => p.openMapping(index, i, layer)}
              >
                L{layer} ·{' '}
                {layout.labelFor(switches.geometry[i]) ?? switches.physical(i)}
                {requiredMask([switches.geometry[i]]) & ~visibleMask(p.geometry)
                  ? '（已合并）'
                  : ''}
              </button>
            ))}
          </div>
        )}
        <MacroTimeline
          editor={editor}
          disabled={p.busy}
          recording={recording}
          events={sequence.length}
          delaySupported={delaySupported}
        />
        <div className="row">
          <button
            className="primary"
            disabled={p.busy}
            onClick={() => {
              if (recording) {
                record(false);
                appendRecording();
              } else {
                if (
                  sequence.length &&
                  !confirm('放弃尚未追加的录制结果并重新录制？')
                )
                  return;
                reset([]);
                record(true);
              }
            }}
          >
            {recording ? '停止并追加' : '开始录制'}
          </button>
          {!recording && sequence.length > 0 && (
            <button
              disabled={p.busy}
              data-append-recording
              onClick={() => {
                appendRecording();
              }}
            >
              追加录制结果
            </button>
          )}
          {delaySupported && (
            <label>
              <input
                type="checkbox"
                checked={prefs.delays}
                disabled={recording}
                onChange={(e) => preferences.set('delays', e.target.checked)}
              />
              记录间隔
            </label>
          )}
        </div>
        <details className="advancedMacro">
          <summary>高级表达式</summary>
          <textarea
            spellCheck={false}
            disabled={p.busy || recording}
            aria-label="宏表达式"
            placeholder="{KC_LCTL,KC_C}{100}{KC_LCTL,KC_V}"
            value={text}
            aria-invalid={!!issue}
            aria-describedby="macro-feedback"
            onKeyDown={(e) => {
              if (!e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return;
              const key = e.key.toLowerCase();
              if (key === 'z' || key === 'y') {
                e.preventDefault();
                editor.travel(key === 'z' && !e.shiftKey);
              }
            }}
            onChange={(e) => set(e.target.value)}
          />
        </details>
        <div className="row">
          <input
            type="number"
            aria-label="重复次数"
            min="2"
            max="99"
            value={times}
            onChange={(e) => repeat(+e.target.value)}
          />
          <button
            disabled={
              p.busy ||
              recording ||
              !text ||
              !Number.isInteger(times) ||
              times < 2 ||
              times > 99
            }
            onClick={() => {
              try {
                if (text.length * times > size * 32)
                  throw Error('超过键盘宏存储容量');
                if (text.endsWith('\\') && text.startsWith('{'))
                  throw Error('请先把末尾的反斜杠改为 {KC_BSLS}');
                const next = text.repeat(times);
                measure(next);
                set(next);
                say('');
              } catch (e) {
                say(e instanceof Error ? e.message : '无法重复');
              }
            }}
          >
            重复草稿
          </button>
          <button
            className="end"
            disabled={p.busy || recording}
            onClick={() => set('')}
          >
            清空草稿
          </button>
        </div>
        <div className="row foot">
          <span
            id="macro-feedback"
            role={issue || unavailable ? 'alert' : 'status'}
          >
            {(unavailable && '无法读取宏恢复记录') ||
              issue ||
              message ||
              (sequence.length && !recording
                ? '请追加录制结果或还原'
                : dirty
                  ? '有未保存的更改'
                  : '')}
          </span>
          {unavailable && retryButton}
          <button
            className="end"
            disabled={recording || p.busy}
            onClick={() => {
              if (
                sequence.length &&
                !confirm('还原会放弃尚未追加的录制结果，确定继续？')
              )
                return;
              set(list[index] || '');
              reset([]);
              say('');
            }}
          >
            还原
          </button>
          <button
            className="primary"
            disabled={
              unavailable ||
              !dirty ||
              p.busy ||
              recording ||
              !!issue ||
              !!sequence.length
            }
            onClick={() => review.current?.showModal()}
          >
            保存宏
          </button>
        </div>
        <dialog
          ref={review}
          className="macroReview"
          aria-labelledby="macro-review-title"
          onKeyDown={(e) => e.stopPropagation()}
        >
          <h2 id="macro-review-title">
            {text ? '保存' : '清空'}宏 M{index}？
          </h2>
          <p>设备将重写整个宏区，其他槽位保持原样。</p>
          <b>当前内容</b>
          <pre>{list[index] || '空闲'}</pre>
          <b>
            保存后 · {usage} / {size} 字节
          </b>
          <pre>{text || '空闲'}</pre>
          <div className="row">
            <button onClick={() => review.current?.close()}>返回编辑</button>
            <button
              className="primary end"
              disabled={
                unavailable || !!issue || p.busy || !!sequence.length || !dirty
              }
              onClick={() => {
                review.current?.close();
                void save();
              }}
            >
              确认写入
            </button>
          </div>
        </dialog>
      </div>
    </section>
  );
}
