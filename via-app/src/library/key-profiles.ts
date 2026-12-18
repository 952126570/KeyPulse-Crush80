import {assertImportIdle, local} from './local';
import {switches, validMask} from '../device/board';
import type {Change} from '../device/keymap';

export type Layout = number[][];
type Position = {row: number; col: number};
export type Profile = {
  name: string;
  time: number;
  splits?: number;
  layout: Layout;
};
export function validLayout(
  data: unknown,
  layers: number,
  size: number,
): data is Layout {
  return (
    layers > 0 &&
    size > 0 &&
    Array.isArray(data) &&
    data.length === layers &&
    data.every(
      (row) =>
        Array.isArray(row) &&
        row.length === size &&
        row.every((n) => Number.isInteger(n) && n >= 0 && n <= 65535),
    )
  );
}
export function diffLayout(
  base: Layout,
  target: Layout,
  keys: Position[],
  cols: number,
  physical: (index: number) => string,
) {
  if (!validLayout(target, base.length, base[0]?.length))
    throw Error('键位方案与设备不匹配');
  const changes: Change[] = [];
  base.forEach((layer, l) =>
    keys.forEach(({row, col}, i) => {
      const index = row * cols + col,
        from = layer[index],
        to = target[l][index];
      if (from !== to)
        changes.push({
          from,
          to,
          row,
          col,
          layer: l,
          name: physical(i),
          id: [l, row, col].join(':'),
        });
    }),
  );
  return changes;
}
export function diffBoard(base: Layout, target: Layout) {
  if (!base.length || base.some((row) => row.length !== 128))
    throw Error('键盘矩阵尺寸不匹配');
  return diffLayout(base, target, switches.geometry, 16, switches.physical);
}
export function readProfiles(
  text: string | null,
  count: number,
  size: number,
): Profile[] {
  const data = JSON.parse(text ?? '[]');
  if (
    !Array.isArray(data) ||
    !data.every(
      (p) =>
        typeof p?.name === 'string' &&
        Number.isFinite(p.time) &&
        (p.splits === undefined || validMask(p.splits)) &&
        validLayout(p.layout, count, size),
    )
  )
    throw Error('本地方案损坏');
  return data;
}
export function layoutKey(
  id: number,
  protocol: number,
  count: number,
  size: number,
) {
  return ['kp.layouts', id, protocol, count, size].join('.');
}
export function library(
  id: number,
  protocol: number,
  count: number,
  size: number,
  db: Pick<Storage, 'getItem' | 'setItem'> = local,
) {
  const base = layoutKey(id, protocol, count, size);
  const read = (automatic = false) =>
    readProfiles(db.getItem(base + (automatic ? '.auto' : '')), count, size);
  function commit(key: string, source: string | null, list: Profile[]) {
    if (key === base) assertImportIdle(db);
    if (db.getItem(key) !== source) throw Error('键位方案已变化，请重新打开');
    const encoded = JSON.stringify(list);
    db.setItem(key, encoded);
    if (db.getItem(key) !== encoded) throw Error('无法确认键位方案已保存');
  }
  function save(
    name: string,
    layout: Layout,
    automatic = false,
    splits?: number,
  ) {
    if (splits !== undefined && !validMask(splits)) throw Error('分键布局无效');
    if (!validLayout(layout, count, size)) throw Error('键位尚未读完');
    const key = base + (automatic ? '.auto' : '');
    const source = db.getItem(key);
    const list = readProfiles(source, count, size);
    const entry = {
      name: name.trim(),
      time: Date.now(),
      layout,
      ...(splits === undefined ? {} : {splits}),
    };
    if (!entry.name || entry.name.length > 24)
      throw Error('请输入 1–24 个字符');
    if (automatic) {
      if (
        list[0]?.splits === splits &&
        JSON.stringify(list[0]?.layout) === JSON.stringify(layout)
      )
        return;
      commit(key, source, [entry, ...list].slice(0, 3));
    } else {
      if (list.some((p) => p.name === entry.name))
        throw Error('方案名称已存在');
      commit(key, source, [entry, ...list]);
    }
  }
  return {
    read,
    save,
    baseline() {
      const text = db.getItem(base + '.initial');
      return text === null ? undefined : readProfiles(text, count, size)[0];
    },
    remember(layout: Layout, splits: number) {
      const key = base + '.initial';
      if (db.getItem(key) !== null) return;
      if (!validLayout(layout, count, size) || !validMask(splits))
        throw Error('键位尚未读完');
      commit(key, null, [
        {name: '首次改键前', time: Date.now(), layout, splits},
      ]);
    },
    remove(name: string, expected?: Profile) {
      const source = db.getItem(base);
      const list = readProfiles(source, count, size);
      const matches = list.filter((p) => p.name === name);
      if (
        matches.length !== 1 ||
        (expected && JSON.stringify(matches[0]) !== JSON.stringify(expected))
      )
        throw Error('键位方案已变化，请重新打开');
      commit(
        base,
        source,
        list.filter((p) => p.name !== name),
      );
    },
  };
}
