import {validMask, switches} from '../device/board';
import {valid} from '../device/lighting';

export const snapshotLimit = 8;
export const maxTitle = 32;
function check(value: unknown): asserts value {
  if (!value) throw Error('快照格式无效');
}
export function validTitle(text: unknown): text is string {
  return (
    typeof text === 'string' &&
    text.length > 0 &&
    text.length <= maxTitle &&
    text === text.trim() &&
    !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]|[\ud800-\udfff]/u.test(
      text,
    )
  );
}
export function cleanSnapshot(text: unknown, id: number, local = true) {
  check(typeof text === 'string' && text.length <= 1048576);
  const obj = JSON.parse(text);
  check(
    obj?.vendorProductId === id &&
      (obj.splits === undefined || validMask(obj.splits)) &&
      (obj.snapshotProtocol === undefined ||
        (Number.isInteger(obj.snapshotProtocol) &&
          obj.snapshotProtocol >= 1 &&
          obj.snapshotProtocol <= 255)) &&
      (obj.snapshotTitle === undefined || validTitle(obj.snapshotTitle)) &&
      (obj.pinned === undefined || typeof obj.pinned === 'boolean') &&
      (obj.schemaVersion === undefined || obj.schemaVersion === 1) &&
      typeof obj.created === 'string' &&
      Number.isFinite(Date.parse(obj.created)) &&
      Array.isArray(obj.layers) &&
      obj.layers.length > 0 &&
      obj.layers.length <= 32 &&
      obj.layers.every(
        (layer: unknown) =>
          Array.isArray(layer) &&
          layer.length === 128 &&
          layer.every(
            (k) => typeof k === 'string' && k.length > 0 && k.length <= 256,
          ),
      ) &&
      (obj.encoders === undefined ||
        (Array.isArray(obj.encoders) && obj.encoders.length === 0)) &&
      (obj.lighting === undefined || valid(obj.lighting)) &&
      (obj.macros === undefined ||
        (Array.isArray(obj.macros) &&
          obj.macros.length <= 255 &&
          obj.macros.every(
            (m: unknown) => typeof m === 'string' && m.length <= 65535,
          ))),
  );
  return JSON.stringify({
    schemaVersion: 1,
    name: 'Crush 80',
    vendorProductId: id,
    layers: obj.layers,
    macros: obj.macros,
    lighting: obj.lighting,
    encoders: [],
    created: obj.created,
    ...(local && validMask(obj.splits) ? {splits: obj.splits} : {}),
    ...(local && obj.snapshotProtocol
      ? {snapshotProtocol: obj.snapshotProtocol}
      : {}),
    ...(local && obj.snapshotTitle ? {snapshotTitle: obj.snapshotTitle} : {}),
    ...(local && obj.pinned ? {pinned: true} : {}),
  });
}
// Keep local labels out of VIA files and out of duplicate detection.
export function viaSnapshot(raw: string) {
  return cleanSnapshot(raw, JSON.parse(raw).vendorProductId, false);
}
export function snapshotLabel(raw: string): string {
  const {snapshotTitle, created} = JSON.parse(raw);
  return (
    snapshotTitle || new Date(created).toLocaleString('zh-CN', {hour12: false})
  );
}
export type SnapshotList = {
  source: string | null | undefined;
  items: string[];
  damaged: boolean;
};
// Assign duplicate labels before sorting or filtering so both lists show the same number.
export function describeSnapshots(archive: SnapshotList) {
  const rows = archive.items.map((raw, index) => {
    const data = JSON.parse(raw);
    const time = new Date(data.created).toLocaleString('zh-CN', {
      hour12: false,
    });
    const title = data.snapshotTitle as string | undefined;
    return {
      index,
      raw,
      data,
      time,
      title,
      pinned: !!data.pinned,
      name: title ? title + ' · ' + time : time,
    };
  });
  const names = new Map<string, number>();
  for (const row of rows) names.set(row.name, (names.get(row.name) ?? 0) + 1);
  for (const row of rows)
    if (names.get(row.name)! > 1) {
      const suffix = ' · #' + (row.index + 1);
      row.time += suffix;
      row.name += suffix;
    }
  return rows;
}
export type SnapshotEdit =
  | {kind: 'add'; raw: string; replace?: number; title: string; pinned: boolean}
  | {kind: 'edit'; index: number; title: string; pinned: boolean}
  | {kind: 'delete'; index: number}
  | {kind: 'repair'};

function describe(raw: string, title: string, pinned: boolean) {
  const item = JSON.parse(raw);
  delete item.snapshotTitle;
  delete item.pinned;
  if (title.trim()) {
    if (!validTitle(title.trim())) throw Error('请检查快照名称');
    item.snapshotTitle = title.trim();
  }
  if (pinned) item.pinned = true;
  return JSON.stringify(item);
}
export const snapshotKey = (id: number) => 'studio.backups.' + id;
export function readSnapshots(
  id: number,
  db: Pick<Storage, 'getItem'>,
): SnapshotList {
  const key = snapshotKey(id);
  let source: string | null | undefined;
  const items: string[] = [];
  try {
    source = db.getItem(key);
    const list = JSON.parse(source ?? '[]');
    check(Array.isArray(list));
    for (const raw of list) {
      try {
        cleanSnapshot(raw, id);
        items.push(raw);
      } catch {
        // Keep the original until the user explicitly removes unreadable entries.
      }
    }
    return {source, items, damaged: items.length !== list.length};
  } catch {
    return {source, items, damaged: true};
  }
}
export function snapshotList(
  id: number,
  db: Pick<Storage, 'getItem' | 'setItem'>,
) {
  const key = snapshotKey(id);
  const read = () => readSnapshots(id, db);
  function change(expected: SnapshotList, action: SnapshotEdit) {
    const current = read();
    if (current.source === undefined) throw Error('无法读取本地快照');
    if (current.source !== expected.source)
      throw Error('快照列表已变化，请重新读取');
    const items = current.items;
    const at = (index: number) => {
      check(Number.isInteger(index) && index >= 0 && index < items.length);
      return items[index];
    };
    const remove = (index: number) => {
      if (JSON.parse(at(index)).pinned) throw Error('请先取消置顶');
      items.splice(index, 1);
    };
    if (action.kind === 'repair') {
      if (!current.damaged) throw Error('没有需要清理的记录');
    } else {
      if (current.damaged) throw Error('请先处理异常记录');
      if (action.kind === 'add') {
        if (items.length > snapshotLimit) throw Error('快照超出上限，请先整理');
        if (items.length === snapshotLimit) {
          if (action.replace === undefined) throw Error('请选择要替换的快照');
          remove(action.replace);
        } else if (action.replace !== undefined) throw Error('无需替换快照');
        const raw = describe(
          cleanSnapshot(action.raw, id),
          action.title,
          action.pinned,
        );
        cleanSnapshot(raw, id);
        items.unshift(raw);
      } else if (action.kind === 'edit') {
        const raw = describe(at(action.index), action.title, action.pinned);
        cleanSnapshot(raw, id);
        items[action.index] = raw;
      } else remove(action.index);
    }
    const source = JSON.stringify(items);
    if (db.getItem(key) !== current.source)
      throw Error('快照列表已变化，请重新读取');
    if (source !== current.source) db.setItem(key, source);
    if (db.getItem(key) !== source) throw Error('无法确认保存结果，请重新读取');
    return {source, items, damaged: false};
  }
  return {read, change};
}

// Compare only physical switch addresses. Never expose macro text in summaries.
export function snapshotHistory(archive: SnapshotList) {
  const rows = describeSnapshots(archive).sort(
    (a, b) => Date.parse(b.data.created) - Date.parse(a.data.created),
  );
  return rows.map((row, i) => {
    const a = row.data,
      b = rows[i + 1]?.data;
    if (!b) return {...row, delta: '最早记录'};
    if (
      a.layers.length !== b.layers.length ||
      (a.snapshotProtocol &&
        b.snapshotProtocol &&
        a.snapshotProtocol !== b.snapshotProtocol)
    )
      return {...row, delta: '版本或层数不同'};
    let changed = 0;
    for (let l = 0; l < a.layers.length; l++)
      for (const k of switches.geometry) {
        const pos = k.row * 16 + k.col;
        if (a.layers[l][pos] !== b.layers[l][pos]) changed++;
      }
    const delta: string[] = [];
    if (changed) delta.push(changed + ' 处键位');
    if (a.macros && b.macros) {
      const count = Array.from(
        {length: Math.max(a.macros.length, b.macros.length)},
        (_, j) => a.macros[j] !== b.macros[j],
      ).filter(Boolean).length;
      if (count) delta.push(count + ' 个宏槽');
    } else if (a.macros || b.macros) delta.push('宏记录范围不同');
    if (a.lighting && b.lighting) {
      if (a.lighting.join() !== b.lighting.join()) delta.push('灯光变化');
    } else if (a.lighting || b.lighting) delta.push('灯光记录范围不同');
    if (a.splits !== b.splits)
      delta.push(
        a.splits === undefined || b.splits === undefined
          ? '布局记录范围不同'
          : '分键变化',
      );
    return {...row, delta: delta.join(' · ') || '配置未变'};
  });
}
