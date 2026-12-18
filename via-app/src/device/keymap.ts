export type Change = {
  id: string;
  layer: number;
  row: number;
  col: number;
  name: string;
  from: number;
  to: number;
};
type DeviceIO = {
  getKey: (layer: number, row: number, col: number) => Promise<number>;
  setKey: (
    layer: number,
    row: number,
    col: number,
    value: number,
  ) => Promise<number>;
};
// Keep the previous layout intact until every layer from this session is valid.
export async function readBackupLayers(
  expected: number,
  size: number,
  readCount: () => Promise<number>,
  readLayer: (layer: number) => Promise<number[]>,
  active: () => boolean,
) {
  const guard = () => {
    if (!active()) throw Error('设备已切换');
  };
  guard();
  const count = await readCount();
  guard();
  if (!Number.isInteger(count) || count < 1 || count > 32 || count !== expected)
    throw Error('键盘层数已变化，请重新连接');
  const layers = [];
  for (let i = 0; i < count; i++) {
    const keymap = await readLayer(i);
    guard();
    if (
      keymap.length !== size ||
      Array.from(keymap).some(
        (n) => !Number.isInteger(n) || n < 0 || n > 0xffff,
      )
    )
      throw Error(`L${i} 键位读取不完整，请重新读取`);
    layers.push({keymap, isLoaded: true});
  }
  return layers;
}
// Crush 80 firmware 0108 dispatches VIA 0x04 to its default handler.
// Verify one word through the same 0x12 buffer used to load a whole layer.
export function bufferedKeyIO(
  api: Pick<DeviceIO, 'setKey'> & {
    getKeymapBuffer(offset: number, size: number): Promise<number[]>;
  },
  {rows, cols}: {rows: number; cols: number},
  layers: number,
): DeviceIO {
  return {
    async getKey(layer, row, col) {
      if (
        ![layer, row, col].every(Number.isInteger) ||
        layer < 0 ||
        layer >= layers ||
        row < 0 ||
        row >= rows ||
        col < 0 ||
        col >= cols
      )
        throw Error('键位超出设备范围');
      const offset = ((layer * rows + row) * cols + col) * 2;
      const bytes = await api.getKeymapBuffer(offset, 2);
      if (
        bytes.length !== 2 ||
        !bytes.every((b) => Number.isInteger(b) && b >= 0 && b <= 255)
      )
        throw Error('键位回读不完整');
      return (bytes[0] << 8) | bytes[1];
    },
    setKey: (layer, row, col, value) => api.setKey(layer, row, col, value),
  };
}
export async function writeChanges(
  api: DeviceIO,
  changes: Change[],
  active: () => boolean,
  done: (item: Change) => void,
) {
  for (const item of changes) {
    const {layer, row, col, from, to} = item;
    if (!active()) throw Error('设备已断开');
    const before = await api.getKey(layer, row, col);
    if (!active()) throw Error('设备已切换');
    if (before !== to) {
      if (before !== from) throw Error('键位已被其他程序修改，请重新读取');
      await api.setKey(layer, row, col, to);
      if (!active() || (await api.getKey(layer, row, col)) !== to)
        throw Error('键位回读不一致');
    }
    if (!active()) throw Error('设备已切换');
    done(item);
  }
}
