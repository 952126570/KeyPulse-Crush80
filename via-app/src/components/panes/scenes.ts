import {keyTriggered} from './light-preview';
export type Scene = {name: string; v: number[]; program?: number};
import {valid, ids, lighting} from '../../device/lighting';
export {valid, ids, lighting};
export function hex([b, , , h, s]: number[]) {
  return (
    '#' +
    [5, 3, 1]
      .map((n) => {
        const k = (n + (h / 255) * 6) % 6;
        return Math.round(
          (b / 9) * (255 - s * Math.max(0, Math.min(k, 4 - k, 1))),
        )
          .toString(16)
          .padStart(2, '0');
      })
      .join('')
      .toUpperCase()
  );
}
export function fromHex(text: string, v: number[]) {
  if (!/^#[\da-f]{6}$/i.test(text)) return v;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(text.slice(i, i + 2), 16)),
    m = Math.max(r, g, b),
    d = m - Math.min(r, g, b);
  const a = m === r ? (g - b) / d : m === g ? 2 + (b - r) / d : 4 + (r - g) / d;
  return [
    m ? Math.max(1, Math.round((m * 9) / 255)) : 0,
    v[1],
    v[2],
    d ? Math.round((((a + 6) % 6) * 255) / 6) : v[3],
    m ? Math.round((d * 255) / m) : 0,
  ];
}
export function paint(v: number[], x: number, y: number, i: number) {
  const [b, m, s, h, c] = v;
  if (!b || !m) return {};
  const dx = x - 8.5,
    dy = y - 3,
    r = Math.hypot(dx, dy),
    angle = Math.atan2(dy, dx),
    seed = ((i * 137 + 19) % 97) / 97;
  const position = [
    0,
    x / 18 + 0.09 * Math.sin(y * 1.6),
    x / 22 + y / 12,
    angle / (2 * Math.PI),
    seed,
    0,
    0,
    0,
    0,
    0,
    seed,
    r / 8 - 0.14 * Math.cos(angle * 5),
    x / 19,
    (y + Math.abs(dx) * 0.32) / 10,
    (Math.round(y) % 2 ? 18 - x : x) / 20,
    y / 7 + Math.sin(Math.floor(x) * 23),
    x / 20,
    0,
    r / 11,
  ][m];
  const shape = [
    '',
    'swell',
    'cloud',
    'beam',
    'cloud',
    'breath',
    '',
    '',
    '',
    '',
    'spark',
    'ring',
    'flow',
    'swell',
    'tail',
    'drop',
    'beam',
    '',
    'ring',
  ][m];
  const period = (4.6 - s * 0.86) * (m === 10 ? 0.7 + seed : 1);
  const tint = (h * 360) / 255 + ([2, 4, 12].includes(m) ? position * 300 : 0);
  return {
    '--led':
      m === 17
        ? `hsl(${tint} calc(${(c * 100) / 255}% * var(--trigger-sat, 0.35)) 58%)`
        : `hsl(${tint} ${(c * 100) / 255}% ${58 + (255 - c) / 7}%)`,
    '--power': 0.23 + b * 0.085,
    ...(keyTriggered(m) && m !== 17 ? {'--idle-power': 0} : {}),
    '--motion': shape
      ? `kp-${shape} ${period}s ${-period * ((1 - (position % 1)) % 1)}s ${[13, 16, 18].includes(m) ? 'alternate ' : ''}infinite linear`
      : 'none',
  } as React.CSSProperties;
}
export async function writeScene(
  api: any,
  prev: number[],
  v: number[],
  active: () => boolean,
  save = true,
  onWritten?: (offset: number, bytes: number[]) => void,
) {
  if (!valid(v) || !valid(prev)) throw Error('灯光参数无效');
  let changed = false;
  for (const i of [1, 0, 2, 3]) {
    const a = v.slice(i, i === 3 ? 5 : i + 1);
    if (a.every((n, j) => prev[i + j] === n)) continue;
    if (!active()) throw Error('设备已切换');
    await api.setCustomMenuValue(3, i + 1, ...a);
    onWritten?.(i, a);
    changed = true;
  }
  if (changed && save && active()) await api.commitCustomMenu(3);
  if (!active()) throw Error('设备已切换');
}
