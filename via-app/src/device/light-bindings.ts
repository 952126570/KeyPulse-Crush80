import {mainLight} from './light-actions';

// Index physical positions once per loaded layout. Matrix holes and old VIA
// light aliases must not create extra bindings or hide existing ones.
export function indexHardwareBindings(
  layers: {isLoaded: boolean; keymap: number[]}[],
  geometry: {row: number; col: number; x: number}[],
  printed: string[],
) {
  const index = new Map<number, string[]>();
  const name = (i: number) => {
    const key = printed[i];
    return ['Shift', 'Alt', 'Ctrl'].includes(key)
      ? (geometry[i].x < 5 ? '左 ' : '右 ') + key
      : key;
  };
  const matrix = geometry.map(({row, col}) => row * 16 + col);
  const modifiers = new Map<number, number[]>();
  if (layers[0]?.isLoaded) {
    matrix.forEach((cell, i) => {
      const layer = layers[0].keymap[cell] - 0x5220;
      if (layer > 0 && layer < layers.length)
        modifiers.set(layer, [...(modifiers.get(layer) ?? []), i]);
    });
  }
  layers.forEach(({isLoaded, keymap}, layer) => {
    if (!isLoaded) return;
    matrix.forEach((cell, i) => {
      const raw = keymap[cell];
      const main = mainLight(raw);
      if (!main && !(raw >= 0x7f00 && raw <= 0x7f0f)) return;
      const code = main?.n ?? raw;
      const held = modifiers
        .get(layer)
        ?.filter((k) => k !== i)
        .map(name);
      const prefix = !layer
        ? ''
        : held?.length
          ? held.join(' / ') + ' + '
          : `L${layer} · `;
      const keys = index.get(code) ?? [];
      keys.push(prefix + name(i));
      index.set(code, keys);
    });
  });
  return index;
}
