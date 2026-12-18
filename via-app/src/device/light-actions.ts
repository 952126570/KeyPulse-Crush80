import v11 from '../utils/key-to-byte/v11';

export const effects = [
  '关闭',
  '波浪',
  '彩云',
  '漩涡',
  '混色',
  '呼吸',
  '常亮',
  '渐灭',
  '涟漪',
  '激光',
  '星光',
  '花开',
  '横移',
  '波浪条',
  '流星',
  '雨滴',
  '扫描',
  '触发变色',
  '中心扩散',
];

// Crush 80 0108 dispatches these eight codes to its own mode table. Keep
// the VIA symbols intact for backup files and the advanced key editor.
const direct = [
  ['RGB_M_P', 6, 'Solid'],
  ['RGB_M_B', 5, 'Breathing'],
  ['RGB_M_R', 1, 'Wave'],
  ['RGB_M_SW', 4, 'Blend'],
  ['RGB_M_SN', 11, 'Bloom'],
  ['RGB_M_K', 10, 'Starlight'],
  ['RGB_M_X', 12, 'Pan'],
  ['RGB_M_G', 15, 'Rain'],
] as const;
const controls = [
  ['RGB_TOG', '主灯开关', '主灯', 'Backlight'],
  ['RGB_MOD', '下一个灯效', '下一项', 'Next effect'],
  ['RGB_RMOD', '上一个灯效', '上一项', 'Previous effect'],
  ['RGB_HUI', '色相 +', '色相+', 'Hue +'],
  ['RGB_HUD', '色相 −', '色相−', 'Hue −'],
  ['RGB_SAI', '饱和度 +', '饱和+', 'Saturation +'],
  ['RGB_SAD', '饱和度 −', '饱和−', 'Saturation −'],
  ['RGB_VAI', '亮度 +', '亮度+', 'Brightness +'],
  ['RGB_VAD', '亮度 −', '亮度−', 'Brightness −'],
  ['RGB_SPI', '速度 +', '速度+', 'Speed +'],
  ['RGB_SPD', '速度 −', '速度−', 'Speed −'],
] as const;
export const mainLights = [
  ...direct.map(([key, mode, en]) => ({
    key,
    mode,
    en,
    name: effects[mode],
    short: effects[mode],
  })),
  ...controls.map(([key, name, short, en]) => ({
    key,
    name,
    short,
    en,
    mode: undefined,
  })),
].map((item) => ({...item, group: '灯光', code: item.key, n: v11[item.key]}));
const byCode = new Map(mainLights.map((item) => [item.n, item]));
export function supportsLightKeys(
  dev?: {vendorId: number; productId: number; protocol: number} | null,
) {
  return (
    dev?.protocol === 11 &&
    dev.vendorId === 0x320f &&
    (dev.productId === 0x5055 || dev.productId === 0x5088)
  );
}
export function isZoneLight(code: number) {
  return (code >= 0x7f07 && code <= 0x7f0c) || code === 0x7f0e;
}
// Decode existing legacy bindings without offering old codes for new edits.
export function mainLight(code: number) {
  return byCode.get(
    code >= 0x5cc2 && code <= 0x5cd4 ? 0x7820 + code - 0x5cc2 : code,
  );
}
