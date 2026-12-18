export type History<T> = {past: T[]; current: T; future: T[]};
export type Edit<T> =
  {kind: 'push' | 'reset'; value: T} | {kind: 'undo' | 'redo'};
export function historyOf<T>(current: T): History<T> {
  return {current, past: [], future: []};
}
export function stepHistory<T>(state: History<T>, action: Edit<T>): History<T> {
  const {past, current, future} = state;
  switch (action.kind) {
    case 'reset':
      return historyOf(action.value);
    case 'push':
      return {
        past: [...past.slice(-99), current],
        current: action.value,
        future: [],
      };
    case 'undo':
      return past.length
        ? {
            past: past.slice(0, -1),
            current: past[past.length - 1],
            future: [current, ...future],
          }
        : state;
    case 'redo':
      return future.length
        ? {
            past: [...past, current],
            current: future[0],
            future: future.slice(1),
          }
        : state;
  }
}

export function historyShortcut(
  event: Pick<
    KeyboardEvent,
    | 'code'
    | 'ctrlKey'
    | 'altKey'
    | 'metaKey'
    | 'shiftKey'
    | 'defaultPrevented'
    | 'isComposing'
  >,
) {
  if (
    !event.ctrlKey ||
    event.isComposing ||
    event.altKey ||
    event.metaKey ||
    event.defaultPrevented
  )
    return;
  if (event.code === 'KeyZ') return event.shiftKey ? 'redo' : 'undo';
  if (event.code === 'KeyY') return 'redo';
}
