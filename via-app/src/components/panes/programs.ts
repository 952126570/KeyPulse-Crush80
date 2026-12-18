// All generated effects are temporal, whole-board frames. No custom firmware IDs.
export const programs = [
  '光谱循环',
  '双拍心跳',
  '烛火摇曳',
  '回声衰减',
  '潮汐叠浪',
  '昼夜循环',
  '随机漫游',
  '阶梯蓄光',
  '按键余辉',
  '节拍追色',
  '音乐律动',
  '屏幕取色',
];
export const descriptions = [
  '色相匀速绕色环旋转',
  '两次强弱不同的脉冲，随后停顿',
  '平滑噪声模拟火苗明暗与偏色',
  '主脉冲之后逐次减弱',
  '快慢波叠加形成起伏的波群',
  '长周期模拟晨光、白昼与入夜',
  '在伪随机色点之间平滑过渡',
  '亮度逐级攀升，随后柔和释放',
  '在本窗口按键后点亮，随时间衰减',
  '按节拍换色，拍间缓慢变暗',
  '跟随系统播放声音的强度',
  '跟随主屏幕平均色',
];
const wave = (x: number) => 0.5 - 0.5 * Math.cos(2 * Math.PI * x);
const rand = (n: number) => {
  const f = Math.sin(n * 91.53 + 15.2) * 4637;
  return f - Math.floor(f);
};
function noise(t: number) {
  const n = Math.floor(t),
    f = t - n;
  return rand(n) + (rand(n + 1) - rand(n)) * f * f * (3 - 2 * f);
}
const pulse = (t: number, center: number, width: number) =>
  Math.exp(-(((t - center) / width) ** 2));
export function frameAt(
  k: number,
  ms: number,
  v: number[],
  sinceKey = Infinity,
) {
  const [b, , speed, h, s] = v,
    t = (ms / 1000) * [0.45, 0.7, 1, 1.35, 1.7][speed];
  let power = 1,
    hue = h,
    sat = s;
  switch (k) {
    case 0:
      hue += t * 22;
      break;
    case 1: {
      const a = t % 2.35;
      power = 0.1 + 0.9 * pulse(a, 0.31, 0.17) + 0.61 * pulse(a, 0.84, 0.2);
      break;
    }
    case 2:
      power = 0.32 + 0.46 * noise(t * 3.8) + 0.22 * noise(t * 1.45);
      hue += 18 * noise(t * 1.9) - 9;
      break;
    case 3: {
      const a = t % 4.5;
      power =
        0.04 +
        [1, 0.67, 0.42, 0.23].reduce(
          (sum, g, i) => sum + g * pulse(a, 0.34 + i * 0.85, 0.27),
          0,
        );
      break;
    }
    case 4:
      power =
        0.11 + 0.89 * (0.3 + 0.7 * wave(t / 8)) * (0.24 + 0.76 * wave(t / 2.5));
      hue += wave(t / 8) * 48;
      break;
    case 5: {
      const light = wave(t / 30);
      power = 0.12 + 0.88 * light;
      hue += 160 - light * 145;
      sat = s * (1 - 0.85 * light ** 3);
      break;
    }
    case 6:
      hue += noise(t / 2.8) * 256;
      power = 0.55 + 0.45 * noise(t / 1.7 + 42);
      break;
    case 7: {
      const a = t % 6;
      power =
        a < 4 ? 0.2 + 0.2 * Math.floor(a / 0.8) : 1 - wave((a - 4) / 4) * 0.85;
      break;
    }
    case 8:
      power = 0.06 + 0.94 * Math.exp((-sinceKey * (speed + 1)) / 1800);
      break;
    case 9:
      hue += Math.floor(t / 1.4) * 97;
      power = 0.25 + 0.75 * Math.exp(-(t % 1.4) * 1.6);
      break;
  }
  return [
    Math.round(b * Math.min(1, power)),
    6,
    speed,
    ((Math.round(hue) % 256) + 256) % 256,
    Math.round(sat),
  ];
}
export function sample(kind: number, v: number[], ms: number) {
  // Hover uses simulated inputs without requesting capture.
  if (kind === 10) {
    const level = [1, .45, .22, .37, .82, .29, .12, .08, .94, .61, .3, .68];
    return [Math.round(v[0] * level[Math.floor(ms / 135) % level.length]), 6, ...v.slice(2)];
  }
  if (kind === 11) {
    const [light, hue, sat] = [[.8, 152, 196], [.35, 182, 125], [1, 20, 210], [.65, 222, 166]][Math.floor(ms / 1400) % 4];
    return [Math.round(v[0] * light), 6, v[2], hue, sat];
  }
  return frameAt(kind, ms, v, ms % 1800);
}
