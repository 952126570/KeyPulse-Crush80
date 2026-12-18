// One serial pass over the existing VIA queue. No matrix, key or macro contents.
const queries = [
  ['协议', 1, []],
  ['键位层', 17, []],
  ['宏槽', 12, []],
  ['宏容量', 13, []],
  ['主灯模式', 8, [3, 2]],
] as const;
export async function checkLink(
  read: (cmd: number, args: number[]) => Promise<number[]>,
  active: () => boolean,
  protocol: number,
  clock = () => performance.now(),
) {
  const times: number[] = [];
  const values: number[] = [];
  for (const [name, cmd, args] of queries) {
    if (!active()) throw Error('检测已取消');
    const start = clock();
    let data: number[];
    try {
      data = await read(cmd, [...args]);
    } catch {
      throw Error(`${name}读取失败，请唤醒键盘或检查连接`);
    }
    if (!active()) throw Error('检测已取消');
    const elapsed = clock() - start;
    if (
      data.length !== 32 ||
      ![cmd, ...args].every((v, i) => data[i] === v) ||
      !data.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)
    )
      throw Error(`${name}回复不匹配`);
    const n =
      cmd === 1 || cmd === 13 ? data[1] * 256 + data[2] : data[1 + args.length];
    if (
      cmd === 1
        ? n !== protocol
        : cmd === 8
          ? n > 18
          : n === 0 || (cmd === 17 && n > 32)
    )
      throw Error(`${name}返回值异常`);
    times.push(elapsed);
    values.push(n);
  }
  const [via, layers, slots, bytes, mode] = values;
  return {
    via,
    layers,
    slots,
    bytes,
    mode,
    median: times.sort((a, b) => a - b)[2],
  };
}
