import {local} from '../library/local';
// The VIA macro area is rewritten as a whole. Persist only the previous used
// bytes, only until verified. An unfinished operation never replays on connect.
type Device = {vendorProductId: number; protocol: number};
type StoragePort = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type MacroImage = {size: number; count: number; bytes: number[]};
export type MacroPort = {
  active: () => boolean;
  read: () => Promise<MacroImage>;
  write: (image: MacroImage) => Promise<void>;
};
const id = (device: Device) =>
  `kp.macroPending.v1.${device.vendorProductId}.${device.protocol}`;
function validate(image: MacroImage) {
  if (
    !image ||
    !Number.isInteger(image.count) ||
    image.count < 1 ||
    image.count > 255 ||
    !Number.isInteger(image.size) ||
    image.size > 65535 ||
    !Array.isArray(image.bytes) ||
    image.bytes.length < image.count ||
    image.bytes.length > image.size ||
    image.bytes.at(-1) !== 0 ||
    !image.bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)
  )
    throw Error('宏数据不完整，已停止写入');
}
function same(actual: MacroImage, expected: MacroImage) {
  return (
    actual.size === expected.size &&
    actual.count === expected.count &&
    actual.bytes.length === actual.size &&
    expected.bytes.every((b, i) => actual.bytes[i] === b) &&
    actual.bytes.at(-1) === 0
  );
}
function check(io: MacroPort) {
  if (!io.active()) throw Error('设备已切换，请重新连接原键盘');
}
async function writeVerified(io: MacroPort, image: MacroImage) {
  check(io);
  await io.write(image);
  check(io);
  const actual = await io.read();
  check(io);
  if (!same(actual, image)) throw Error('宏回读未确认');
}
export const unreadableMacro = '无法读取宏恢复记录，请检查本地存储后重试';
export function macroStatus(
  device?: Device | null,
  db: Pick<Storage, 'getItem'> = local,
) {
  try {
    return device && db.getItem(id(device)) !== null ? 'pending' : 'clear';
  } catch {
    return 'unavailable';
  }
}
export function hasPendingMacro(device?: Device | null) {
  return macroStatus(device) === 'pending';
}
export function macroJournal(device: Device, storage: StoragePort = local) {
  const key = id(device);
  function source() {
    try {
      return storage.getItem(key);
    } catch {
      throw Error(unreadableMacro);
    }
  }
  function get(text = source()): MacroImage {
    if (!text) throw Error('没有可用的宏恢复点');
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw Error('宏恢复点损坏');
    }
    if (data?.key !== key) throw Error('宏恢复点与设备不符');
    validate(data.before);
    return data.before;
  }
  function match(expected: string | null) {
    if (expected === null || source() !== expected)
      throw Error('宏恢复记录已变化，请重新核对');
  }
  function clear(expected: string | null) {
    match(expected);
    try {
      storage.removeItem(key);
      if (source() !== null) throw Error();
    } catch {
      throw Error('未能清除宏恢复点，请检查本地存储');
    }
  }
  return {
    get,
    source,
    clear,
    async save(io: MacroPort, before: MacroImage, bytes: number[]) {
      const next = {...before, bytes};
      validate(before);
      validate(next);
      check(io);
      if (source() !== null) throw Error('请先在宏管理中处理上次未确认的写入');
      const current = await io.read();
      check(io);
      if (!same(current, before))
        throw Error('宏已变化或读取不完整，请重新连接后核对');
      if (same(current, next)) return;
      const encoded = JSON.stringify({key, before});
      try {
        if (source() !== null) throw Error();
        storage.setItem(key, encoded);
        if (storage.getItem(key) !== encoded) throw Error();
      } catch {
        throw Error('无法保存宏恢复点，已停止写入');
      }
      try {
        await writeVerified(io, next);
      } catch {
        throw Error('宏写入未确认，已保留恢复点，请连接原键盘后核对');
      }
      clear(encoded);
    },
    // Caller validates the saved bytes with the active protocol codec and
    // obtains explicit confirmation. A different physical board may share IDs.
    async restore(io: MacroPort, previous: MacroImage) {
      check(io);
      const encoded = source();
      const before = get(encoded);
      if (
        before.size !== previous.size ||
        before.count !== previous.count ||
        before.bytes.join() !== previous.bytes.join()
      )
        throw Error('恢复点已变化');
      const current = await io.read();
      check(io);
      if (
        current.size !== before.size ||
        current.count !== before.count ||
        current.bytes.length !== before.size
      )
        throw Error('宏区容量或槽位与恢复点不符');
      match(encoded);
      if (!same(current, before)) await writeVerified(io, before);
      clear(encoded);
    },
  };
}
