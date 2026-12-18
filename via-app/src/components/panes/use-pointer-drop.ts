import React from 'react';

// WebView2 reserves native drag/drop for files. Keep reordering local to the panel.
export function usePointerDrop<T>(
  scope: string,
  enabled: boolean,
  commit: (source: T, index: number, copy: boolean) => void,
) {
  const current = React.useRef(commit);
  current.current = commit;
  const cancel = React.useRef<() => void>();
  React.useLayoutEffect(() => () => cancel.current?.(), [scope, enabled]);
  return (source: T) => (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!enabled || e.button !== 0 || !e.isPrimary) return;
    cancel.current?.();
    const origin = e.currentTarget,
      id = e.pointerId,
      startX = e.clientX,
      startY = e.clientY;
    let moved = false,
      target: HTMLElement | null = null;
    const clear = () => {
      origin.removeAttribute('data-dragging');
      target?.removeAttribute('data-drop');
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', clear, true);
      window.removeEventListener('blur', clear);
      window.removeEventListener('kp-close-open', clear);
      window.removeEventListener('keydown', escape, true);
      cancel.current = undefined;
    };
    const escape = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') clear();
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5)
        return;
      moved = true;
      origin.dataset.dragging = '';
      target?.removeAttribute('data-drop');
      target =
        document
          .elementFromPoint(ev.clientX, ev.clientY)
          ?.closest<HTMLElement>(scope) ?? null;
      if (target && target !== origin) target.dataset.drop = '';
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      move(ev);
      clear();
      if (!moved) return;
      const suppress = (click: MouseEvent) => {
        click.preventDefault();
        click.stopImmediatePropagation();
      };
      window.addEventListener('click', suppress, {capture: true, once: true});
      window.setTimeout(
        () => window.removeEventListener('click', suppress, true),
        0,
      );
      if (
        target &&
        target !== origin &&
        origin.isConnected &&
        !origin.disabled &&
        !document.querySelector('dialog[open]')
      )
        current.current(source, Number(target.dataset.index), ev.ctrlKey);
    };
    cancel.current = clear;
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', clear, true);
    window.addEventListener('blur', clear);
    window.addEventListener('kp-close-open', clear);
    window.addEventListener('keydown', escape, true);
  };
}
