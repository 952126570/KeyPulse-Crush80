import {assertImportIdle} from './local';
import {loadRule, storeRule, validRule, validScene, type Rule} from './archive';
import type {Scene} from '../components/panes/scenes';
import {validTitle} from './snapshot';

export type LightingKey = 'kp.mine' | 'kp.rules';
type StoragePort = Pick<Storage, 'getItem' | 'setItem'>;
type Entries = {'kp.mine': Scene; 'kp.rules': Rule};
export type Shelf<K extends LightingKey> = {
  key: K;
  source: string | null | undefined;
  items: Entries[K][];
  // Preserve unedited legacy fields when making a single change.
  raw: unknown[];
  issue: 'unavailable' | 'invalid' | 'partial' | 'overflow' | null;
  skipped: number;
};
export type Presets = Shelf<'kp.mine'>;
export type Rules = Shelf<'kp.rules'>;
export const limit = 2048;
export function readShelf<K extends LightingKey>(
  key: K,
  db?: Pick<Storage, 'getItem'>,
): Shelf<K> {
  const state: Shelf<K> = {
    key,
    source: undefined,
    items: [],
    raw: [],
    issue: null,
    skipped: 0,
  };
  try {
    state.source = (db ?? localStorage).getItem(key);
  } catch {
    return {...state, issue: 'unavailable'};
  }
  try {
    const list = JSON.parse(state.source ?? '[]');
    if (!Array.isArray(list)) throw Error();
    const seen = new Set<string>();
    for (const raw of list) {
      const item =
        key === 'kp.rules'
          ? loadRule(raw)
          : validScene(raw)
            ? {name: raw.name, v: raw.v, program: raw.program}
            : null;
      const id = item && ('exe' in item ? item.exe : item.name);
      if (!item || !id || seen.has(id)) {
        state.skipped++;
        continue;
      }
      seen.add(id);
      state.items.push(item as Entries[K]);
      state.raw.push(raw);
    }
    if (state.skipped) state.issue = 'partial';
    else if (state.items.length > limit) state.issue = 'overflow';
    return state;
  } catch {
    return {...state, items: [], raw: [], issue: 'invalid'};
  }
}
export function sameScene(a: Scene, b: Scene) {
  return (
    a.name === b.name && a.program === b.program && a.v.join() === b.v.join()
  );
}
export function activeRules(state: Rules) {
  return state.issue ? [] : state.items.filter((r) => r.enabled !== false);
}
export function assertCurrent(
  state: Presets | Rules,
  db: Pick<Storage, 'getItem'> = localStorage,
) {
  if (state.source === undefined) throw Error('无法读取本地资料');
  if (db.getItem(state.key) !== state.source)
    throw Error('本地资料已变化，请重新打开后核对');
}
type Common = {kind: 'remove'; index: number} | {kind: 'repair'};
type PresetEdit = Common | {kind: 'save'; index?: number; scene: Scene};
type RuleEdit =
  | Common
  | {kind: 'toggle'; index: number; enabled: boolean}
  | {
      kind: 'assign';
      index?: number;
      exe: string;
      presets: Presets;
      preset: number;
    };
export function changeShelf(
  state: Presets | Rules,
  edit: Common,
  db?: StoragePort,
): void;
export function changeShelf(
  state: Presets,
  edit: PresetEdit,
  db?: StoragePort,
): void;
export function changeShelf(
  state: Rules,
  edit: RuleEdit,
  db?: StoragePort,
): void;
export function changeShelf(
  state: Presets | Rules,
  edit: PresetEdit | RuleEdit,
  db: StoragePort = localStorage,
) {
  assertImportIdle(db);
  assertCurrent(state, db);
  const next = state.raw.slice();
  const index = 'index' in edit ? edit.index : undefined;
  if (
    index !== undefined &&
    (!Number.isInteger(index) || index < 0 || index >= next.length)
  )
    throw Error('请选择有效的记录');
  if (edit.kind === 'repair') {
    if (state.issue !== 'partial' && state.issue !== 'invalid')
      throw Error('没有需要清理的记录');
    // Never activate a rule as a side effect of resolving duplicates.
    if (state.key === 'kp.rules')
      state.items.forEach((r, i) => {
        next[i] = storeRule({...r, enabled: false});
      });
  } else {
    if (state.issue && !(edit.kind === 'remove' && state.issue === 'overflow'))
      throw Error('请先处理异常记录');
    const put = (value: unknown) => {
      if (index === undefined) {
        if (next.length >= limit) throw Error('已达到数量上限，请先整理');
        next.unshift(value);
      } else next[index] = value;
    };
    if (edit.kind === 'remove' && index !== undefined) next.splice(index, 1);
    else if (edit.kind === 'save' && state.key === 'kp.mine') {
      const {name, v, program} = edit.scene;
      if (!validTitle(name) || !validScene(edit.scene))
        throw Error('请检查预设名称和参数');
      if (state.items.some((s, i) => i !== index && s.name === name))
        throw Error('预设名称已存在');
      put({name, v, program});
    } else if (
      edit.kind === 'toggle' &&
      state.key === 'kp.rules' &&
      index !== undefined &&
      typeof edit.enabled === 'boolean'
    ) {
      put(storeRule({...state.items[index], enabled: edit.enabled}));
    } else if (edit.kind === 'assign' && state.key === 'kp.rules') {
      assertCurrent(edit.presets, db);
      const scene = edit.presets.items[edit.preset];
      const exe = edit.exe.trim().toLowerCase();
      const rule = {
        exe,
        scene,
        enabled: index === undefined ? true : state.items[index].enabled,
      };
      if (
        !validRule(rule) ||
        !Number.isInteger(edit.preset) ||
        /[\u202a-\u202e\u2066-\u2069]/.test(exe)
      )
        throw Error('请检查应用文件名和内置灯效');
      if (state.items.some((r, i) => i !== index && r.exe === exe))
        throw Error('该应用已有规则，请编辑原规则');
      put(storeRule(rule));
    } else throw Error('无法识别此操作');
  }
  const text = JSON.stringify(next);
  assertCurrent(state, db);
  if (text !== state.source) db.setItem(state.key, text);
  if (db.getItem(state.key) !== text)
    throw Error('无法确认保存结果，请重新读取');
}
