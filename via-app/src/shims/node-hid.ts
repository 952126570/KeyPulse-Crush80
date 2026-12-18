import {hidPort} from '../platform/hid';
import type {
  AuthorizedDevice,
  ConnectedDevice,
  WebVIADevice,
} from '../types/types';

type NativeLayer = {bytes: number[]; micros: number[]; error: string | null};
type InputReportHandler = (message: Uint8Array) => boolean;
type Reply = (err?: Error, data?: Uint8Array) => void;
// Each device has one outstanding command and at most one early reply.
const sessions = new Map<string, ReturnType<typeof createSession>>();
function createSession(device: HIDDevice) {
  const native = device as HIDDevice & {
    readLayer?: (layer: number) => Promise<NativeLayer>;
  };
  const handlers = new Set<InputReportHandler>();
  let expected: number[] | undefined;
  let early: Uint8Array | undefined;
  let pending: Reply | undefined;
  let closed = false;
  let opening: Promise<void> | undefined;
  let sending = false;
  let replyMs = 1800;
  let refused: ReturnType<typeof setTimeout> | undefined;
  // Remember independent failures without retaining write payloads.
  const expired = new Map<string, number>();
  let quietUntil = 0;
  const sameExpired = (prefix: number[]) => expired.has(prefix.join(','));
  const waiting = new Set<(err: Error) => void>();
  // Native WebHID operations cannot be cancelled. Keep their slot until settlement.
  function bounded<T>(operation: Promise<T>, label: string, ms: number) {
    return new Promise<T>((resolve, reject) => {
      const abort = (error: Error) => {
        clearTimeout(timer);
        waiting.delete(abort);
        reject(error);
      };
      const timer = setTimeout(
        () => abort(Error(label + '超时，请重新连接设备')),
        ms,
      );
      waiting.add(abort);
      operation.then((value) => {
        clearTimeout(timer);
        waiting.delete(abort);
        resolve(value);
      }, abort);
    });
  }
  function quarantine() {
    quietUntil = performance.now() + 200;
    if (!expected || ![1, 4, 8, 12, 13, 14, 17, 18, 20].includes(expected[0]))
      return;
    remember(expected);
  }
  function markFailedLayer(index: number, next?: number) {
    quietUntil = performance.now() + 200;
    // No later blocks were sent. Only confirm the failed prefix unless IPC lost the whole result.
    for (
      let i = next ?? 0;
      i < (next === undefined ? 10 : next + 1) && i < 10;
      i++
    ) {
      remember([18, index, i * 28, i === 9 ? 4 : 28]);
    }
  }
  function remember(prefix: number[]) {
    const id = prefix.join(',');
    expired.delete(id);
    if (expired.size >= 16) expired.delete(expired.keys().next().value!);
    expired.set(id, quietUntil);
  }
  function accept(message: Uint8Array) {
    if (pending) pending(undefined, message);
    else early = message.slice();
  }
  function receive(e: HIDInputReportEvent) {
    const message = new Uint8Array(
      e.data.buffer,
      e.data.byteOffset,
      e.data.byteLength,
    );
    for (const handler of handlers) if (handler(message)) return;
    if (closed || !expected || early) return;
    // VIA echoes the request prefix. Ignore late replies for other commands.
    if (message[0] === 0xff) {
      if (!refused) {
        const candidate = message.slice();
        refused = setTimeout(() => {
          refused = undefined;
          if (!closed && expected && !early) accept(candidate);
        }, 90);
      }
      return;
    }
    if (!expected.every((v, i) => message[i] === v)) return;
    clearTimeout(refused);
    refused = undefined;
    accept(message);
  }
  device.addEventListener('inputreport', receive);
  function reset() {
    clearTimeout(refused);
    refused = undefined;
    expected = early = pending = undefined;
  }
  return {
    handlers,
    open() {
      if (closed) return Promise.reject(Error('设备已断开'));
      if (device.opened) return Promise.resolve();
      opening ??= device.open().finally(() => {
        opening = undefined;
      });
      return bounded(opening, '打开设备', 3500);
    },
    canReadLayer(index: number) {
      return (
        !closed &&
        !!native.readLayer &&
        !Array.from(expired.keys()).some((key) =>
          key.startsWith('18,' + index + ','),
        )
      );
    },
    async readLayer(
      index: number,
      active: () => boolean,
    ): Promise<NativeLayer> {
      if (closed || !device.opened || !native.readLayer || !active())
        throw Error('设备已切换');
      if (expected || sending) throw Error('上一条指令尚未完成');
      sending = true;

      try {
        const request = Promise.resolve()
          .then(() => {
            if (closed || !active()) throw Error('设备已切换');
            return native.readLayer!(index);
          })
          .finally(() => {
            sending = false;
          });
        const result = await bounded(request, '读取键位层', 9000);
        if (
          !Array.isArray(result?.micros) ||
          result.micros.length > 10 ||
          result.micros.some((ms) => !Number.isFinite(ms) || ms < 0)
        )
          throw Error('键位计时异常');
        const next = result.micros.length;
        if (
          !result.error &&
          (next !== 10 ||
            !Array.isArray(result.bytes) ||
            result.bytes.length !== 256 ||
            result.bytes.some((b) => !Number.isInteger(b) || b < 0 || b > 255))
        )
          throw Error('键位读取不完整');
        if (!result.error) return result;
        markFailedLayer(index, next);
        return result;
      } catch (e) {
        markFailedLayer(index);
        throw e;
      }
    },
    sameExpired,
    confirmed(prefix: number[]) {
      expired.delete(prefix.join(','));
    },
    async send(data: Uint8Array, prefix: number[], active?: () => boolean) {
      if (closed) throw Error('设备已断开');
      if (expected || sending) throw Error('上一条指令尚未完成');
      if (
        sameExpired(prefix) ||
        [3, 5, 7, 9, 15, 16, 19, 21].includes(prefix[0])
      ) {
        const remaining =
          (expired.get(prefix.join(',')) ?? quietUntil) - performance.now();
        if (remaining > 0)
          await new Promise((resolve) => setTimeout(resolve, remaining));
        if (closed) throw Error('设备已断开');
      }
      if (sending || expected) throw Error('上一条指令尚未完成');
      if (active && !active()) throw Error('设备已切换');
      expected = prefix;
      try {
        sending = true;
        const operation = Promise.resolve()
          .then(() => {
            if (closed) throw Error('设备已断开');
            // Native host returns a per-interface read deadline, WebHID returns void.
            return (
              device.sendReport as (
                id: number,
                bytes: Uint8Array,
                prefix: number,
              ) => Promise<unknown>
            )(0, data, prefix.length);
          })
          .finally(() => {
            sending = false;
          });
        const ms = await bounded(operation, '发送指令', 1800);
        replyMs = typeof ms === 'number' && ms >= 550 && ms <= 1800 ? ms : 1800;
      } catch (error) {
        quarantine();
        reset();
        throw error;
      }
    },
    read(fn: Reply) {
      if (closed || pending) return fn(Error('设备断开或指令状态无效'));
      expected ??= []; // Explicit standalone read accepts the next input report.
      if (early) {
        const reply = early;
        reset();
        return fn(undefined, reply);
      }
      const timer = setTimeout(
        () => pending?.(Error('等待键盘响应超时')),
        replyMs,
      );
      pending = (error, data) => {
        clearTimeout(timer);
        if (error) quarantine();
        reset();
        fn(error, data);
      };
    },
    close() {
      closed = true;
      for (const abort of waiting) abort(Error('设备已断开'));
      device.removeEventListener('inputreport', receive);
      handlers.clear();
      pending?.(Error('设备已断开'));
      reset();
    },
  };
}
const disconnectHandlers = new Set<(path: string) => void>();
export function onVIADeviceRemoved(handler: (path: string) => void) {
  disconnectHandlers.add(handler);
}
const filterHIDDevices = (devices: HIDDevice[]) =>
  devices.filter((device) =>
    device.collections?.some(
      (collection) =>
        collection.usage === 0x61 && collection.usagePage === 0xff60,
    ),
  );

export const QMK_CONSOLE_FILTER = {
  usagePage: 0xff31,
  usage: 0x74,
};

export const isQMKConsoleDevice = (device: HIDDevice) =>
  device.collections?.some(
    (collection) =>
      collection.usage === QMK_CONSOLE_FILTER.usage &&
      collection.usagePage === QMK_CONSOLE_FILTER.usagePage,
  ) ?? false;

const getVIAPathIdentifier = () =>
  (self.crypto && self.crypto.randomUUID && self.crypto.randomUUID()) ||
  `via-path:${Math.random()}`;

const tagDevice = (device: HIDDevice): WebVIADevice => {
  // This is super important in order to have a stable way to identify the same device
  // that was already scanned. It's a bit hacky but https://github.com/WICG/webhid/issues/7
  // ¯\_(ツ)_/¯
  const path = (device as any).__path || getVIAPathIdentifier();
  (device as any).__path = path;
  const HIDDevice = {
    _device: device,
    usage: 0x61,
    usagePage: 0xff60,
    interface: 0x0001,
    vendorId: device.vendorId ?? -1,
    productId: device.productId ?? -1,
    path,
    productName: device.productName,
  };
  return (ExtendedHID._cache[path] = HIDDevice);
};

// Attempt to forget device
export const tryForgetDevice = (device: ConnectedDevice | AuthorizedDevice) => {
  const cachedDevice = ExtendedHID._cache[device.path];
  if (cachedDevice) {
    return cachedDevice._device.forget();
  }
};

const ExtendedHID = {
  _cache: {} as {[key: string]: WebVIADevice},
  requestDevice: async () => {
    const requestedDevice = await hidPort().requestDevice({
      filters: [
        {
          usagePage: 0xff60,
          usage: 0x61,
        },
        QMK_CONSOLE_FILTER,
      ],
    });
    const viaDevices = filterHIDDevices(requestedDevice);
    viaDevices.forEach(tagDevice);
    return viaDevices[0];
  },
  getFilteredDevices: async () => {
    // A failed enumeration is not evidence that every device was unplugged.
    return filterHIDDevices(await hidPort().getDevices());
  },
  devices: async (requestAuthorize = false) => {
    if (requestAuthorize) {
      try {
        await ExtendedHID.requestDevice();
      } catch {
        // Keep previously authorized devices available if the chooser is dismissed.
      }
    }
    const devices = await ExtendedHID.getFilteredDevices();
    return devices.map(tagDevice);
  },
  HID: class HID {
    _hidDevice?: WebVIADevice;
    interface: number = -1;
    vendorId: number = -1;
    productId: number = -1;
    productName: string = '';
    path: string = '';
    private session: ReturnType<typeof createSession>;
    openPromise: Promise<void> = Promise.resolve();
    constructor(path: string) {
      this._hidDevice = ExtendedHID._cache[path];
      // TODO: seperate open attempt from constructor as it's async
      // Attempt to connect to the device

      if (this._hidDevice) {
        this.vendorId = this._hidDevice.vendorId;
        this.productId = this._hidDevice.productId;
        this.path = this._hidDevice.path;
        this.interface = this._hidDevice.interface;
        this.productName = this._hidDevice.productName;
        this.session =
          sessions.get(path) ?? createSession(this._hidDevice._device);
        sessions.set(path, this.session);
        if (!this._hidDevice._device.opened) {
          void this.open().catch(() => {});
        }
      } else {
        throw new Error('Missing hid device in cache');
      }
    }
    async open() {
      this.openPromise = this.session.open();
      try {
        await this.openPromise;
      } catch (error) {
        this.openPromise = Promise.resolve();
        throw error;
      }
    }
    addInputReportHandler(handler: InputReportHandler) {
      this.session.handlers.add(handler);
      return () => {
        this.session.handlers.delete(handler);
      };
    }
    read(fn: Reply) {
      this.session.read(fn);
    }
    readP = promisify((arg: Reply) => this.read(arg));
    canReadLayer(index: number) {
      return this.session.canReadLayer(index);
    }
    readLayer(index: number, active: () => boolean) {
      return this.session.readLayer(index, active);
    }
    needsConfirmation(prefix: number[]) {
      return this.session.sameExpired(prefix);
    }
    confirmed(prefix: number[]) {
      this.session.confirmed(prefix);
    }
    async write(
      arr: number[],
      prefix = arr.slice(1, 2),
      active?: () => boolean,
    ) {
      await this.openPromise;
      if (!this._hidDevice?._device.opened) await this.open();
      await this.session.send(new Uint8Array(arr.slice(1)), prefix, active);
    }
  },
};

const promisify = (cb: Function) => () => {
  return new Promise((res, rej) => {
    cb((e: any, d: any) => {
      if (e) rej(e);
      else res(d);
    });
  });
};
export const HID = ExtendedHID;
export function isPresent(device: WebVIADevice) {
  return ExtendedHID._cache[device.path]?._device === device._device;
}
if (typeof navigator !== 'undefined')
  hidPort()?.addEventListener?.('disconnect', ({device}) => {
    const path = (device as any).__path;
    if (!path || ExtendedHID._cache[path]?._device !== device) return;
    sessions.get(path)?.close();
    sessions.delete(path);
    delete ExtendedHID._cache[path];
    delete (device as any).__path;
    for (const handler of disconnectHandlers) handler(path);
  });
