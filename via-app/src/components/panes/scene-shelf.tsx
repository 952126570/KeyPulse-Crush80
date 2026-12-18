import {PresetGlyph} from './light-glyph';
import {triggerTab} from './light-preview';
import React, {useState, useEffect, useRef} from 'react';
import {assertCurrent} from '../../library/lighting-store';
import {
  PresetDialog,
  ShelfNotice,
  ShelfPages,
  useShelf,
  type EditPreset,
} from './lighting-library';
import {hex, fromHex, Scene} from './scenes';
export function Palette({
  v,
  apply,
  disabled,
}: {
  v: number[];
  apply: (v: number[]) => void;
  disabled: boolean;
}) {
  const color = hex(v),
    [text, setText] = useState(color),
    box = useRef<HTMLDialogElement>(null);
  useEffect(() => setText(color), [color]);
  const enter = () => {
    const raw = '#' + text.replace(/^#/, '');
    if (/^#[a-f\d]{6}$/i.test(raw) && raw.toUpperCase() !== color)
      apply(fromHex(raw, v));
    setText(color);
  };
  return (
    <>
      <button
        className="colorChip"
        disabled={disabled}
        onClick={() => box.current?.showModal()}
        aria-label="调色盘"
      >
        <i style={{background: color}} />
        {color}
      </button>
      <dialog ref={box} className="picker">
        <div className="row">
          <b>调色盘</b>
          <button
            className="end"
            aria-label="关闭调色盘"
            onClick={() => box.current?.close()}
          >
            ×
          </button>
        </div>
        <div
          className="sv"
          style={{backgroundColor: `hsl(${(v[3] * 360) / 255} 100% 50%)`}}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            move(e);
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e);
          }}
        >
          <i
            style={{left: v[4] / 2.55 + '%', top: 100 - (v[0] * 100) / 9 + '%'}}
          />
        </div>
        <input
          type="range"
          aria-label="调色盘色相"
          className="spectrum"
          min={0}
          max={255}
          value={v[3]}
          onChange={(e) => apply([...v.slice(0, 3), +e.target.value, v[4]])}
        />
        <div className="row">
          <i style={{background: color}} />
          <input
            aria-label="HEX"
            value={text}
            maxLength={7}
            onChange={(e) => setText(e.target.value)}
            onBlur={enter}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
          <small className="end">
            H {Math.round((v[3] * 360) / 255)}°　S {Math.round(v[4] / 2.55)}%　V{' '}
            {Math.round((v[0] * 100) / 9)}%
          </small>
        </div>
        <div className="swatches">
          {[
            'ff3355',
            'ff8438',
            'ffd457',
            '6de451',
            '21e8b7',
            '45caff',
            '435eff',
            'a55aff',
            'ff88c7',
            'ffffff',
          ].map((x) => (
            <button
              key={x}
              aria-label={'#' + x}
              style={{background: '#' + x}}
              onClick={() => apply(fromHex('#' + x, v))}
            />
          ))}
        </div>
      </dialog>
    </>
  );
  function move(e: React.PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect(),
      clamp = (x: number) => Math.max(0, Math.min(1, x));
    apply([
      Math.round(9 * clamp(1 - (e.clientY - r.top) / r.height)),
      v[1],
      v[2],
      v[3],
      Math.round(255 * clamp((e.clientX - r.left) / r.width)),
    ]);
  }
}
export function SceneShelf({
  v,
  program,
  apply,
  hover,
  disabled,
  children,
  feedback,
  onEditing,
}: {
  v: number[];
  program?: number;
  apply: (s: Scene) => void;
  hover: (s: Scene | null) => void;
  disabled: boolean;
  children: (triggered: boolean) => React.ReactNode;
  feedback: React.ReactNode;
  onEditing: (editing: boolean) => void;
}) {
  const [tab, choose] = useState(() => (triggerTab(v[1], program) ? 1 : 0)),
    [task, edit] = useState<EditPreset>(),
    [page, showPage] = useState(0),
    [error, warn] = useState('');
  useEffect(() => {
    if (v[1])
      choose((prev) => (prev === 2 ? prev : triggerTab(v[1], program) ? 1 : 0));
  }, [v[1], program]);
  useEffect(() => {
    if (!task) return;
    onEditing(true);
    return () => onEditing(false);
  }, [task, onEditing]);
  const book = useShelf('kp.mine');
  const size = 24;
  const last = Math.max(0, Math.ceil(book.items.length / size) - 1);
  const current = Math.min(page, last);
  function open(index?: number) {
    hover(null);
    warn('');
    edit({book, index, current: {name: '', v: [...v], program}});
  }
  return (
    <section className="surface lightLibrary">
      <div className="row">
        <nav>
          {['自动播放', '按键触发', '我的预设'].map((t, i) => (
            <button
              key={i}
              className={tab === i ? 'on' : ''}
              onClick={() => {
                hover(null);
                choose(i);
              }}
            >
              {t}
            </button>
          ))}
        </nav>
        <button disabled={disabled || !!book.issue} onClick={() => open()}>
          ＋ 保存预设
        </button>
        {feedback}
      </div>
      {error && <div role="alert">{error}</div>}
      {tab === 2 && <ShelfNotice book={book} />}
      {tab === 2 && (
        <ShelfPages current={current} last={last} show={showPage} />
      )}
      {tab !== 2 ? (
        children(tab === 1)
      ) : (
        <div className="effectGrid personal" key={current}>
          {!book.items.length && !book.issue && (
            <div className="empty">暂无预设</div>
          )}
          {book.items
            .slice(current * size, (current + 1) * size)
            .map((s, i) => (
              <div
                key={s.name}
                className="savedCap"
                onMouseLeave={() => hover(null)}
              >
                <button
                  disabled={disabled}
                  className="loadScene"
                  aria-pressed={
                    program === s.program && s.v.join() === v.join()
                  }
                  onMouseEnter={() => hover(s)}
                  onClick={() => {
                    hover(null);
                    try {
                      assertCurrent(book);
                    } catch {
                      warn('预设已变化，请重新选择');
                      window.dispatchEvent(new Event('kp-presets'));
                      return;
                    }
                    warn('');
                    apply(s);
                  }}
                  title={s.name}
                >
                  <PresetGlyph scene={s} />
                  <span>{s.name}</span>
                </button>
                <button
                  className="editPreset"
                  aria-label={'编辑 ' + s.name}
                  title="编辑预设"
                  disabled={
                    disabled || (!!book.issue && book.issue !== 'overflow')
                  }
                  onClick={() => open(current * size + i)}
                >
                  ⋯
                </button>
              </div>
            ))}
        </div>
      )}
      {task && (
        <PresetDialog
          task={task}
          close={(saved) => {
            edit(undefined);
            if (saved) {
              if (task.index === undefined) showPage(0);
              choose(2);
            }
          }}
        />
      )}
    </section>
  );
}
