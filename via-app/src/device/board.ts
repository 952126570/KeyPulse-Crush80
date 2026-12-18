import {codes} from './physical-codes';
// ANSI key positions reference the official row/column, never the visual index.
type Cap = [number, number, number?, number?]; // matrix row, column, width, leading gap
const run = (row: number, first: number, last: number): Cap[] =>
  Array.from({length: last - first + 1}, (_, i) => [row, first + i]);
const rows: Cap[][] = [
  [
    [0, 0],
    [0, 1, 1, 0.25],
    ...run(0, 2, 4),
    [0, 5, 1, 0.25],
    ...run(0, 6, 8),
    [0, 9, 1, 0.25],
    ...run(0, 10, 12),
    [4, 12, 1, 0.25],
    [0, 13, 1, 0.25],
    ...run(0, 14, 15),
  ],
  [...run(1, 0, 12), [1, 13, 2], [1, 14, 1, 0.25], [1, 15], [3, 14]],
  [
    [2, 0, 1.5],
    ...run(2, 1, 12),
    [2, 13, 1.5],
    [2, 14, 1, 0.25],
    [2, 15],
    [3, 15],
  ],
  [[3, 0, 1.75], ...run(3, 1, 11), [3, 13, 2.25]],
  [[4, 0, 2.25], ...run(4, 2, 11), [4, 13, 2.75], [4, 14, 1, 1.25]],
  [
    [5, 0, 1.25],
    [5, 1, 1.25],
    [5, 2, 1.25],
    [5, 5, 6.25],
    [5, 9, 1.25],
    [5, 10, 1.25],
    [5, 11, 1.25],
    [5, 12, 1.25],
    [5, 13, 1, 0.25],
    [5, 14],
    [5, 15],
  ],
];
const legends = [
  'Esc F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12 Mute PrtSc ScrLk Pause',
  '` 1 2 3 4 5 6 7 8 9 0 - = Backspace Ins Home PgUp',
  'Tab Q W E R T Y U I O P [ ] \\ Del End PgDn',
  "Caps A S D F G H J K L ; ' Enter",
  'Shift Z X C V B N M , . / Shift ↑',
  'Ctrl Win Alt Space Alt Fn Menu Ctrl ← ↓ →',
].flatMap((line) => line.split(' '));

type Part = [
  row: number,
  col: number,
  width: number,
  legend: string,
  code: string,
];
type Group = {bit: number; parts: Part[]};
// The primary switch keeps its original matrix address. Duplicate OS codes
// cannot distinguish extra switches, so leave those to the matrix tester.
const groups: Record<string, Group> = {
  Space: {
    bit: 1,
    parts: [
      [5, 4, 2.75, '左空格', ''],
      [5, 5, 1.25, '中空格', 'Space'],
      [5, 8, 2.25, '右空格', ''],
    ],
  },
  Backspace: {
    bit: 2,
    parts: [
      [4, 15, 1, '左退格', ''],
      [1, 13, 1, '右退格', 'Backspace'],
    ],
  },
  ShiftLeft: {
    bit: 4,
    parts: [
      [4, 0, 1.25, 'Shift', 'ShiftLeft'],
      [4, 1, 1, 'ISO', 'IntlBackslash'],
    ],
  },
};

export function boardLayout(mask: number) {
  let index = 0;
  const printed: string[] = [];
  const geometry = rows.flatMap((caps, r) => {
    let x = 0;
    return caps.flatMap(([row, col, w = 1, gap = 0]) => {
      x += gap;
      const code = codes[index],
        legend = legends[index++];
      const group = groups[code];
      const bit = group?.bit ?? 0;
      const parts: Part[] =
        mask & bit ? group.parts : [[row, col, w, legend, code]];
      return parts.map(([row, col, w, name, code]) => {
        const left = x;
        x += w;
        printed.push(name);
        return {
          row,
          col,
          w,
          code,
          bit,
          primary: code === codes[index - 1],
          x: left,
          y: r + (r ? 0.35 : 0),
        };
      });
    });
  });
  const physical = (pos: number) =>
    ['Shift', 'Ctrl', 'Alt'].includes(printed[pos])
      ? (geometry[pos].x < 5 ? '左 ' : '右 ') + printed[pos]
      : printed[pos];

  const labels = new Map(
    geometry.map((k, i) => [k.row * 16 + k.col, physical(i)]),
  );
  const labelFor = ({row, col}: Cell) => labels.get(row * 16 + col);
  return {geometry, printed, physical, labelFor};
}

// The matrix contains unused addresses. Presentation never grants write access.
export const switches = boardLayout(7);
type Cell = {row: number; col: number};
const cells = new Map(
  switches.geometry.map((k, i) => [k.row + ':' + k.col, i]),
);
export function switchIndex({row, col}: Cell) {
  if (!Number.isInteger(row) || !Number.isInteger(col)) return -1;
  return cells.get(row + ':' + col) ?? -1;
}
export const validMask = (mask: unknown): mask is number =>
  typeof mask === 'number' && Number.isInteger(mask) && mask >= 0 && mask <= 7;
export function requiredMask(keys: Cell[]) {
  return keys.reduce((mask, k) => {
    const cap = switches.geometry[switchIndex(k)];
    if (!cap) throw Error('不可用的矩阵位置');
    return cap.primary ? mask : mask | cap.bit;
  }, 0);
}
export function visibleMask(keys: Cell[]) {
  return keys.reduce((mask, k) => {
    const cap = switches.geometry[switchIndex(k)];
    return cap && !cap.primary ? mask | cap.bit : mask;
  }, 0);
}
export function assertSwitches(
  changes: (Cell & {layer: number; from: number; to: number})[],
  layers: number,
  rows: number,
  cols: number,
) {
  const seen = new Set<string>();
  for (const c of changes) {
    const id = c.layer + ':' + switchIndex(c);
    if (
      !Number.isInteger(layers) ||
      layers < 1 ||
      layers > 4 ||
      rows !== 8 ||
      cols !== 16 ||
      switchIndex(c) < 0 ||
      !Number.isInteger(c.layer) ||
      c.layer < 0 ||
      c.layer >= layers ||
      seen.has(id) ||
      ![c.from, c.to].every((v) => Number.isInteger(v) && v >= 0 && v <= 65535)
    )
      throw Error('键位超出可写范围或重复');
    seen.add(id);
  }
}
export function testCoverage(
  codes: string[],
  status: number[],
  matrix: boolean,
) {
  const allowed = codes.map((code) => matrix || (!!code && code !== 'Fn'));
  const missing = allowed.flatMap((ok, i) => (ok && !status[i] ? [i] : []));
  const total = allowed.filter(Boolean).length;
  return {allowed, missing, total, tested: total - missing.length};
}
