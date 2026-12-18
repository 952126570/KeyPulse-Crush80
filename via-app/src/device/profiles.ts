import profiles from '../../../definitions/devices.json';

type DeviceId = {vendorId: number; productId: number};
export const devices = profiles.map((profile) => ({
  ...profile,
  vendorId: parseInt(profile.vendorId, 16),
  productId: parseInt(profile.productId, 16),
  firmware: profile.firmware as Record<string, string | undefined>,
}));
export function profileFor(device?: DeviceId | null) {
  return devices.find(
    (p) => p.vendorId === device?.vendorId && p.productId === device.productId,
  );
}
// The firmware reader speaks only the Crush 80 vendor protocol.
export function crushFirmwareProfile(productId: number) {
  return profileFor({vendorId: 0x320f, productId});
}
