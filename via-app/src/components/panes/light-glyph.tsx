import React from 'react';
import type {Scene} from './scenes';
// A small LED matrix illustrates each firmware mode without sending HID commands.
export function glyph(mode: number, custom?: number[]) {
  const dots = [];
  for (let y = 0; y < 5; y++)
    for (let x = 0; x < 11; x++) {
      const r = Math.hypot(x - 5, y - 2),
        a = Math.atan2(y - 2, x - 5),
        noise = ((x * 37 + y * 17 + x * y * 13) % 29) / 29;
      const v = [
        0,
        Math.abs(y - 2 - 1.65 * Math.sin(x * 0.72)),
        Math.abs(y - 2 - Math.cos(x * 0.6)),
        Math.abs(Math.sin(a + r * 1.2)) * 2,
        noise,
        r * 0.34,
        0.1,
        Math.min(Math.hypot(x - 3, y - 1), Math.hypot(x - 7, y - 3) + 0.65) *
          1.5,
        Math.abs(r - 2.1),
        Math.abs(y - 2) * 2 + Math.abs(x - 5) * 0.15,
        noise * 4,
        Math.abs(r - 2 - Math.cos(5 * a)),
        Math.abs(x - 6) * 0.6,
        Math.abs(y - 3 + Math.abs(x - 5) * 0.5),
        (y % 2 ? x : 10 - x) * 0.18,
        (x + y * 3) % 5,
        Math.abs(x - 5),
        0.1,
        Math.abs(r - 3.7),
        0.2 + Math.abs(y - 2) * 0.24,
        Math.abs(y - [2, 2, 2, 0, 4, 2, 2, 1, 3, 2, 2][x]),
        Math.max(0, Math.abs(x - 5) - y * 0.65) + noise * 0.65,
        Math.abs(y - 2) * 0.53 + (x % 3) * 0.8 + x * 0.065,
        Math.abs(y - 2 - 1.5 * Math.sin(x * 0.95)) * 0.74,
        Math.abs(Math.hypot(x - 5, y - 4) - 3) * 0.7,
        noise * 1.7,
        Math.max(0, 4 - Math.floor(x / 2.3) - y),
        Math.min(2, Math.hypot(x - 3, y - 2) * 0.48),
        x % 3 === 2 ? 2 : Math.abs(y - 2) * 0.46,
        Math.max(0, 4 - y - [1, 2, 4, 2, 3, 1, 2, 3, 4, 2, 1][x]),
        x === 0 || x === 10 || y === 0 || y === 4 ? 0.05 : 1.2,
      ][mode];
      const hue =
        (custom
          ? (custom[3] * 360) / 255
          : [
              0, 205, 275, 240, 0, 167, 36, 18, 195, 347, 260, 321, 179, 215,
              18, 202, 153, 280, 232, 0, 345, 12, 280, 185, 21, 115, 44, 206,
              303, 155, 223,
            ][mode]) +
        ([2, 4, 19, 25, 28, 30].includes(mode)
          ? x * 28
          : mode === 24
            ? x * 18
            : mode === 17
              ? 0
              : y * 4);
      dots.push(
        <circle
          key={y * 11 + x}
          cx={3 + x * 5}
          cy={3 + y * 5}
          r={1.85}
          fill={`hsl(${hue} ${(custom ? custom[4] / 2.55 : 91) * (mode === 17 ? 0.15 + x * 0.085 : 1)}% ${custom ? 40 + custom[0] * 3 : 59}%)`}
          opacity={0.13 + 0.87 * Math.max(0, 1 - v * 0.66)}
        />,
      );
    }
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 56 26"
      style={
        custom && (!mode || !custom[0])
          ? {opacity: 0.26, filter: 'grayscale(1)'}
          : custom && mode >= 19
            ? {opacity: 0.28 + 0.08 * custom[0]}
            : undefined
      }
    >
      {dots}
    </svg>
  );
}

export const PresetGlyph = React.memo(function PresetGlyph({
  scene,
}: {
  scene: Scene;
}) {
  return glyph(
    scene.program === undefined ? scene.v[1] : 19 + scene.program,
    scene.v,
  );
});
