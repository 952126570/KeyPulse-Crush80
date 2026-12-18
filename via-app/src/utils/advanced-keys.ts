const modCodes = {
  QK_LCTL: 0x0100,
  QK_LSFT: 0x0200,
  QK_LALT: 0x0400,
  QK_LGUI: 0x0800,
  QK_RMODS_MIN: 0x1000,
  QK_RCTL: 0x1100,
  QK_RSFT: 0x1200,
  QK_RALT: 0x1400,
  QK_RGUI: 0x1800,
};

const modMasks = {
  MOD_LCTL: 0x0001,
  MOD_LSFT: 0x0002,
  MOD_LALT: 0x0004,
  MOD_LGUI: 0x0008,
  MOD_RCTL: 0x0011,
  MOD_RSFT: 0x0012,
  MOD_RALT: 0x0014,
  MOD_RGUI: 0x0018,
  MOD_HYPR: 0x000f,
  MOD_MEH: 0x0007,
};

const topLevelMacroToValue = {
  MT: '_QK_MOD_TAP', // MT(mod, kc)
  LT: '_QK_LAYER_TAP', // LT(layer, kc)
  LM: '_QK_LAYER_MOD', // LM(layer, mod)
  TO: '_QK_TO', // TO(layer)
  MO: '_QK_MOMENTARY', // MO(layer)
  DF: '_QK_DEF_LAYER', //DF(layer)
  TG: '_QK_TOGGLE_LAYER', //  TG(layer)
  OSL: '_QK_ONE_SHOT_LAYER', // OSL(layer)
  OSM: '_QK_ONE_SHOT_MOD', //OSM(mod)
  TT: '_QK_LAYER_TAP_TOGGLE', // TT(layer)
  CUSTOM: '_QK_KB', // CUSTOM(n)
  MACRO: '_QK_MACRO', // MACRO(n)
};

const modifierKeyToValue = {
  LCTL: modCodes.QK_LCTL,
  C: modCodes.QK_LCTL,
  LSFT: modCodes.QK_LSFT,
  S: modCodes.QK_LSFT,
  LALT: modCodes.QK_LALT,
  A: modCodes.QK_LALT,
  LGUI: modCodes.QK_LGUI,
  LCMD: modCodes.QK_LGUI,
  LWIN: modCodes.QK_LGUI,
  G: modCodes.QK_LGUI,
  RCTL: modCodes.QK_RCTL,
  RSFT: modCodes.QK_RSFT,
  ALGR: modCodes.QK_RALT,
  RALT: modCodes.QK_RALT,
  RCMD: modCodes.QK_RGUI,
  RWIN: modCodes.QK_RGUI,
  RGUI: modCodes.QK_RGUI,
  SCMD: modCodes.QK_LSFT | modCodes.QK_LGUI,
  SWIN: modCodes.QK_LSFT | modCodes.QK_LGUI,
  SGUI: modCodes.QK_LSFT | modCodes.QK_LGUI,
  LSG: modCodes.QK_LSFT | modCodes.QK_LGUI,
  LAG: modCodes.QK_LALT | modCodes.QK_LGUI,
  RSG: modCodes.QK_RSFT | modCodes.QK_RGUI,
  RAG: modCodes.QK_RALT | modCodes.QK_RGUI,
  LCA: modCodes.QK_LCTL | modCodes.QK_LALT,
  LSA: modCodes.QK_LSFT | modCodes.QK_LALT,
  SAGR: modCodes.QK_RSFT | modCodes.QK_RALT,
  RSA: modCodes.QK_RSFT | modCodes.QK_RALT,
  RCS: modCodes.QK_RCTL | modCodes.QK_RSFT,
  LCAG: modCodes.QK_LCTL | modCodes.QK_LALT | modCodes.QK_LGUI,
  MEH: modCodes.QK_LCTL | modCodes.QK_LALT | modCodes.QK_LSFT,
  HYPR:
    modCodes.QK_LCTL | modCodes.QK_LALT | modCodes.QK_LSFT | modCodes.QK_LGUI,
};

type Codes = Record<string, number>;
type Action = keyof typeof topLevelMacroToValue;
export type KeyResult =
  {value: number; error?: never} | {error: string; value?: never};
const owns = (table: object, name: string) =>
  Object.prototype.hasOwnProperty.call(table, name);
export const hexKey = (n: number) =>
  '0x' + n.toString(16).toUpperCase().padStart(4, '0');
export const modifierNames = ['CTL', 'SFT', 'ALT', 'GUI'];
export function modifiers(mask: number) {
  return modifierNames.flatMap((name, i) =>
    mask & (1 << i) ? [(mask & 16 ? 'R' : 'L') + name] : [],
  );
}
export function wrapModifiers(names: string[], code: string) {
  return names.reduceRight((inner, name) => `${name}(${inner})`, code);
}
function basic(name: string, keys: Codes) {
  return !name.startsWith('_') &&
    owns(keys, name) &&
    Number.isInteger(keys[name])
    ? keys[name]
    : undefined;
}
function mergeMods(masks: number[]) {
  if (masks.some((m) => !m) || masks.some((m) => (m & 16) !== (masks[0] & 16)))
    return 0;
  return masks.reduce((a, b) => a | b, 0);
}
const invalidMods = {error: '请选择同一侧的有效修饰键'};
const invalidKey = {error: '主键必须是有效的单字节基础键'};
const invalidFormat = {error: '请检查键码名称、括号和参数'};

// Parse the complete expression before packing fields. A truncated field can
// silently select a different operation, layer or macro.
export function parseKeycode(input: string, keys: Codes): KeyResult {
  if (input.length > 256) return {error: '键码表达式过长'};
  let text = input.trim().toUpperCase();
  if (!text) return {error: '请输入键码'};
  if (text.startsWith('0X'))
    return /^0X[0-9A-F]{1,4}$/.test(text)
      ? {value: Number(text)}
      : {error: '0x 后需要 1 至 4 位十六进制数字'};
  const direct = basic(input.trim(), keys) ?? basic(text, keys);
  if (direct !== undefined) return {value: direct};
  const nested: number[] = [];
  while (true) {
    const call = /^([A-Z]+)\s*\((.*)\)$/.exec(text);
    if (!call) break;
    const name = call[1];
    if (!owns(modifierKeyToValue, name)) break;
    nested.push(
      modifierKeyToValue[name as keyof typeof modifierKeyToValue] >> 8,
    );
    text = call[2].trim();
  }
  if (nested.length) {
    const main = basic(text, keys),
      mask = mergeMods(nested);
    if (!mask) return invalidMods;
    if (main === undefined || main > 255) return invalidKey;
    return {value: (mask << 8) | main};
  }
  const match = /^([A-Z]+)\s*\(([^()]*)\)$/.exec(text);
  if (!match || !owns(topLevelMacroToValue, match[1])) return invalidFormat;
  const action = match[1] as Action;
  const family = topLevelMacroToValue[action],
    base = keys[family],
    max = keys[family + '_MAX'];
  if (!Number.isInteger(base) || !Number.isInteger(max))
    return {error: '当前协议不支持此操作'};
  const args = match[2].split(',').map((s) => s.trim());
  if (
    args.length !== (['MT', 'LT', 'LM'].includes(action) ? 2 : 1) ||
    args.some((s) => !s)
  )
    return invalidFormat;
  let index = 0,
    mask = 0,
    main = 0;
  if (action !== 'MT' && action !== 'OSM') {
    if (!/^\d+$/.test(args[0])) return {error: '层号或槽位必须为非负整数'};
    index = Number(args[0]);
    const limit = action === 'LT' || action === 'LM' ? 15 : max - base;
    if (index > limit) return {error: `编号超出范围（0–${limit}）`};
  }
  if (action === 'MT' || action === 'OSM' || action === 'LM') {
    const names = args[action === 'LM' ? 1 : 0].split('|').map((s) => s.trim());
    mask = mergeMods(
      names.map((s) =>
        owns(modMasks, s) ? modMasks[s as keyof typeof modMasks] : 0,
      ),
    );
    if (!mask) return invalidMods;
    if (action === 'LM' && mask > keys._QK_LAYER_MOD_MASK)
      return {error: '当前协议不支持此层修饰键'};
  }
  if (action === 'MT' || action === 'LT') {
    const n = basic(args[1], keys);
    if (n === undefined || n > 255) return invalidKey;
    main = n;
  }
  const offset =
    action === 'MT'
      ? mask * 256 + main
      : action === 'LT'
        ? index * 256 + main
        : action === 'LM'
          ? index * (keys._QK_LAYER_MOD_MASK + 1) + mask
          : action === 'OSM'
            ? mask
            : index;
  const value = base + offset;
  return Number.isInteger(value) && value <= max ? {value} : invalidFormat;
}

export function advancedStringToKeycode(input: string, keys: Codes) {
  return input.includes('(') ? (parseKeycode(input, keys).value ?? 0) : 0;
}

type Binding = {
  action: Action | 'combo';
  index: number;
  mask: number;
  main?: string;
};
const families = Object.entries(topLevelMacroToValue) as [Action, string][];
export function decodeAdvanced(
  n: number,
  keys: Codes,
  reverse: Record<number, string>,
): Binding | undefined {
  const combo = n >= keys._QK_MODS && n <= keys._QK_MODS_MAX;
  const family = families.find(
    ([, base]) => n >= keys[base] && n <= keys[base + '_MAX'],
  );
  if (!combo && !family) return;
  const action = combo ? 'combo' : family![0];
  const v = combo ? n : n - keys[family![1]];
  const main = reverse[v & 255];
  if (action === 'combo' || action === 'LT' || action === 'MT') {
    if (!main || basic(main, keys) !== (v & 255)) return;
    if (action === 'LT') return {action, index: v >> 8, mask: 0, main};
    if (!((v >> 8) & 15)) return;
    return {action, index: 0, mask: v >> 8, main};
  }
  if (action === 'LM' || action === 'OSM') {
    const mask = action === 'LM' ? v & keys._QK_LAYER_MOD_MASK : v;
    if (!(mask & 15) || mask > 31) return;
    return {
      action,
      index:
        action === 'LM' ? Math.floor(v / (keys._QK_LAYER_MOD_MASK + 1)) : 0,
      mask,
    };
  }
  return {action, index: v, mask: 0};
}
export function advancedKeycodeToString(
  n: number,
  keys: Codes,
  reverse: Record<number, string>,
): string | null {
  const binding = decodeAdvanced(n, keys, reverse);
  if (!binding) return null;
  const {action, index, mask, main} = binding;
  const names = modifiers(mask),
    mods = names.map((s) => 'MOD_' + s).join(' | ');
  switch (action) {
    case 'combo':
      return wrapModifiers(names, main!);
    case 'MT':
      return `MT(${mods},${main})`;
    case 'LT':
      return `LT(${index},${main})`;
    case 'LM':
      return `LM(${index},${mods})`;
    case 'OSM':
      return `OSM(${mods})`;
    default:
      return `${action}(${index})`;
  }
}
export function anyKeycodeToString(
  n: number,
  keys: Codes,
  reverse: Record<number, string>,
) {
  const name = reverse[n];
  return name && basic(name, keys) === n
    ? name
    : (advancedKeycodeToString(n, keys, reverse) ?? hexKey(n));
}

// Older KeyPulse snapshots printed both the left and right spelling for
// every right-hand bit. Accept only that exact serializer output on import.
export function parseSnapshotKey(input: string, keys: Codes): KeyResult {
  const result = parseKeycode(input, keys);
  if (!result.error || input.length > 256) return result;
  const match =
    /^(MT\(|OSM\(|LM\(\d+,)(MOD_L[A-Z]+(?: \| MOD_[LR][A-Z]+)+)([,)].*)$/.exec(
      input,
    );
  if (!match) return result;
  const names = match[2].split(' | '),
    left = names.filter((s) => s.startsWith('MOD_L'));
  const right = left.map((s) => s.replace('MOD_L', 'MOD_R'));
  if ([...left, ...right].join(' | ') !== match[2]) return result;
  return parseKeycode(match[1] + right.join(' | ') + match[3], keys);
}
