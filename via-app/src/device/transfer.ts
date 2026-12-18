import {profileFor} from './profiles';
import {macroIndex} from './key-safety';
import type {RestoreSelection} from './restore';

// These two bundled definitions are checked for equality at build time.
// Transport IDs identify layouts, not individual physical keyboards.
const usb = 0x320f5055,
  radio = 0x320f5088;
export function transferPair(
  target: number,
  protocol: number,
  matrix?: {rows: number; cols: number},
) {
  if (protocol !== 11 || matrix?.rows !== 8 || matrix.cols !== 16) return;
  const source = target === usb ? radio : target === radio ? usb : undefined;
  if (!source) return;
  const connection = (id: number) =>
    profileFor({vendorId: id >>> 16, productId: id & 65535})?.connection;
  const from = connection(source),
    to = connection(target);
  if (!from || !to) return;
  return {source, target, protocol, from, to, label: `${from} → ${to}`};
}
export type TransferPair = NonNullable<ReturnType<typeof transferPair>>;
export function restoreRoute(
  source: unknown,
  target: {vendorProductId: number; protocol: number},
  pair: TransferPair | undefined,
  sourceProtocol?: unknown,
) {
  if (sourceProtocol !== undefined && sourceProtocol !== target.protocol)
    throw Error('设备型号或连接协议不匹配');
  if (source === target.vendorProductId) return undefined;
  if (
    !pair ||
    pair.source !== source ||
    pair.target !== target.vendorProductId ||
    pair.protocol !== target.protocol
  )
    throw Error('设备型号或连接协议不匹配');
  return pair.label;
}
export function transferWarnings(
  selection: RestoreSelection,
  keys: Record<string, number>,
  sourceMacros?: string[],
  currentMacros?: string[],
) {
  const warnings = new Set<string>();
  for (const change of selection.keys) {
    const slot = macroIndex(change.to, keys);
    if (slot === undefined || selection.slots.includes(slot)) continue;
    if (!sourceMacros || sourceMacros[slot] !== currentMacros?.[slot])
      warnings.add(`M${slot} 将使用当前键盘的宏内容`);
  }
  return [...warnings];
}
