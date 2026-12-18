import type {IMacroAPI} from '../utils/macro-api/macro-api.common';
import {
  RawKeycodeSequenceAction as A,
  type RawKeycodeSequence,
} from '../utils/macro-api/types';

type Codes = Record<string, number>;
export type MacroStep = {
  raw: string;
  start: number;
  kind: 'text' | 'delay' | 'key' | 'down' | 'up';
  label: string;
};
const short: Record<string, string> = {
  LCTL: 'Ctrl',
  LSFT: 'Shift',
  LALT: 'Alt',
  LGUI: 'Win',
  RCTL: '右 Ctrl',
  RSFT: '右 Shift',
  RALT: '右 Alt',
  RGUI: '右 Win',
  ENT: 'Enter',
  SPC: 'Space',
  BSPC: 'Backspace',
};
const nameOf = (code: string) => short[code.slice(3)] ?? code.slice(3);
export function macroKey(code: string, keys: Codes) {
  const n = keys[code];
  return (
    /^KC_[A-Z0-9_]+$/.test(code) &&
    Object.prototype.hasOwnProperty.call(keys, code) &&
    Number.isInteger(n) &&
    n >= 4 &&
    n <= 255
  );
}
// Retain exact source spans for editing. A literal \{ belongs to a text run.
export function macroSteps(text: string) {
  const steps: MacroStep[] = [];
  for (let start = 0; start < text.length;) {
    if (text[start] === '{') {
      const close = text.indexOf('}', start + 1);
      const raw = text.slice(start, close < 0 ? text.length : close + 1);
      const inner = raw.slice(1, -1).trim();
      const kind = /^\d+$/.test(inner)
        ? 'delay'
        : inner.startsWith('+')
          ? 'down'
          : inner.startsWith('-')
            ? 'up'
            : 'key';
      const keys = inner
        .replace(/^[+-]/, '')
        .split(',')
        .map((s) => s.trim().toUpperCase());
      const prefix = kind === 'down' ? '按下 ' : kind === 'up' ? '松开 ' : '';
      const label =
        close < 0
          ? raw
          : kind === 'delay'
            ? inner + ' ms'
            : keys.every((s) => /^KC_\w+$/.test(s))
              ? prefix + keys.map(nameOf).join(' + ')
              : raw;
      steps.push({raw, start, kind, label});
      start += raw.length;
    } else {
      let end = start + 1;
      while (end < text.length && (text[end] !== '{' || text[end - 1] === '\\'))
        end++;
      const raw = text.slice(start, end);
      steps.push({raw, start, kind: 'text', label: raw.replace(/\\\{/g, '{')});
      start = end;
    }
  }
  return steps;
}
export function compileMacro(
  text: string,
  keys: Codes,
  delays: boolean,
): RawKeycodeSequence {
  if (typeof text !== 'string') throw Error('宏格式错误');
  if (/[^\x20-\x7e]/.test(text))
    throw Error('只支持可打印的英文字符和 VIA 键码');
  const result: RawKeycodeSequence = [];
  const held = new Map<number, string>();
  for (const [i, step] of macroSteps(text).entries()) {
    const problem = (message: string) => Error(`第 ${i + 1} 步，${message}`);
    if (step.kind === 'text') {
      result.push([A.CharacterStream, step.label]);
      continue;
    }
    if (!step.raw.endsWith('}') || step.raw.slice(1).includes('{'))
      throw problem('请检查花括号');
    const inner = step.raw.slice(1, -1).trim();
    if (step.kind === 'delay') {
      if (!delays) throw problem('当前协议不支持延时');
      if (inner.length > 4) throw problem('延时上限为 9999 ms');
      result.push([A.Delay, Number(inner)]);
      continue;
    }
    const names = inner
      .replace(/^[+-]/, '')
      .split(',')
      .map((s) => s.trim().toUpperCase());
    if (names.some((s) => !macroKey(s, keys)))
      throw problem('请输入完整的基础键码');
    const ids = names.map((s) => keys[s]);
    if (step.kind !== 'key' && names.length !== 1)
      throw problem('按下或松开只能指定一个键');
    if (new Set(ids).size !== ids.length) throw problem('组合键中有重复按键');
    if (step.kind === 'up') {
      if (!held.delete(ids[0])) throw problem(`${nameOf(names[0])} 尚未按下`);
      result.push([A.Up, names[0]]);
    } else {
      if (ids.some((n) => held.has(n))) throw problem('该键已处于按下状态');
      if (step.kind === 'down') {
        held.set(ids[0], names[0]);
        result.push([A.Down, names[0]]);
      } else if (names.length === 1) result.push([A.Tap, names[0]]);
      else {
        for (const name of names) result.push([A.Down, name]);
        for (const name of names.reverse()) result.push([A.Up, name]);
      }
    }
  }
  if (held.size)
    throw Error(`尚未松开 ${[...held.values()].map(nameOf).join('、')}`);
  return result;
}

export class MacroCapacityError extends Error {
  constructor(
    readonly used: number,
    limit: number,
  ) {
    super(`宏区超出 ${used - limit} 字节`);
  }
}

// The hardware rewrites the whole bank. Keep original events for unedited
// slots: a displayed tap may have been stored as separate down/up events.
export function planMacros(
  list: string[],
  previous: string[],
  ast: RawKeycodeSequence[],
  limit: number,
  keys: Codes,
  delays: boolean,
  codec: Pick<IMacroAPI, 'rawKeycodeSequencesToMacroBytes'>,
) {
  if (
    !Array.isArray(list) ||
    !list.length ||
    list.length !== ast.length ||
    list.length !== previous.length ||
    !Number.isInteger(limit) ||
    limit < list.length ||
    limit > 65535
  )
    throw Error('宏数量或容量与设备不符');
  let characters = 0;
  const sequences = list.map((text, i) => {
    if (typeof text !== 'string') throw Error(`M${i} 格式无效`);
    if (text === previous[i]) return ast[i];
    characters += text.length;
    if (characters > limit * 32) throw Error(`M${i} 超过键盘宏存储容量`);
    try {
      return compileMacro(text, keys, delays);
    } catch (error) {
      throw Error(
        `M${i} · ${error instanceof Error ? error.message : '宏格式无效'}`,
      );
    }
  });
  const bytes = codec.rawKeycodeSequencesToMacroBytes(sequences);
  if (bytes.some((n) => !Number.isInteger(n) || n < 0 || n > 255))
    throw Error('宏包含无法编码的按键');
  if (bytes.length > limit) throw new MacroCapacityError(bytes.length, limit);
  return {sequences, bytes};
}

// Operate on complete tokens. Reject joins that would turn actions into text.
export function editRange(
  steps: MacroStep[],
  start: number,
  end: number,
  insert?: string[],
) {
  const parts = steps.map((s) => s.raw);
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    start > end ||
    end > steps.length
  )
    throw Error('步骤范围无效');
  const next = [
    ...parts.slice(0, start),
    ...(insert ?? []),
    ...parts.slice(end),
  ];
  const text = next.join('');
  const parsed = macroSteps(text);
  const tags = next.filter((p) => p.startsWith('{'));
  const actual = parsed.filter((s) => s.kind !== 'text');
  if (tags.length !== actual.length || actual.some((v, i) => v.raw !== tags[i]))
    throw Error('操作会改变按键含义，请检查转义符');
  return text;
}
export type StepAction =
  'left' | 'right' | 'move' | 'copy' | 'remove' | 'insert' | 'replace';
export function editStep(
  steps: MacroStep[],
  index: number,
  action: StepAction,
  insert = '',
) {
  const parts = steps.map((step) => step.raw);
  if (action === 'insert') {
    index = index < 0 ? parts.length : index + 1;
    parts.splice(index, 0, insert);
  } else {
    if (!steps[index]) throw Error('请先选择步骤');
    if (action === 'move') {
      const dest = Number(insert);
      if (!/^\d+$/.test(insert) || !steps[dest]) throw Error('无效的目标步骤');
      parts.splice(dest, 0, parts.splice(index, 1)[0]);
      index = dest;
      const rebuilt = macroSteps(parts.join(''));
      if (
        rebuilt.length !== parts.length ||
        rebuilt.some((v, i) => v.raw !== parts[i])
      )
        throw Error('移动会合并或转义动作，请使用高级表达式');
    }
    if (action === 'replace') parts[index] = insert;
    if (action === 'copy') {
      parts.splice(index + 1, 0, parts[index]);
      index++;
    }
    if (action === 'remove') {
      parts.splice(index, 1);
      index = Math.min(index, parts.length - 1);
    }
    if (action === 'left' || action === 'right') {
      const to = index + (action === 'left' ? -1 : 1);
      if (!steps[to]) throw Error('无法继续移动');
      [parts[index], parts[to]] = [parts[to], parts[index]];
      index = to;
    }
  }
  // Joining a trailing backslash with a tag would turn the action into text.
  if (parts.some((s, i) => s.startsWith('{') && parts[i - 1]?.endsWith('\\')))
    throw Error('反斜杠会转义后面的动作，请先改用 {KC_BSLS}');
  const text = parts.join('');
  const pos = parts.slice(0, index).join('').length;
  return {
    text,
    index:
      index < 0
        ? -1
        : macroSteps(text).findIndex(
            (s) => s.start <= pos && s.start + s.raw.length > pos,
          ),
  };
}
