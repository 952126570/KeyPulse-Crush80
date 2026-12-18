import {local} from './local';
import type {TransferPair} from '../device/transfer';
import {layoutKey, readProfiles} from './key-profiles';
import {
  describeSnapshots,
  readSnapshots,
  snapshotKey,
  validTitle,
} from './snapshot';
import {hexKey} from '../utils/advanced-keys';

type Reader = Pick<Storage, 'getItem'>;
export type TransferItem = {
  kind: 'snapshot' | 'layout';
  title: string;
  time: string;
  pinned: boolean;
  read: () => string;
  current: () => boolean;
};
function checkSource(
  db: Reader,
  key: string,
  source: string | null | undefined,
) {
  return () => {
    try {
      return source !== undefined && db.getItem(key) === source;
    } catch {
      return false;
    }
  };
}
// Only the explicit manual namespaces are read. Never enumerate the store,
// fall back to a different protocol, or look up a recovery journal or draft.
export function transferItems(
  pair: TransferPair,
  layers: number,
  db: Reader = local,
) {
  const items: TransferItem[] = [];
  const issues: string[] = [];
  const snapshots = readSnapshots(pair.source, db);
  const current = checkSource(db, snapshotKey(pair.source), snapshots.source);
  if (snapshots.damaged) issues.push('未能读取全部快照');
  let skipped = 0;
  for (const {raw, data: obj, time, pinned, title} of describeSnapshots(
    snapshots,
  )) {
    if (
      obj.layers.length !== layers ||
      (obj.snapshotProtocol !== undefined &&
        obj.snapshotProtocol !== pair.protocol)
    ) {
      skipped++;
      continue;
    }
    items.push({
      kind: 'snapshot',
      title: title || '未命名',
      time,
      pinned,
      read: () => raw,
      current,
    });
  }
  items.sort((a, b) => Number(b.pinned) - Number(a.pinned));
  if (skipped) issues.push(`${skipped} 份快照的层数或协议不匹配`);
  const key = layoutKey(pair.source, pair.protocol, layers, 128);
  try {
    const source = db.getItem(key);
    const matches = checkSource(db, key, source);
    const profiles = readProfiles(source, layers, 128);
    for (const profile of profiles) {
      if (
        !validTitle(profile.name) ||
        profile.name.length > 24 ||
        !Number.isSafeInteger(profile.time) ||
        profile.time < 0 ||
        profile.time > 8640000000000000
      )
        throw Error();
    }
    for (const profile of profiles) {
      items.push({
        kind: 'layout',
        title: profile.name,
        time: new Date(profile.time).toLocaleString('zh-CN', {hour12: false}),
        pinned: false,
        current: matches,
        read: () =>
          JSON.stringify({
            schemaVersion: 1,
            vendorProductId: pair.source,
            snapshotProtocol: pair.protocol,
            splits: profile.splits,
            layers: profile.layout.map((row) => row.map(hexKey)),
          }),
      });
    }
  } catch {
    issues.push('无法读取键位方案');
  }
  return {items, issues};
}
