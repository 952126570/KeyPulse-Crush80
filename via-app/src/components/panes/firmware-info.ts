import {hidPort} from '../../platform/hid';
import {crushFirmwareProfile} from '../../device/profiles';
export function firmwareMatch(pid: number, crc: string) {
  const profile = crushFirmwareProfile(pid);
  return profile && Object.prototype.hasOwnProperty.call(profile.firmware, crc)
    ? profile.firmware[crc]!
    : '未匹配';
}
export function parseInfo(v: DataView) {
  if (
    v.byteLength !== 63 ||
    v.getUint8(0) !== 1 ||
    v.getUint8(1) !== 8 ||
    v.getUint8(2) !== 0
  )
    return;
  const hex = (off: number) =>
    v.getUint32(off, true).toString(16).padStart(8, '0').toUpperCase();
  return {crc: hex(7), version: hex(3)};
}
export type Identity = NonNullable<ReturnType<typeof parseInfo>>;
export function firmwarePorts(ports: readonly HIDDevice[], pid: number) {
  const profile = crushFirmwareProfile(pid);
  if (!profile) return [];
  return ports.filter(
    (d) =>
      d.vendorId === profile.vendorId &&
      d.productId === pid &&
      d.collections.some((c) => c.usagePage === 0xffef && c.usage === 0),
  );
}
// A port object lives for exactly one native connection. Never cache by PID.
const identities = new WeakMap<HIDDevice, Promise<Identity>>();
export function identify(port: HIDDevice, refresh = false) {
  const existing = identities.get(port);
  if (existing && (!refresh || running.has(port))) return existing;
  const query = readFirmware(port.productId, port).catch((error) => {
    if (identities.get(port) === query) identities.delete(port);
    throw error;
  });
  identities.set(port, query);
  return query;
}
const running = new WeakSet<HIDDevice>();
export async function readFirmware(pid: number, port?: HIDDevice) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      queryDevice(pid, port),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('设备未响应，请重新连接')), 6500);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
async function queryDevice(pid: number, port?: HIDDevice) {
  const deadline = Date.now() + 6000;
  if (!crushFirmwareProfile(pid)) throw Error('不支持的设备');
  const devices = firmwarePorts(
    port ? [port] : await hidPort().getDevices(),
    pid,
  );
  if (devices.length !== 1) throw Error('未找到唯一的固件接口');
  const device = devices[0];
  if (running.has(device)) throw Error('设备忙');
  running.add(device);
  try {
    const c = device.collections.find(
      (x) => x.usagePage === 0xffef && x.usage === 0,
    )!;
    if (
      ![c.inputReports, c.outputReports].every((rs) =>
        rs?.some(
          (r) =>
            r.reportId === 5 &&
            r.items?.reduce(
              (n, i) => n + (i.reportCount ?? 0) * (i.reportSize ?? 0),
              0,
            ) === 504,
        ),
      )
    )
      throw Error('固件接口不匹配');
    if (device.opened) throw Error('固件接口已占用');
    if (Date.now() >= deadline) throw Error('查询已取消');
    await device.open();
    try {
      if (Date.now() >= deadline) throw Error('查询已取消');
      // Only the version/CRC request from the two verified updaters. Never enter update mode.
      const request = new Uint8Array(63).fill(255, 0, 32);
      request.set([1, 0, 0]);
      return await new Promise<NonNullable<ReturnType<typeof parseInfo>>>(
        (resolve, reject) => {
          const receive = (e: HIDInputReportEvent) => {
            const info = e.reportId === 5 && parseInfo(e.data);
            if (info) {
              cleanup();
              resolve(info);
            }
          };
          const cleanup = () => {
            clearTimeout(timer);
            device.removeEventListener('inputreport', receive);
          };
          const timer = setTimeout(() => {
            cleanup();
            reject(Error('查询超时'));
          }, 3000);
          device.addEventListener('inputreport', receive);
          device.sendReport(5, request).catch(() => {
            cleanup();
            reject(Error('查询失败'));
          });
        },
      );
    } finally {
      await device.close().catch(() => {});
    }
  } finally {
    running.delete(device);
  }
}
