import type {Change} from './keymap';
import type {RawKeycodeSequence} from '../utils/macro-api/types';
import type {DesktopHost} from '../platform/desktop';

type Device = {vendorProductId: number; protocol: number};
type KeyDraft = {rows: number; cols: number; layers: number; changes: Change[]};
type MacroDraft = {
  index: number;
  before: string;
  text: string;
  sequence: RawKeycodeSequence;
};
// VIA has no reliable unit identity. Separate transports and protocols and ask
// before putting any previous edits back in an editor. Never persist contents.
export function createDrafts(signal: DesktopHost['draft']) {
  function bank<T>(kind: 'keys' | 'macro') {
    const items = new Map<string, T>();
    const id = (d: Device) => `${d.vendorProductId}/${d.protocol}`;
    return {
      get: (d?: Device | null) => (d ? items.get(id(d)) : undefined),
      put(d: Device, value?: T) {
        const had = items.size > 0;
        if (value) items.set(id(d), value);
        else items.delete(id(d));
        const has = items.size > 0;
        if (had !== has) signal(kind, has);
      },
      any: () => items.size > 0,
    };
  }
  return {keys: bank<KeyDraft>('keys'), macro: bank<MacroDraft>('macro')};
}
export const drafts = createDrafts((kind, changed) =>
  globalThis.window?.pulseDesktop?.draft(kind, changed),
);

export function compareDraft(
  draft: KeyDraft,
  current: {keymap: number[]; isLoaded: boolean}[],
  rows: number,
  cols: number,
) {
  if (
    rows !== draft.rows ||
    cols !== draft.cols ||
    current.length !== draft.layers ||
    current.some((l) => !l.isLoaded || l.keymap.length !== rows * cols)
  )
    return null;
  const edits: Change[] = [];
  const conflicts: string[] = [];
  for (const change of draft.changes) {
    const {layer, row, col, from, to} = change;
    if (row < 0 || row >= rows || col < 0 || col >= cols) return null;
    const actual = current[layer]?.keymap[row * cols + col];
    if (!Number.isInteger(actual) || actual < 0 || actual > 65535) return null;
    if (actual === to) continue;
    if (actual !== from) conflicts.push(`L${layer} · ${change.name}`);
    edits.push({...change, from: actual});
  }
  return {edits, conflicts, applied: draft.changes.length - edits.length};
}
