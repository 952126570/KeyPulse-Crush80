// VIA identifiers are independent of the order in the printed manual and UI.
export const keyTriggered = (id: number) => [7, 8, 9, 17].includes(id);
export const triggerTab = (id: number, program?: number) =>
  program === undefined ? keyTriggered(id) : program === 8;

// 60 fps originals, two sweeps at each VIA speed. Fit the rising edge
// across G H J K L ; ' Enter. Widths are optical estimates, not firmware ticks.
// Columns: ms per key, half-power intercept/slope, 20% intercept/slope.
const laser = [
  [30.21, 113.89, 28.18, 211.73, 30.41],
  [23.73, 76.06, 24.04, 152.36, 25.95],
  [17.53, 46.98, 20.6, 109.34, 20.96],
  [11.58, 45.03, 11.15, 76, 13.15],
  [5.44, 23.22, 6.23, 42.11, 6.62],
];
export function laserEnvelope(speed: number, distance: number) {
  const [, base50, slope50, base20, slope20] = laser[speed];
  const units = Math.min(distance, 10);
  const half = base50 + units * slope50;
  const low = base20 + units * slope20;
  // Extend the final 20% linearly to black.
  return {half, low, end: low + ((low - half) * 2) / 3};
}
// 1080p60, one ripple per speed. Step and optical half/20% fade times (ms).
const ripple = [
  [33.73, 187, 289],
  [27.33, 152, 224],
  [20.55, 114, 165],
  [13.4, 72, 102.5],
  [6.6, 40, 60],
];
export function rippleEnvelope(speed: number) {
  const [, half, low] = ripple[speed];
  return {half, low, end: low + ((low - half) * 2) / 3};
}
export function timing(mode: number, speed: number) {
  if (mode === 8) return rippleEnvelope(speed).end;
  if (mode === 9) return laserEnvelope(speed, 0).end;
  return mode === 7 ? 1700 - speed * 300 : 570 - speed * 85;
}
type Cap = {x: number; y: number; w: number};
export function travel(mode: number, from: Cap, to: Cap, speed: number) {
  const x = Math.abs(from.x + from.w / 2 - to.x - to.w / 2);
  const y = Math.abs(from.y - to.y);
  // Stepped, row-by-row fronts fit the footage better than circular rings.
  if (mode === 8) return (Math.round(x) + Math.round(y)) * ripple[speed][0];
  // One beam in each direction, with the same travel time per key unit.
  if (mode === 9) return y === 0 ? x * laser[speed][0] : null;
  return x === 0 && y === 0 ? 0 : null;
}

export function attachPreview(
  root: HTMLElement,
  caps: Cap[],
  mode: number,
  speed: number,
) {
  const active = new Map<Element, Animation[]>();
  const rowKeys = new Map<number, number[]>();
  if (mode === 9)
    caps.forEach(({y}, i) => {
      const row = rowKeys.get(y);
      if (row) row.push(i);
      else rowKeys.set(y, [i]);
    });
  const allKeys = mode === 8 ? caps.map((_, i) => i) : [];
  let level = 0,
    last = -Infinity,
    restore: ReturnType<typeof setTimeout> | undefined;
  function rate(value: number) {
    for (const anim of root.getAnimations({subtree: true}))
      if (anim instanceof CSSAnimation && anim.animationName.startsWith('kp-'))
        anim.updatePlaybackRate(value);
  }
  function press(index: number) {
    if (!caps[index]) return;
    const now = performance.now();
    level = Math.min(1, level * Math.exp((last - now) / 460) + 0.23);
    last = now;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (mode === 17) {
      // The preview alone modulates saturation. Leave the selected HSV intact.
      root.style.setProperty('--trigger-sat', String(0.35 + 0.65 * level));
      clearTimeout(restore);
      restore = setTimeout(() => {
        root.style.removeProperty('--trigger-sat');
        level = 0;
      }, 1100);
      return;
    }
    if (mode === 16 || mode === 18) {
      if (reduced) return;
      rate(1 + level * 2.4);
      clearTimeout(restore);
      restore = setTimeout(() => rate(1), 600);
      return;
    }
    const wave = mode === 8 && !reduced ? rippleEnvelope(speed) : undefined;
    const duration = mode === 7 ? timing(mode, speed) : 0;
    const targets =
      reduced || mode === 7
        ? [index]
        : mode === 9
          ? rowKeys.get(caps[index].y)!
          : allKeys;
    const power = Number(
      (root.children[index] as HTMLElement).style.getPropertyValue('--power'),
    );
    if (!power) return;
    for (const i of targets) {
      // Count switches along the row, so wide keycaps do not delay the LED.
      const distance = Math.abs(i - index);
      const beam =
        mode === 9 && !reduced && caps[i].y === caps[index].y
          ? laserEnvelope(speed, distance)
          : undefined;
      const delay = beam
        ? distance * laser[speed][0]
        : travel(mode, caps[index], caps[i], speed);
      if (delay === null || (reduced && i !== index)) continue;
      const envelope = wave ?? beam;
      const key = root.children[i] as HTMLElement;

      const queue = active.get(key) ?? [];
      const limit = mode === 9 ? 4 : mode === 8 ? 3 : 1;
      if (queue.length >= limit) queue.shift()?.cancel();
      const frames = envelope
        ? [
            {opacity: power, offset: 0},
            {opacity: power * 0.5, offset: envelope.half / envelope.end},
            {opacity: power * 0.2, offset: envelope.low / envelope.end},
            {opacity: 0, offset: 1},
          ]
        : [{opacity: power}, {opacity: 0}];
      const anim = key.animate(frames, {
        pseudoElement: '::after',
        delay,
        duration: reduced ? 130 : (envelope?.end ?? duration),
        easing: reduced ? 'steps(1,end)' : envelope ? 'linear' : 'ease-out',
      });
      queue.push(anim);
      active.set(key, queue);
      anim.onfinish = () => {
        const pos = queue.indexOf(anim);
        if (pos >= 0) queue.splice(pos, 1);
        if (!queue.length && active.get(key) === queue) active.delete(key);
      };
    }
  }
  return {
    press,
    setSpeed(next: number) {
      if (next === speed) return;
      // Keep the current wave alive when the slider changes.
      const ratio =
        mode === 9
          ? laser[speed][0] / laser[next][0]
          : mode === 8
            ? ripple[speed][0] / ripple[next][0]
            : timing(mode, speed) / timing(mode, next);
      speed = next;
      for (const queue of active.values())
        for (const anim of queue) anim.playbackRate *= ratio;
    },
    dispose() {
      clearTimeout(restore);
      if (mode === 16 || mode === 18) rate(1);
      root.style.removeProperty('--trigger-sat');
      active.forEach((queue) => queue.forEach((a) => a.cancel()));
      active.clear();
    },
  };
}
