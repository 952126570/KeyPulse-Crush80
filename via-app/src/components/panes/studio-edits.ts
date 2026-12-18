export type KeySource = {key: number} | {code: number};
export function editPhysical(
  layer: number[],
  positions: number[],
  operation:
    {from: KeySource; target: number; copy: boolean} | {paste: number[]},
) {
  const next = layer.slice();
  const valid = (v: number) => Number.isInteger(v) && v >= 0 && v <= 65535;
  if (
    positions.some(
      (i) =>
        !Number.isInteger(i) || i < 0 || i >= layer.length || !valid(layer[i]),
    ) ||
    new Set(positions).size !== positions.length
  )
    throw Error('键盘布局无效');
  if ('paste' in operation) {
    if (operation.paste.length !== positions.length)
      throw Error('键位数量不匹配');
    positions.forEach((pos, i) => {
      if (!valid(operation.paste[i])) throw Error('键码无效');
      next[pos] = operation.paste[i];
    });
  } else {
    const {from, target, copy} = operation;
    const dest = positions[target];
    if (dest === undefined) throw Error('未知目标键');
    if ('key' in from) {
      const pos = positions[from.key];
      if (pos === undefined) throw Error('未知来源键');
      next[dest] = layer[pos];
      if (!copy) next[pos] = layer[dest];
    } else {
      if (!valid(from.code)) throw Error('键码无效');
      next[dest] = from.code;
    }
  }
  return next;
}
export function comboSide(keys: string[]) {
  const left = keys.some((k) => k.endsWith('Left')),
    right = keys.some((k) => k.endsWith('Right'));
  if (left && right) throw Error('左右修饰键不能混用，请重新录入');
  return right;
}
export function macroNames(id: number, protocol: number) {
  const key = `kp.macroNames.${id}.${protocol}`;
  const read = (): string[] => {
    const data = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (!Array.isArray(data) || data.length > 256) throw Error('宏名称无效');
    return data.map((v) => (typeof v === 'string' ? v.slice(0, 24) : ''));
  };
  return {
    read() {
      try {
        return read();
      } catch {
        return [];
      }
    },
    set(i: number, v: string) {
      if (!Number.isInteger(i) || i < 0 || i >= 256) throw Error('宏槽位无效');
      const data = read();
      data[i] = v.trim().slice(0, 24);
      const text = JSON.stringify(data);
      localStorage.setItem(key, text);
      if (localStorage.getItem(key) !== text) throw Error('宏名称未保存');
      return data;
    },
  };
}
