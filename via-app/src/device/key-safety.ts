import type {Change} from './keymap';
type Codes = Record<string, number>;
type Position = {row: number; col: number};
const families = [
  'MOMENTARY',
  'LAYER_TAP',
  'LAYER_MOD',
  'TO',
  'DEF_LAYER',
  'TOGGLE_LAYER',
  'ONE_SHOT_LAYER',
  'LAYER_TAP_TOGGLE',
];
function inRange(n: number, keys: Codes, family: string) {
  const base = '_QK_' + family;
  return n >= keys[base] && n <= keys[base + '_MAX'];
}
export function macroIndex(n: number, keys: Codes) {
  return inRange(n, keys, 'MACRO') ? n - keys._QK_MACRO : undefined;
}
function transition(n: number, keys: Codes) {
  const family = families.find((f) => inRange(n, keys, f));
  if (!family) return;
  const value = n - keys['_QK_' + family];
  const target =
    family === 'LAYER_TAP'
      ? value >> 8
      : family === 'LAYER_MOD'
        ? Math.floor(value / (keys._QK_LAYER_MOD_MASK + 1))
        : value;
  return {family, target};
}
export type BindingLimits = {layers: number; custom: number; macros?: number};
// Check the encoded value as well as the expression, including raw hex input.
export function bindingError(n: number, keys: Codes, limits: BindingLimits) {
  const layer = transition(n, keys)?.target;
  if (layer !== undefined && layer >= limits.layers)
    return `当前键盘没有 L${layer} 层`;
  if (inRange(n, keys, 'KB') && n - keys._QK_KB >= limits.custom)
    return '当前键盘没有这个自定义功能';
  const slot = macroIndex(n, keys);
  if (slot !== undefined) {
    if (limits.macros === undefined) return '请先读取宏槽位';
    if (slot >= limits.macros) return `当前键盘没有 M${slot} 宏槽位`;
  }
}
export function systemKeyWarning(n: number, keys: Codes) {
  if (n === keys.RESET || n === keys.QK_BOOT) return '按下此键可能进入引导模式';
  if (n === keys.QK_CLEAR_EEPROM || n === keys.EE_CLR)
    return '按下此键可能清空键盘设置';
}
function routes(data: number[][], indices: number[], keys: Codes) {
  return data.map((row) =>
    indices
      .map((i) => transition(row[i], keys))
      .filter((x): x is NonNullable<typeof x> => !!x),
  );
}
function reachable(graph: ReturnType<typeof routes>, base: number) {
  const seen = new Set([base]);
  for (const layer of seen) {
    for (const {target} of graph[layer] ?? [])
      if (graph[target]) seen.add(target);
  }
  return seen;
}
// These are warnings, not write restrictions. Evaluate the final layout, not
// each intermediate edit. Ignore holes in the matrix and pre-existing orphans.
export function keyRisks(
  before: number[][],
  changes: Change[],
  geometry: Position[],
  cols: number,
  keys: Codes,
  macros?: string[],
  previousMacros?: string[],
  macroGeometry: Position[] = geometry,
) {
  if (!before.length || !cols || (!changes.length && !previousMacros))
    return [];
  const after = before.map((row) => row.slice());
  const indices = geometry.map((p) => p.row * cols + p.col);
  const warnings = new Set<string>();
  const special: Record<number, string> = {
    0: '2.4G 模式',
    1: '蓝牙 1',
    2: '蓝牙 2',
    3: '蓝牙 3',
    4: '切换连接模式',
    6: '切换 Win / Mac',
    15: '显示电量',
  };
  const warnMacro = (code: number) => {
    const index = macroIndex(code, keys);
    if (index === undefined) return;
    if (!macros) warnings.add('未能核对宏内容，请先检查宏管理');
    else if (index >= macros.length)
      warnings.add('宏槽位 M' + index + ' 不存在');
    else if (!macros[index])
      warnings.add('M' + index + ' 是空宏，绑定后不会执行操作');
  };
  for (const item of changes) {
    const {from, to, row, col, layer, name} = item;
    after[layer][row * cols + col] = to;
    if (from === to) continue;
    const system = systemKeyWarning(to, keys);
    if (system) warnings.add(`L${layer} · ${name} ${system}`);
    const action = special[from - keys._QK_KB];
    if (action) warnings.add(`L${layer} · ${name} 将覆盖「${action}」`);
    const next = transition(to, keys);
    if (next && next.target >= before.length)
      warnings.add(`L${layer} · ${name} 指向不存在的 L${next.target}`);
    warnMacro(to);
  }
  if (previousMacros && macros) {
    const checked = macroGeometry.map((p) => p.row * cols + p.col);
    for (const row of after)
      for (const i of checked) {
        const slot = macroIndex(row[i], keys);
        if (slot !== undefined && previousMacros[slot] && !macros[slot])
          warnMacro(row[i]);
      }
  }
  const initial = routes(before, indices, keys),
    final = routes(after, indices, keys);
  const hold = (edge: {family: string}) =>
    ['MOMENTARY', 'LAYER_TAP', 'LAYER_MOD', 'LAYER_TAP_TOGGLE'].includes(
      edge.family,
    );
  for (let l = 0; l < initial.length; l++) {
    const targets = new Set(initial[l].filter(hold).map((x) => x.target));
    for (const target of targets) {
      const n = initial[l].filter((x) => hold(x) && x.target === target).length;
      const m = final[l].filter((x) => hold(x) && x.target === target).length;
      if (m < n)
        warnings.add(
          m === 0
            ? `L${l} 到 L${target} 的最后一个 Fn 入口将被移除`
            : `L${l} 到 L${target} 的 Fn 入口将减少至 ${m} 个`,
        );
    }
  }
  // Windows and Mac have separate base layers in the four-layer Crush layout.
  for (const root of before.length === 4 ? [0, 2] : [0]) {
    const was = reachable(initial, root),
      now = reachable(final, root);
    for (const layer of was)
      if (!now.has(layer)) warnings.add(`从 L${root} 将无法切换到 L${layer}`);
  }
  return [...warnings];
}

export function restoreScope(
  current: number[][],
  source: number[][],
  layer: number,
  position?: number,
) {
  const result = current.map((row) => row.slice());
  if (!source[layer] || source[layer].length !== current[layer]?.length)
    throw Error('方案与当前键盘层不匹配');
  if (position === undefined) result[layer] = source[layer].slice();
  else {
    if (
      !Number.isInteger(position) ||
      position < 0 ||
      position >= source[layer].length
    )
      throw Error('键位无效');
    result[layer][position] = source[layer][position];
  }
  return result;
}
