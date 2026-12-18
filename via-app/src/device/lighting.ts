export function valid(v: unknown): v is number[] {
  return (
    Array.isArray(v) &&
    v.length === 5 &&
    v.every(
      (x, i) => Number.isInteger(x) && x >= 0 && x <= [9, 18, 4, 255, 255][i],
    )
  );
}
export const ids = ['brightness', 'effect', 'effect_speed', 'color'].map(
  (n) => 'id_qmk_rgb_matrix_' + n,
);
export const hasLighting = (commands: any) =>
  ids.every((id, i) => commands?.[id]?.join(',') === `3,${i + 1}`);
export function lighting(data: any, commands: any) {
  if (!hasLighting(commands)) return [];
  const v = ids.flatMap((k, i) =>
    Array.isArray(data?.[k]) ? data[k].slice(0, i === 3 ? 2 : 1) : [],
  );
  return valid(v) ? v : [];
}
