// VIA sends each row most-significant byte first, with column zero in bit zero.
// Decode the actual level so a reset between key-down and key-up cannot invert it.
export function matrixChanges(
  previous: number[],
  frame: number[],
  rows: number,
  cols: number,
) {
  const stride = Math.ceil(cols / 8);
  if (frame.length !== rows * stride) throw Error('按键矩阵读取不完整');
  const changed: {index: number; down: boolean}[] = [];
  frame.forEach((byte, offset) => {
    const diff = byte ^ (previous[offset] ?? 0);
    if (!diff) return;
    const row = Math.floor(offset / stride);
    const first = (stride - 1 - (offset % stride)) * 8;
    for (let bit = 0; bit < 8 && first + bit < cols; bit++) {
      if (diff & (1 << bit))
        changed.push({
          index: row * cols + first + bit,
          down: !!(byte & (1 << bit)),
        });
    }
  });
  return changed;
}
