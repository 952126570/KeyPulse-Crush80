import {attachPreview} from './light-preview';
import React from 'react';
import {Props} from './studio-context';
// Physical keycap legends are independent of VIA bindings and test events.
const legends: Record<string, string> = {
  '0': ')\n0',
  '1': '!\n1',
  '2': '@\n2',
  '3': '#\n3',
  '4': '$\n4',
  '5': '%\n5',
  '6': '^\n6',
  '7': '&\n7',
  '8': '*\n8',
  '9': '(\n9',
  Mute: 'F13',
  PrtSc: 'Print',
  ScrLk: 'Scroll',
  Ins: 'Insert',
  Del: 'Delete',
  Menu: 'Super',
  Space: '',
  左空格: '',
  中空格: '',
  右空格: '',
  左退格: '~',
  右退格: '⌫',
  Caps: 'Caps Lock',
  Enter: '↵ Enter',
  Shift: '⇧ Shift',
  Tab: '⇤\nTab\n⇥',
  Backspace: '← Backspace',
  '`': '~\n`',
  '-': '_\n-',
  '=': '+\n=',
  '[': '{\n[',
  ']': '}\n]',
  '\\': '|\n\\',
  ';': ':\n;',
  "'": '"\n\'',
  ',': '<\n,',
  '.': '>\n.',
  '/': '?\n/',
};
export function Board({
  p,
  paint,
  mapping,
  caption,
  previewMode = 0,
  speed = 0,
}: {
  p: Pick<Props, 'geometry' | 'printed'>;
  mapping?: (
    i: number,
  ) => React.ButtonHTMLAttributes<HTMLButtonElement> & {legend: string};
  previewMode?: number;
  speed?: number;
  paint?: (i: number) => React.CSSProperties;
  caption?: (i: number) => {value: string; title: string} | undefined;
}) {
  const positions = React.useMemo(
    () =>
      p.geometry.map(({x, y, w}) => ({
        left: (x / 18.25) * 100 + '%',
        top: (y / 6.35) * 100 + '%',
        width: 'calc(' + (w / 18.25) * 100 + '% - 2px)',
        height: 'calc(' + 100 / 6.35 + '% - 3px)',
      })),
    [p.geometry],
  );
  const board = React.useRef<HTMLDivElement>(null);
  const preview = React.useRef<ReturnType<typeof attachPreview>>();
  React.useLayoutEffect(() => {
    if (!previewMode || !board.current) return;
    const handler = attachPreview(
      board.current,
      p.geometry,
      previewMode,
      speed,
    );
    preview.current = handler;
    const press = (event: KeyboardEvent) => {
      if (
        event.repeat ||
        document.hidden ||
        (event.target instanceof Element &&
          event.target.closest(
            'input:not([type="range"]), textarea, select, [contenteditable], [role="dialog"], dialog',
          ))
      )
        return;
      if (event.code)
        handler.press(p.geometry.findIndex((k) => k.code === event.code));
    };
    // Capture physical codes before a focused control consumes the event.
    window.addEventListener('keydown', press, true);
    return () => {
      window.removeEventListener('keydown', press, true);
      handler.dispose();
      preview.current = undefined;
    };
  }, [previewMode, p.geometry]);
  React.useLayoutEffect(() => {
    preview.current?.setSpeed(speed);
  }, [speed]);
  return (
    <div className="case">
      <div className="c80-board" ref={board}>
        {positions.map((position, i) => {
          const cell = p.geometry[i].row + ':' + p.geometry[i].col;
          if (mapping) {
            const {legend, ...button} = mapping(i);
            return (
              <button
                key={cell}
                type="button"
                data-index={i}
                data-cell={cell}
                data-cap={p.printed[i]}
                {...button}
                style={position}
              >
                <b>{legend}</b>
              </button>
            );
          }
          const note = caption?.(i);
          return (
            <Keycap
              key={cell}
              cap={p.printed[i]}
              position={position}
              tint={paint?.(i)}
              value={note?.value}
              title={note?.title}
              press={
                previewMode
                  ? (e) => {
                      if (e.button === 0) preview.current?.press(i);
                    }
                  : undefined
              }
            />
          );
        })}
      </div>
    </div>
  );
}

// Key down, key up and the timing reply each update the test page. Keep
// unchanged caps out of reconciliation on the input path.
const Keycap = React.memo(function Keycap({
  cap,
  position,
  tint,
  value,
  title,
  press,
}: {
  cap: string;
  position: React.CSSProperties;
  tint?: React.CSSProperties;
  value?: string;
  title?: string;
  press?: React.PointerEventHandler<HTMLSpanElement>;
}) {
  const legend = legends[cap] ?? cap;
  return (
    <span
      onPointerDown={press}
      data-cap={cap}
      data-letter={/^[A-Z]$/.test(cap) || undefined}
      title={title}
      aria-label={title ?? (legend || cap)}
      style={{...position, ...tint}}
    >
      <b>{legend}</b>
      {value != null && (
        <strong
          className="capReading"
          style={{'--digits': value.length} as React.CSSProperties}
          data-stacked={legend.includes('\n') || undefined}
        >
          {value}
        </strong>
      )}
    </span>
  );
});
