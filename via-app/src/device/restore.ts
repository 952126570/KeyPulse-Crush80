import type {Change} from './keymap';
import {valid} from './lighting';

export const lightFields = ['亮度', '灯效', '速度', '颜色'];
export type RestorePlan = {
  name: string;
  baseline: string;
  splits?: number;
  route?: string;
  sourceCurrent?: () => boolean;
  diff: Change[];
  macros?: string[];
  lights?: number[];
};
type Item = {id: string} & (
  | {kind: 'key'; key: Change}
  | {kind: 'macro'; slot: number; value: string}
  | {kind: 'light'; field: number; value: number[]}
);
export type Group = {name: string; items: Item[]};
export function restoreGroups(
  plan: RestorePlan,
  macros: string[],
  lights: number[],
): Group[] {
  const groups = new Map<string, Item[]>();
  const add = (name: string, item: Item) => {
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(item);
  };
  for (const key of plan.diff)
    add(`L${key.layer} 键位`, {id: `key:${key.id}`, kind: 'key', key});
  if (plan.macros) {
    if (plan.macros.length !== macros.length) throw Error('宏槽位数量不匹配');
    plan.macros.forEach((value, slot) => {
      if (value !== macros[slot])
        add('宏', {id: `macro:${slot}`, kind: 'macro', slot, value});
    });
  }
  if (plan.lights) {
    if (!valid(plan.lights) || !valid(lights)) throw Error('灯光参数无效');
    for (const [field] of lightFields.entries()) {
      // Hue and saturation form one VIA command and one selection.
      const value = plan.lights.slice(field, field === 3 ? 5 : field + 1);
      if (value.some((n, i) => n !== lights[field + i]))
        add('灯光', {id: `light:${field}`, kind: 'light', field, value});
    }
  }
  return Array.from(groups, ([name, items]) => ({name, items}));
}
export type RestoreSelection = {
  keys: Change[];
  slots: number[];
  fields: number[];
  macros?: string[];
  lights?: number[];
};
export function selectRestore(
  groups: Group[],
  ids: ReadonlySet<string>,
  macros: string[],
  lights: number[],
): RestoreSelection {
  const result: RestoreSelection = {keys: [], slots: [], fields: []};
  for (const group of groups)
    for (const item of group.items) {
      if (!ids.has(item.id)) continue;
      if (item.kind === 'key') result.keys.push(item.key);
      if (item.kind === 'macro') {
        result.macros ??= macros.slice();
        result.macros[item.slot] = item.value;
        result.slots.push(item.slot);
      }
      if (item.kind === 'light') {
        result.lights ??= lights.slice();
        item.value.forEach((v, i) => (result.lights![item.field + i] = v));
        result.fields.push(item.field);
      }
    }
  return result;
}
export type RestoreStage = '键位' | '宏' | '灯光' | '完成';
export type RestoreProgress = {
  keys: number;
  slots: number;
  fields: number;
  verifiedKeys: number;
  verifiedSlots: number;
  verifiedFields: number;
};
export function progressText(p: RestoreProgress) {
  return [
    p.keys && `键位 ${p.verifiedKeys}/${p.keys}`,
    p.slots && `宏 ${p.verifiedSlots}/${p.slots}`,
    p.fields && `灯光 ${p.verifiedFields}/${p.fields}`,
  ]
    .filter(Boolean)
    .join(' · ');
}
export function validProgress(p: RestoreProgress) {
  return (
    !!p &&
    [
      [p.keys, p.verifiedKeys],
      [p.slots, p.verifiedSlots],
      [p.fields, p.verifiedFields],
    ].every(
      ([total, done]) =>
        Number.isSafeInteger(total) &&
        Number.isSafeInteger(done) &&
        done >= 0 &&
        done <= total,
    )
  );
}
export async function executeRestore(
  selection: RestoreSelection,
  io: {
    active: () => boolean;
    checkpoint: (stage: RestoreStage, progress: RestoreProgress) => void;
    keys: (changes: Change[], confirmed: () => void) => Promise<void>;
    macros: (values: string[]) => Promise<void>;
    lights: (values: number[]) => Promise<void>;
  },
) {
  const {keys, slots, fields, macros, lights} = selection;
  if (!keys.length && !slots.length && !fields.length)
    throw Error('请先选择恢复内容');
  if (!!slots.length !== !!macros || !!fields.length !== !!lights)
    throw Error('恢复范围不完整');
  const progress: RestoreProgress = {
    keys: keys.length,
    slots: slots.length,
    fields: fields.length,
    verifiedKeys: 0,
    verifiedSlots: 0,
    verifiedFields: 0,
  };
  const guard = () => {
    if (!io.active()) throw Error('设备已切换');
  };
  const mark = (stage: RestoreStage) => {
    guard();
    io.checkpoint(stage, {...progress});
    guard();
  };
  if (keys.length) {
    mark('键位');
    await io.keys(keys, () => {
      if (progress.verifiedKeys >= keys.length) throw Error('键位回读数量异常');
      progress.verifiedKeys++;
      mark('键位');
    });
    if (progress.verifiedKeys !== keys.length) throw Error('键位回读不完整');
  }
  if (macros) {
    mark('宏');
    await io.macros(macros);
    progress.verifiedSlots = slots.length;
  }
  if (lights) {
    mark('灯光');
    await io.lights(lights);
    progress.verifiedFields = fields.length;
  }
  mark('完成');
  return progress;
}
