import {assertImportIdle, local} from './local';
import {viaSnapshot, describeSnapshots, type SnapshotList} from './snapshot';
export type RequestProfile = {name: string; current: () => boolean} & (
  | {kind: 'snapshot'; raw: string}
  | {kind: 'layout'; splits?: number; layout: number[][]}
  | {kind: 'light'; lighting: number[]}
);
export function contentKey(raw: string) {
  const x = JSON.parse(raw);
  return JSON.stringify([x.vendorProductId, x.layers, x.macros, x.lighting]);
}
export function matchingSnapshot(
  raw: string | undefined,
  current: string,
  protocol: number,
) {
  if (!raw) return false;
  const data = JSON.parse(raw);
  return (
    (data.snapshotProtocol === undefined ||
      data.snapshotProtocol === protocol) &&
    contentKey(raw) === current
  );
}
export function shareLayout(raw: string) {
  const {schemaVersion, name, vendorProductId, layers, lighting, encoders} =
    JSON.parse(viaSnapshot(raw));
  return JSON.stringify({
    schemaVersion,
    name,
    vendorProductId,
    layers,
    lighting,
    encoders,
  });
}
// Local links point to an immutable snapshot, never its changeable shelf position.
// A checksum avoids duplicating potentially sensitive macros in rule storage.
export function identity(raw: string) {
  const x = JSON.parse(raw);
  const data = viaSnapshot(raw);
  let n = 2166136261;
  for (let i = 0; i < data.length; i++)
    n = Math.imul(n ^ data.charCodeAt(i), 16777619);
  return x.created + '@' + (n >>> 0).toString(16);
}
export type Link = {exe: string; target: string};
export function validApp(exe: string) {
  return (
    exe.length <= 255 &&
    exe === exe.trim().toLowerCase() &&
    exe !== 'keypulse.exe' &&
    /^[^\\/:*?"<>|\u0000-\u001f]+\.exe$/.test(exe)
  );
}
export function linkBook(
  id: number,
  protocol: number,
  db: Pick<Storage, 'getItem' | 'setItem'> = local,
) {
  const key = `kp.suggestions.${id}.${protocol}`;
  const read = () => {
    try {
      const source = db.getItem(key);
      const items: Link[] = JSON.parse(source ?? '[]');
      if (
        !Array.isArray(items) ||
        items.length > 64 ||
        items.some(
          (v) =>
            typeof v?.exe !== 'string' ||
            !validApp(v.exe) ||
            typeof v.target !== 'string' ||
            v.target.length > 96,
        ) ||
        new Set(items.map((v) => v.exe)).size !== items.length
      )
        throw Error();
      return {source, items};
    } catch {
      return {source: undefined, items: [] as Link[]};
    }
  };
  return {
    read,
    change(before: ReturnType<typeof read>, exe: string, target?: string) {
      assertImportIdle(db);
      const now = read();
      if (now.source === undefined || now.source !== before.source)
        throw Error('应用关联已变化，请重新打开');
      if (!validApp(exe)) throw Error('请输入应用文件名，如 code.exe');
      const items = now.items.filter((x) => x.exe !== exe);
      if (target) {
        if (items.length >= 64 || target.length > 96)
          throw Error('无法添加更多关联');
        items.push({exe, target});
      }
      const text = JSON.stringify(items);
      db.setItem(key, text);
      if (db.getItem(key) !== text) throw Error('关联未保存');
      return read();
    },
  };
}
export function localProfiles(archive: SnapshotList, protocol: number) {
  return describeSnapshots(archive)
    .filter(
      ({data}) =>
        data.snapshotProtocol === undefined ||
        data.snapshotProtocol === protocol,
    )
    .map((row) => ({...row, token: identity(row.raw)}))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned));
}
export function resolveLink(
  rows: ReturnType<typeof localProfiles>,
  token?: string,
) {
  const matches = rows.filter((row) => row.token === token);
  return matches.length === 1 ? matches[0] : undefined;
}
