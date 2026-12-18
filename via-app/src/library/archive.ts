import {validMask} from '../device/board';
import {assertImportIdle, journal, local} from './local';
import {
  cleanSnapshot,
  snapshotLimit,
  snapshotLabel,
  viaSnapshot,
} from './snapshot';
import {valid} from '../device/lighting';
import {devices} from '../device/profiles';
import {validLayout, type Profile} from './key-profiles';
import type {Scene} from '../components/panes/scenes';
export type Rule = {exe: string; scene: Scene; enabled?: boolean};
type Item = Profile | Scene | Rule | string;
export type Group = {key: string; label: string; items: Item[]};
type Store = Pick<
  Storage,
  'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'
>;

const models = new Map(
  devices.map((d) => [d.vendorId * 65536 + d.productId, d.connection]),
);
const layoutKey = /^kp\.layouts\.(\d{9})\.([1-9]\d{0,2})\.([1-9]\d?)\.128$/;
const snapshotKey = /^studio\.backups\.(\d{9})$/;
function identify(key: string) {
  if (key === 'kp.mine') return '灯光预设';
  if (key === 'kp.rules') return '应用联动';
  const layout = layoutKey.exec(key);
  if (layout && models.has(+layout[1]) && +layout[2] <= 255 && +layout[3] <= 32)
    return `键位方案 · ${models.get(+layout[1])} · VIA ${layout[2]} · ${layout[3]} 层`;
  const snapshot = snapshotKey.exec(key);
  if (snapshot && models.has(+snapshot[1]))
    return `本地快照 · ${models.get(+snapshot[1])}`;
  return undefined;
}
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('资料格式不匹配或数据已损坏');
}
function nameOk(name: unknown, max: number) {
  return (
    typeof name === 'string' &&
    !!name.trim() &&
    name.length <= max &&
    !/[\u0000-\u001f\u007f]/.test(name)
  );
}
export function validScene(s: any): s is Scene {
  return (
    nameOk(s?.name, 16) &&
    valid(s.v) &&
    (s.program === undefined ||
      (Number.isInteger(s.program) && s.program >= 0 && s.program < 12))
  );
}
export function validRule(r: any): r is Rule {
  return (
    nameOk(r?.exe, 255) &&
    /^[^\\/:*?"<>|]+\.exe$/i.test(r.exe) &&
    validScene(r.scene) &&
    r.scene.program === undefined &&
    (r.enabled === undefined || typeof r.enabled === 'boolean')
  );
}
// Older clients treat every entry containing scene.v as active. Keep paused
// scenes out of that field when persisting a rule shared with those versions.
export function storeRule(r: Rule) {
  return r.enabled === false
    ? {exe: r.exe, enabled: false, pausedScene: r.scene}
    : {exe: r.exe, scene: r.scene};
}
export function loadRule(item: any): Rule | null {
  const candidate =
    item?.enabled === false && item.scene === undefined
      ? {exe: item.exe, enabled: false, scene: item.pausedScene}
      : item;
  if (!validRule(candidate)) return null;
  return {
    exe: candidate.exe.toLowerCase(),
    scene: scene(candidate.scene),
    enabled: candidate.enabled !== false,
  };
}
function scene(s: Scene): Scene {
  check(validScene(s));
  return {
    name: s.name,
    v: s.v,
    ...(s.program === undefined ? {} : {program: s.program}),
  };
}
function group(key: string, items: unknown): Group {
  const label = identify(key);
  check(
    label &&
      Array.isArray(items) &&
      items.length <= (snapshotKey.test(key) ? snapshotLimit : 2048),
  );
  const layout = layoutKey.exec(key);
  const names = new Set<string>();
  const result = items.map((item): Item => {
    if (snapshotKey.test(key))
      return cleanSnapshot(item, +snapshotKey.exec(key)![1]);
    if (key === 'kp.rules') {
      const rule = loadRule(item);
      check(rule && !names.has(rule.exe));
      names.add(rule.exe);
      return rule;
    }
    const name = item?.name;
    check(!names.has(name));
    names.add(name);
    if (key === 'kp.mine') return scene(item);
    check(
      layout &&
        nameOk(name, 24) &&
        Number.isSafeInteger(item.time) &&
        item.time >= 0 &&
        item.time <= 8640000000000000 &&
        (item.splits === undefined || validMask(item.splits)) &&
        validLayout(item.layout, +layout[3], 128),
    );
    return {
      name,
      time: item.time,
      layout: item.layout,
      ...(item.splits === undefined ? {} : {splits: item.splits}),
    };
  });
  return {key, label, items: result};
}
export function inventory(db: Store = local) {
  const groups: Group[] = [],
    damaged: string[] = [];
  for (let i = 0; i < db.length; i++) {
    const key = db.key(i)!;
    const label = identify(key);
    if (!label) continue;
    try {
      const g = group(key, JSON.parse(db.getItem(key)!));
      if (g.items.length) groups.push(g);
    } catch {
      damaged.push(label);
    }
  }
  groups.sort((a, b) => a.key.localeCompare(b.key));
  return {groups, damaged};
}
export function serialize(groups: Group[]) {
  check(groups.length > 0);
  return JSON.stringify({
    version: 1,
    groups: groups.map(({key, items}) => ({key, items})),
  });
}
export function parseLibrary(text: string): Group[] {
  try {
    const data = JSON.parse(text),
      seen = new Set<string>();
    check(
      data?.version === 1 &&
        Array.isArray(data.groups) &&
        data.groups.length > 0 &&
        data.groups.length <= 128,
    );
    return data.groups.map((g: any) => {
      check(typeof g?.key === 'string' && !seen.has(g.key) && g.items?.length);
      seen.add(g.key);
      return group(g.key, g.items);
    });
  } catch {
    throw Error('无法识别资料内容，请检查文件或版本');
  }
}
type Patch = {key: string; before: string | null; after: string};
export type Plan = Patch & {
  label: string;
  added: number;
  skipped: number;
  renamed: number;
  conflicts: number;
  full: number;
  names: string[];
};
export function preview(groups: Group[], db: Store = local): Plan[] {
  return groups.map(({key, label, items}) => {
    const before = db.getItem(key);
    let raw: unknown[], existing: Item[];
    try {
      raw = JSON.parse(before ?? '[]');
      existing = group(key, raw).items;
    } catch {
      throw Error(`本机「${label}」数据异常，已停止合并`);
    }
    const names: string[] = [];
    let skipped = 0,
      renamed = 0,
      conflicts = 0,
      full = 0;
    const snapshotIdentity = (raw: string) =>
      JSON.stringify([viaSnapshot(raw), JSON.parse(raw).splits]);
    const byName = new Map(
      existing.map((x) => [
        typeof x === 'string'
          ? snapshotIdentity(x)
          : 'exe' in x
            ? x.exe
            : x.name,
        x,
      ]),
    );
    for (const x of items) {
      if (typeof x === 'string') {
        const identity = snapshotIdentity(x);
        if (byName.has(identity)) {
          skipped++;
          continue;
        }
        if (raw.length >= snapshotLimit) {
          full++;
          continue;
        }
        raw.push(x);
        byName.set(identity, x);
        names.push(snapshotLabel(x));
        continue;
      }
      if ('exe' in x) {
        const current = byName.get(x.exe) as Rule | undefined;
        if (current) {
          if (JSON.stringify(current.scene) === JSON.stringify(x.scene))
            skipped++;
          else conflicts++;
          continue;
        }
        raw.push(storeRule({...x, enabled: false}));
        byName.set(x.exe, x);
        names.push(x.exe);
        continue;
      }
      let name = x.name,
        suffix = 1;
      const same = (item: Item | undefined) => {
        if (!item || typeof item === 'string' || 'exe' in item) return false;
        if ('layout' in x)
          return (
            'layout' in item &&
            item.splits === x.splits &&
            JSON.stringify(item.layout) === JSON.stringify(x.layout)
          );
        return (
          'v' in item &&
          item.program === x.program &&
          item.v.join() === x.v.join()
        );
      };
      while (byName.has(name) && !same(byName.get(name))) {
        const tag = ` (${++suffix})`;
        let base = x.name.slice(0, (key === 'kp.mine' ? 16 : 24) - tag.length);
        if (/[\ud800-\udbff]$/.test(base)) base = base.slice(0, -1);
        name = base + tag;
      }
      if (byName.has(name)) {
        skipped++;
        continue;
      }
      if (name !== x.name) renamed++;
      raw.push({...x, name});
      byName.set(name, x);
      names.push(name);
    }
    if (raw.length > 2048) throw Error(`「${label}」项目过多，请先整理`);
    return {
      key,
      label,
      before,
      after: JSON.stringify(raw),
      added: names.length,
      names,
      skipped,
      renamed,
      conflicts,
      full,
    };
  });
}
// The undo record lives only while a multi-key update is incomplete. Validate
// every destination before touching storage, including on interrupted startup.
export function recoverImport(db: Store = local) {
  const text = db.getItem(journal);
  if (text === null) return false;
  const changes: Patch[] = JSON.parse(text);
  check(Array.isArray(changes) && changes.length > 0 && changes.length <= 128);
  const seen = new Set<string>();
  for (const {key, before, after} of changes) {
    check(
      typeof key === 'string' &&
        identify(key) &&
        !seen.has(key) &&
        (before === null || typeof before === 'string') &&
        typeof after === 'string',
    );
    seen.add(key);
    const old = JSON.parse(before ?? '[]'),
      next = JSON.parse(after);
    group(key, old);
    group(key, next);
    check(
      next.length > old.length &&
        JSON.stringify(next.slice(0, old.length)) === JSON.stringify(old),
    );
    const current = db.getItem(key);
    check(current === before || current === after);
  }
  for (const {key, before, after} of changes.reverse()) {
    const current = db.getItem(key);
    if (current === before) continue;
    check(current === after && db.getItem(journal) === text);
    if (before === null) db.removeItem(key);
    else db.setItem(key, before);
    check(db.getItem(key) === before);
  }
  check(changes.every(({key, before}) => db.getItem(key) === before));
  check(db.getItem(journal) === text);
  db.removeItem(journal);
  check(db.getItem(journal) === null);
  return true;
}
export function commitImport(plan: Plan[], db: Store = local) {
  assertImportIdle(db);
  const changes = plan
    .filter((p) => p.added)
    .map(({key, before, after}) => ({key, before, after}));
  if (!changes.length) throw Error('没有需要导入的新项目');
  if (plan.some((p) => db.getItem(p.key) !== p.before))
    throw Error('本机资料已变化，请重新预览');
  const marker = changes.length > 1 ? JSON.stringify(changes) : null;
  try {
    if (marker) db.setItem(journal, marker);
    for (const {key, before, after} of changes) {
      check(db.getItem(journal) === marker && db.getItem(key) === before);
      db.setItem(key, after);
      check(db.getItem(key) === after);
    }
    check(changes.every(({key, after}) => db.getItem(key) === after));
    check(db.getItem(journal) === marker);
    if (marker) db.removeItem(journal);
    check(db.getItem(journal) === null);
  } catch {
    try {
      if (marker && db.getItem(journal) === marker) recoverImport(db);
      check(db.getItem(journal) === null);
      check(changes.every(({key, before}) => db.getItem(key) === before));
    } catch {
      throw Error('无法确认导入结果，请在设置中核对本地资料');
    }
    throw Error('本地存储空间不足或不可用，原有资料已保留');
  }
}
