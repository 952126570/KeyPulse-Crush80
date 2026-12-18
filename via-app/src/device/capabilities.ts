import {profileFor} from './profiles';
export type ReadState =
  'unverified' | 'loading' | 'supported' | 'unsupported' | 'failed';
export type DeviceInfo = {
  vendorId: number;
  productId: number;
  protocol: number;
};
export const stateLabels: Record<ReadState, string> = {
  unverified: '未验证',
  loading: '读取中',
  supported: '支持',
  unsupported: '不支持',
  failed: '读取失败',
};
export function capabilities(
  device: DeviceInfo | null | undefined,
  hasLights: boolean,
  macro: ReadState,
  light: ReadState,
  firmware: ReadState,
) {
  const profile = profileFor(device);
  const unknown = 'unverified' as const;
  const unsupported = 'unsupported' as const;
  const usb = profile?.connection === 'USB';
  const wireless = profile?.connection === '2.4G';
  const via = !!profile && !!device;
  return {
    macros: via && device.protocol >= 8 ? macro : unsupported,
    lighting: via && device.protocol >= 11 && hasLights ? light : unsupported,
    keyboardFirmware: usb ? firmware : unknown,
    receiverFirmware: wireless ? firmware : unsupported,
    battery: unknown,
    perKeyRGB: unknown,
    target: usb ? '键盘' : wireless ? '2.4G 接收器' : undefined,
  };
}
export const available = (status: ReadState) => status !== 'unsupported';
export type Feature = 'macros' | 'lighting';
export function requiredReads(
  page: 'macros' | 'backup',
  caps: Record<Feature, ReadState>,
  pending: boolean,
) {
  const features: Feature[] = [];
  if (page === 'macros' && pending) return features;
  if (
    available(caps.macros) &&
    (page === 'backup' || caps.macros !== 'supported')
  )
    features.push('macros');
  if (page === 'backup' && available(caps.lighting)) features.push('lighting');
  return features;
}
