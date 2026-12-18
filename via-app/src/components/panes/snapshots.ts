import {assertImportIdle, local} from '../../library/local';
import {snapshotList} from '../../library/snapshot';
import {
  validProgress,
  type RestoreStage,
  type RestoreProgress,
} from '../../device/restore';
export type Recovery = {
  raw: string;
  stage: RestoreStage;
  progress?: RestoreProgress;
  accepted?: true;
};
function validSnapshot(raw: unknown, id: number): raw is string {
  try {
    if (typeof raw !== 'string') return false;
    const item = JSON.parse(raw);
    return (
      item?.vendorProductId === id &&
      Array.isArray(item.layers) &&
      typeof item.created === 'string' &&
      Number.isFinite(Date.parse(item.created))
    );
  } catch {
    return false;
  }
}
export function snapshots(
  id: number,
  db: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = local,
) {
  const undo = 'kp.recovery.' + id;
  function parseRecovery(text: string | null): Recovery | null {
    if (text === null) return null;
    const item = JSON.parse(text);
    if (
      !validSnapshot(item?.raw, id) ||
      !['键位', '宏', '灯光', '完成'].includes(item.stage) ||
      (item.accepted !== undefined &&
        (item.accepted !== true || item.stage !== '完成')) ||
      (item.progress !== undefined && !validProgress(item.progress))
    )
      throw Error('恢复记录异常');
    return item;
  }
  function recovery() {
    return parseRecovery(db.getItem(undo));
  }
  function persist(record: Recovery) {
    const encoded = JSON.stringify(record);
    db.setItem(undo, encoded);
    if (db.getItem(undo) !== encoded) throw Error('无法确认本机恢复记录');
    return record;
  }
  function same(a: Recovery | null, b: Recovery | null) {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  function checkpoint(
    raw: string,
    stage: RestoreStage,
    progress?: RestoreProgress,
    expected?: Recovery | null,
  ): Recovery {
    try {
      const prior = recovery();
      if (expected !== undefined && !same(expected, prior)) throw Error();
      const record = {
        raw: prior && prior.stage !== '完成' ? prior.raw : raw,
        stage,
        ...(progress ? {progress} : {}),
      };
      if (
        !validSnapshot(record.raw, id) ||
        (progress && !validProgress(progress))
      )
        throw Error();
      return persist(record);
    } catch {
      throw Error('恢复点保存失败，已停止写入，请检查本机存储');
    }
  }
  const manual = snapshotList(id, db);
  return {
    read: manual.read,
    change(...args: Parameters<typeof manual.change>) {
      assertImportIdle(db);
      return manual.change(...args);
    },
    inspectRecovery() {
      let source: string | null | undefined;
      try {
        source = db.getItem(undo);
        return {source, record: parseRecovery(source), invalid: false};
      } catch {
        return {source, record: undefined, invalid: source !== undefined};
      }
    },
    recovery,
    checkpoint,
    keep(expected: Recovery) {
      const previous = recovery();
      if (!previous || previous.stage === '完成' || !same(expected, previous))
        throw Error('恢复记录已变化，请重新读取');
      return persist({raw: previous.raw, stage: '完成', accepted: true});
    },
    clearInvalid(expected?: string | null) {
      const current = db.getItem(undo);
      if (expected !== undefined && current !== expected)
        throw Error('恢复记录已变化');
      try {
        parseRecovery(current);
      } catch {
        if (db.getItem(undo) !== current) throw Error('恢复记录已变化');
        db.removeItem(undo);
        if (db.getItem(undo) !== null) throw Error('无法清除恢复记录');
        return;
      }
      throw Error('恢复记录已变化，请重新读取');
    },
  };
}
