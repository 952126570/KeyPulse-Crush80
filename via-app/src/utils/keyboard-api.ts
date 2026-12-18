import type {Device, Keymap} from '../types/types';
import type {LightingValue, MatrixInfo} from '@the-via/reader';
import {onVIADeviceRemoved} from '../shims/node-hid';
import {
  recordCommand,
  countCommand,
  matchedCommand,
  TransferFailure,
  type Link,
} from './command-logger';
import {profileFor} from '../device/profiles';
import {initAndConnectDevice} from './usb-hid';
import {store} from 'src/store/index';
import {
  extractDeviceInfo,
  getMessageFromError,
  logAppError,
} from 'src/store/errorsSlice';
import {KeyboardValue} from './keyboard-values';
export {KeyboardValue} from './keyboard-values';

// VIA Command IDs

const COMMAND_START = 0x00; // This is really a HID Report ID
const PER_KEY_RGB_CHANNEL_COMMAND = [0, 1];

enum APICommand {
  GET_PROTOCOL_VERSION = 0x01,
  GET_KEYBOARD_VALUE = 0x02,
  SET_KEYBOARD_VALUE = 0x03,
  DYNAMIC_KEYMAP_GET_KEYCODE = 0x04,
  DYNAMIC_KEYMAP_SET_KEYCODE = 0x05,
  //  DYNAMIC_KEYMAP_CLEAR_ALL = 0x06,
  CUSTOM_MENU_SET_VALUE = 0x07,
  CUSTOM_MENU_GET_VALUE = 0x08,
  CUSTOM_MENU_SAVE = 0x09,

  EEPROM_RESET = 0x0a,
  DYNAMIC_KEYMAP_MACRO_GET_COUNT = 0x0c,
  DYNAMIC_KEYMAP_MACRO_GET_BUFFER_SIZE = 0x0d,
  DYNAMIC_KEYMAP_MACRO_GET_BUFFER = 0x0e,
  DYNAMIC_KEYMAP_MACRO_SET_BUFFER = 0x0f,
  DYNAMIC_KEYMAP_MACRO_RESET = 0x10,
  DYNAMIC_KEYMAP_GET_LAYER_COUNT = 0x11,
  DYNAMIC_KEYMAP_GET_BUFFER = 0x12,
  DYNAMIC_KEYMAP_SET_BUFFER = 0x13,
  DYNAMIC_KEYMAP_GET_ENCODER = 0x14,
  DYNAMIC_KEYMAP_SET_ENCODER = 0x15,

  UI_SYNC_REQUEST = 0x16,

  // DEPRECATED:
  BACKLIGHT_CONFIG_SET_VALUE = 0x07,
  BACKLIGHT_CONFIG_GET_VALUE = 0x08,
  BACKLIGHT_CONFIG_SAVE = 0x09,
}

const APICommandValueToName = Object.entries(APICommand).reduce(
  (acc: any, [key, value]) => ({...acc, [value]: key}),
  {} as Record<APICommand, string>,
);

export enum UISyncRequestType {
  CUSTOM_MENU_ALL = 0x00,
  CUSTOM_MENU_COMMANDS = 0x01,
  CUSTOM_MENU_COMMAND_IDS = 0x02,
}

export type UISyncCustomMenuCommandTarget = {
  channelId: number;
  commandId: number;
};

export type UISyncRequest =
  | {type: UISyncRequestType.CUSTOM_MENU_ALL}
  | {
      type: UISyncRequestType.CUSTOM_MENU_COMMANDS;
      targets: UISyncCustomMenuCommandTarget[];
    }
  | {
      type: UISyncRequestType.CUSTOM_MENU_COMMAND_IDS;
      commandIds: number[];
    };

const UI_SYNC_REQUEST_VERSION = 0x01;

const parseUISyncRequest = (buffer: Uint8Array): UISyncRequest | undefined => {
  const [command, version, type, count] = buffer;
  if (
    command !== APICommand.UI_SYNC_REQUEST ||
    version !== UI_SYNC_REQUEST_VERSION
  ) {
    return undefined;
  }

  if (type === UISyncRequestType.CUSTOM_MENU_ALL) {
    return {type};
  }

  if (type === UISyncRequestType.CUSTOM_MENU_COMMAND_IDS) {
    return {
      type,
      commandIds: Array.from(buffer.slice(4, 4 + count)),
    };
  }

  if (type !== UISyncRequestType.CUSTOM_MENU_COMMANDS) {
    return undefined;
  }

  const targets: UISyncCustomMenuCommandTarget[] = [];
  for (let targetIdx = 0; targetIdx < count; targetIdx++) {
    const offset = 4 + targetIdx * 2;
    const channelId = buffer[offset];
    const commandId = buffer[offset + 1];
    if (channelId === undefined || commandId === undefined) {
      break;
    }
    targets.push({channelId, commandId});
  }

  return {type, targets};
};

// RGB Backlight Value IDs
// const BACKLIGHT_USE_SPLIT_BACKSPACE = 0x01;
// const BACKLIGHT_USE_SPLIT_LEFT_SHIFT = 0x02;
// const BACKLIGHT_USE_SPLIT_RIGHT_SHIFT = 0x03;
// const BACKLIGHT_USE_7U_SPACEBAR = 0x04;
// const BACKLIGHT_USE_ISO_ENTER = 0x05;
// const BACKLIGHT_DISABLE_HHKB_BLOCKER_LEDS = 0x06;
// const BACKLIGHT_DISABLE_WHEN_USB_SUSPENDEd = 0x07;
// const BACKLIGHT_DISABLE_AFTER_TIMEOUT = 0x08;
const BACKLIGHT_BRIGHTNESS = 0x09;
const BACKLIGHT_EFFECT = 0x0a;
// const BACKLIGHT_EFFECT_SPEED = 0x0b;
const BACKLIGHT_COLOR_1 = 0x0c;
const BACKLIGHT_COLOR_2 = 0x0d;
// const BACKLIGHT_CAPS_LOCK_INDICATOR_COLOR = 0x0e;
// const BACKLIGHT_CAPS_LOCK_INDICATOR_ROW_Col = 0x0f;
// const BACKLIGHT_LAYER_1_INDICATOR_COLOR = 0x10;
// const BACKLIGHT_LAYER_1_INDICATOR_ROW_COL = 0x11;
// const BACKLIGHT_LAYER_2_INDICATOR_COLOR = 0x12;
// const BACKLIGHT_LAYER_2_INDICATOR_ROW_COL = 0x13;
// const BACKLIGHT_LAYER_3_INDICATOR_COLOR = 0x14;
// const BACKLIGHT_LAYER_3_INDICATOR_ROW_COL = 0x15;
// const BACKLIGHT_ALPHAS_MODS = 0x16;
const BACKLIGHT_CUSTOM_COLOR = 0x17;

export const PROTOCOL_ALPHA = 7;
export const PROTOCOL_BETA = 8;
export const PROTOCOL_GAMMA = 9;

const cache: {[addr: string]: {hid: any}} = {};

const eqArr = <T>(arr1: T[], arr2: T[]) => {
  if (arr1.length !== arr2.length) {
    return false;
  }
  return arr1.every((val, idx) => arr2[idx] === val);
};

export const shiftTo16Bit = ([hi, lo]: [number, number]): number =>
  (hi << 8) | lo;

export const shiftFrom16Bit = (value: number): [number, number] => [
  value >> 8,
  value & 255,
];

const shiftBufferTo16Bit = (buffer: number[]): number[] => {
  const shiftedBuffer = [];
  for (let i = 0; i < buffer.length; i += 2) {
    shiftedBuffer.push(shiftTo16Bit([buffer[i], buffer[i + 1]]));
  }
  return shiftedBuffer;
};

const shiftBufferFrom16Bit = (buffer: number[]): number[] =>
  buffer.map(shiftFrom16Bit).flatMap((value) => value);

type Command = number;
type HIDAddress = string;
type Layer = number;
type Row = number;
type Column = number;
type GetCustomMenuValueOptions = {
  reportErrors?: boolean;
  active?: () => boolean;
  background?: boolean;
};
type CommandQueueArgs =
  | [number, number[], string | undefined, boolean, (() => void) | undefined]
  | (() => Promise<void | number[]>);
type CommandQueueEntry = {
  res: (val?: any) => void;
  rej: (error?: any) => void;
  args: CommandQueueArgs;
  active?: () => boolean;
  background?: boolean;
  queuedAt?: number;
  link?: Link;
};
type CommandQueue = Array<CommandQueueEntry>;

// Cancel stale work even when resume wins the race with a slow report.
let epoch = 0;
let paused = false;
export function pauseVIA(value: boolean) {
  if (value) epoch++;
  paused = value;
}
const macroLimit = 8192;
function checkMacroSize(size: number) {
  if (!Number.isInteger(size) || size < 1 || size > macroLimit)
    throw Error('宏区容量异常，已停止通信');
}
const connectionFailures = new Set<(path: string) => void>();
export function onConnectionFailure(listener: (path: string) => void) {
  connectionFailures.add(listener);
  return () => connectionFailures.delete(listener);
}

const globalCommandQueue: {
  [kbAddr: string]: {
    isFlushing: boolean;
    commandQueue: CommandQueue;
    delay?: number;
    pending?: {key: string; result: Promise<number[]>};
  };
} = {};

onVIADeviceRemoved((path) => {
  const queue = globalCommandQueue[path];
  delete cache[path];
  delete globalCommandQueue[path];
  for (const item of queue?.commandQueue.splice(0) ?? []) {
    if (typeof item.args !== 'function') countCommand('cancelled', item.link);
    item.rej(Error('设备已断开'));
  }
});

export const canConnect = (device: Device) => {
  try {
    new KeyboardAPI(device.path);
    return true;
  } catch {
    return false;
  }
};

export class KeyboardAPI {
  kbAddr: HIDAddress;

  constructor(path: string) {
    this.kbAddr = path;
    if (!cache[path]) {
      const device = initAndConnectDevice({path});
      cache[path] = {hid: device};
    }
  }

  refresh(kbAddr: HIDAddress) {
    this.kbAddr = kbAddr;
    this.commandQueueWrapper.pending = undefined;
    cache[kbAddr] = {
      ...cache[kbAddr],
      hid: initAndConnectDevice({path: kbAddr}),
    };
  }

  async getByteBuffer(): Promise<Uint8Array> {
    return this.getHID().readP();
  }

  async getProtocolVersion(reportErrors = true) {
    try {
      const [, hi, lo] = await this.hidCommand(
        APICommand.GET_PROTOCOL_VERSION,
        [],
        undefined,
        reportErrors,
      );
      return shiftTo16Bit([hi, lo]);
    } catch (e) {
      return -1;
    }
  }

  async getKey(layer: Layer, row: Row, col: Column) {
    const buffer = await this.hidCommand(
      APICommand.DYNAMIC_KEYMAP_GET_KEYCODE,
      [layer, row, col],
    );
    return shiftTo16Bit([buffer[4], buffer[5]]);
  }

  async getLayerCount(protocol?: number) {
    const version = protocol ?? (await this.getProtocolVersion());
    if (version >= PROTOCOL_BETA) {
      const [, count] = await this.hidCommand(
        APICommand.DYNAMIC_KEYMAP_GET_LAYER_COUNT,
      );
      return count;
    }

    return 4;
  }

  async readRawMatrix(
    matrix: MatrixInfo,
    layer: number,
    protocol?: number,
    active: () => boolean = () => true,
  ): Promise<Keymap> {
    const version = protocol ?? (await this.getProtocolVersion());
    if (version >= PROTOCOL_BETA) {
      return this.fastReadRawMatrix(matrix, layer, active);
    }
    if (version === PROTOCOL_ALPHA) {
      return this.slowReadRawMatrix(matrix, layer, active);
    }
    throw new Error('Unsupported protocol version');
  }

  async getKeymapBuffer(
    offset: number,
    size: number,
    active?: () => boolean,
  ): Promise<number[]> {
    if (
      !Number.isInteger(offset) ||
      offset < 0 ||
      offset + size > 65536 ||
      !Number.isInteger(size) ||
      size < 1 ||
      size > 28
    ) {
      throw new Error('Max data length is 28');
    }
    // id_dynamic_keymap_get_buffer <offset> <size> ^<data>
    // offset is 16bit. size is 8bit. data is 16bit keycode values, maximum 28 bytes.
    const res = await this.hidCommand(
      APICommand.DYNAMIC_KEYMAP_GET_BUFFER,
      [...shiftFrom16Bit(offset), size],
      undefined,
      true,
      undefined,
      active,
    );
    if (res.length < 4 + size) throw Error('键位读取不完整');
    return res.slice(4, size + 4);
  }

  private readNativeLayer(
    layer: number,
    active: () => boolean,
    link: Link,
  ): Promise<number[]> {
    const hid = this.getHID(),
      queuedAt = performance.now(),
      scheduled = epoch;
    const current = () =>
      !paused &&
      scheduled === epoch &&
      active() &&
      cache[this.kbAddr]?.hid === hid;
    const queue = this.commandQueueWrapper;
    const cmd = APICommand.DYNAMIC_KEYMAP_GET_BUFFER;
    return new Promise((res, rej) => {
      const args = async () => {
        if (!hid.canReadLayer(layer)) throw Error('需要重新读取键位层');
        const start = performance.now();
        try {
          const result = await hid.readLayer(layer, current);
          for (const [i, us] of result.micros.entries()) {
            countCommand('attempts', link);
            matchedCommand(link, i === 0 ? start - queuedAt : 0, us / 1000);
            recordCommand(link, cmd, us / 1000);
          }
          if (result.error) throw Error(result.error);
          if (!current()) {
            countCommand('cancelled', link);
            throw Error('设备已切换');
          }
          return shiftBufferTo16Bit(result.bytes);
        } catch (e) {
          if (!current()) throw e;
          countCommand('attempts', link);
          const failure = new TransferFailure(
            e,
            link,
            String(e).includes('不匹配'),
          );
          recordCommand(link, cmd, performance.now() - start, failure);
          throw failure;
        }
      };
      queue.pending = undefined;
      queue.commandQueue.push({
        args,
        res,
        rej,
        active: current,
        link,
        queuedAt,
      });
      if (!queue.isFlushing) void this.flushQueue();
    });
  }

  async fastReadRawMatrix(
    {rows, cols}: MatrixInfo,
    layer: number,
    active: () => boolean = () => true,
  ): Promise<number[]> {
    const hid = cache[this.kbAddr]?.hid;
    const link = profileFor(hid)?.connection;
    if (
      rows === 8 &&
      cols === 16 &&
      Number.isInteger(layer) &&
      layer >= 0 &&
      layer < 4 &&
      (link === 'USB' || link === '2.4G') &&
      hid?.canReadLayer?.(layer)
    ) {
      return this.readNativeLayer(layer, active, link);
    }
    const bytes = rows * cols * 2,
      result: number[] = [];
    for (let i = 0; i < bytes; i += 28) {
      if (!active()) throw Error('设备已切换');
      const part = await this.getKeymapBuffer(
        layer * bytes + i,
        Math.min(28, bytes - i),
        active,
      );
      if (!active()) throw Error('设备已切换');
      result.push(...shiftBufferTo16Bit(part));
    }
    return result;
  }

  async slowReadRawMatrix(
    {rows, cols}: MatrixInfo,
    layer: number,
    active: () => boolean = () => true,
  ): Promise<number[]> {
    const length = rows * cols;
    const res: number[] = [];
    for (let i = 0; i < length; i++) {
      if (!active()) throw Error('设备已切换');
      res.push(await this.getKey(layer, Math.floor(i / cols), i % cols));
    }
    return res;
  }

  async writeRawMatrix(
    matrixInfo: MatrixInfo,
    keymap: number[][],
  ): Promise<void> {
    const version = await this.getProtocolVersion();
    if (version >= PROTOCOL_BETA) {
      return this.fastWriteRawMatrix(keymap);
    }
    if (version === PROTOCOL_ALPHA) {
      return this.slowWriteRawMatrix(matrixInfo, keymap);
    }
  }

  async slowWriteRawMatrix(
    {cols}: MatrixInfo,
    keymap: number[][],
  ): Promise<void> {
    for (const [layerIdx, layer] of keymap.entries()) {
      for (const [keyIdx, keycode] of layer.entries()) {
        await this.setKey(
          layerIdx,
          Math.floor(keyIdx / cols),
          keyIdx % cols,
          keycode,
        );
      }
    }
  }

  async fastWriteRawMatrix(keymap: number[][]): Promise<void> {
    const data = keymap.flatMap((layer) => layer.map((key) => key));
    const shiftedData = shiftBufferFrom16Bit(data);
    const bufferSize = 28;
    for (let offset = 0; offset < shiftedData.length; offset += bufferSize) {
      const buffer = shiftedData.slice(offset, offset + bufferSize);
      await this.hidCommand(APICommand.DYNAMIC_KEYMAP_SET_BUFFER, [
        ...shiftFrom16Bit(offset),
        buffer.length,
        ...buffer,
      ]);
    }
  }

  async getKeyboardValue(
    command: KeyboardValue,
    parameters: number[],
    resultLength = 1,
    active?: () => boolean,
  ): Promise<number[]> {
    const bytes = [command, ...parameters];
    const res = await this.hidCommand(
      APICommand.GET_KEYBOARD_VALUE,
      bytes,
      undefined,
      true,
      undefined,
      active,
      command === KeyboardValue.SWITCH_MATRIX_STATE,
    );
    return res.slice(1 + bytes.length, 1 + bytes.length + resultLength);
  }

  async setKeyboardValue(command: KeyboardValue, ...rest: number[]) {
    const bytes = [command, ...rest];
    await this.hidCommand(APICommand.SET_KEYBOARD_VALUE, bytes);
  }

  async getEncoderValue(
    layer: number,
    id: number,
    isClockwise: boolean,
  ): Promise<number> {
    const bytes = [layer, id, +isClockwise];
    const res = await this.hidCommand(
      APICommand.DYNAMIC_KEYMAP_GET_ENCODER,
      bytes,
    );
    return shiftTo16Bit([res[4], res[5]]);
  }

  async setEncoderValue(
    layer: number,
    id: number,
    isClockwise: boolean,
    keycode: number,
  ): Promise<void> {
    const bytes = [layer, id, +isClockwise, ...shiftFrom16Bit(keycode)];
    await this.hidCommand(APICommand.DYNAMIC_KEYMAP_SET_ENCODER, bytes);
  }

  async getCustomMenuValue(
    commandBytes: number[],
    {reportErrors = true, active, background}: GetCustomMenuValueOptions = {},
  ): Promise<number[]> {
    const res = await this.hidCommand(
      APICommand.CUSTOM_MENU_GET_VALUE,
      commandBytes,
      'CUSTOM_MENU_GET_VALUE',
      reportErrors,
      undefined,
      active,
      background,
    );
    return res.slice(0 + commandBytes.length);
  }

  async setCustomMenuValue(...args: number[]): Promise<void> {
    await this.sendCustomMenuValue(args);
  }

  async sendCustomMenuValue(
    bytes: number[],
    onSent?: () => void,
  ): Promise<void> {
    await this.hidCommand(
      APICommand.CUSTOM_MENU_SET_VALUE,
      bytes,
      'CUSTOM_MENU_SET_VALUE',
      true,
      onSent,
    );
  }

  async getPerKeyRGBMatrix(ledIndexMapping: number[]): Promise<number[][]> {
    const res = await Promise.all(
      ledIndexMapping.map((ledIndex) =>
        this.hidCommand(
          APICommand.CUSTOM_MENU_GET_VALUE,
          [
            ...PER_KEY_RGB_CHANNEL_COMMAND,
            ledIndex,
            1, // count
          ],
          'CUSTOM_MENU_GET_VALUE',
        ),
      ),
    );
    return res.map((r) => [...r.slice(5, 7)]);
  }

  async setPerKeyRGBMatrix(
    index: number,
    hue: number,
    sat: number,
  ): Promise<void> {
    await this.hidCommand(
      APICommand.CUSTOM_MENU_SET_VALUE,
      [
        ...PER_KEY_RGB_CHANNEL_COMMAND,
        index,
        1, // count
        hue,
        sat,
      ],
      'CUSTOM_MENU_SET_VALUE',
    );
  }

  async getBacklightValue(
    command: LightingValue,
    resultLength = 1,
  ): Promise<number[]> {
    const bytes = [command];
    const res = await this.hidCommand(
      APICommand.BACKLIGHT_CONFIG_GET_VALUE,
      bytes,
    );
    return res.slice(2, 2 + resultLength);
  }

  async setBacklightValue(command: LightingValue, ...rest: number[]) {
    const bytes = [command, ...rest];
    await this.hidCommand(APICommand.BACKLIGHT_CONFIG_SET_VALUE, bytes);
  }

  async getRGBMode() {
    const bytes = [BACKLIGHT_EFFECT];
    const [, , val] = await this.hidCommand(
      APICommand.BACKLIGHT_CONFIG_GET_VALUE,
      bytes,
    );
    return val;
  }

  async getBrightness() {
    const bytes = [BACKLIGHT_BRIGHTNESS];
    const [, , brightness] = await this.hidCommand(
      APICommand.BACKLIGHT_CONFIG_GET_VALUE,
      bytes,
    );
    return brightness;
  }

  async getColor(colorNumber: number) {
    const bytes = [colorNumber === 1 ? BACKLIGHT_COLOR_1 : BACKLIGHT_COLOR_2];
    const [, , hue, sat] = await this.hidCommand(
      APICommand.BACKLIGHT_CONFIG_GET_VALUE,
      bytes,
    );
    return {hue, sat};
  }

  async setColor(colorNumber: number, hue: number, sat: number) {
    const bytes = [
      colorNumber === 1 ? BACKLIGHT_COLOR_1 : BACKLIGHT_COLOR_2,
      hue,
      sat,
    ];
    await this.hidCommand(APICommand.BACKLIGHT_CONFIG_SET_VALUE, bytes);
  }

  async getCustomColor(colorNumber: number) {
    const bytes = [BACKLIGHT_CUSTOM_COLOR, colorNumber];
    const [, , , hue, sat] = await this.hidCommand(
      APICommand.BACKLIGHT_CONFIG_GET_VALUE,
      bytes,
    );
    return {hue, sat};
  }

  async setCustomColor(colorNumber: number, hue: number, sat: number) {
    const bytes = [BACKLIGHT_CUSTOM_COLOR, colorNumber, hue, sat];
    await this.hidCommand(APICommand.BACKLIGHT_CONFIG_SET_VALUE, bytes);
  }

  async setRGBMode(effect: number) {
    const bytes = [BACKLIGHT_EFFECT, effect];
    await this.hidCommand(APICommand.BACKLIGHT_CONFIG_SET_VALUE, bytes);
  }

  async commitCustomMenu(channel: number) {
    await this.hidCommand(
      APICommand.CUSTOM_MENU_SAVE,
      [channel],
      'CUSTOM_MENU_SAVE',
    );
  }

  async saveLighting() {
    await this.hidCommand(APICommand.BACKLIGHT_CONFIG_SAVE);
  }

  async resetEEPROM() {
    await this.hidCommand(APICommand.EEPROM_RESET);
  }

  async setKey(layer: Layer, row: Row, column: Column, val: number) {
    const res = await this.hidCommand(APICommand.DYNAMIC_KEYMAP_SET_KEYCODE, [
      layer,
      row,
      column,
      ...shiftFrom16Bit(val),
    ]);
    return shiftTo16Bit([res[4], res[5]]);
  }

  async getMacroCount() {
    const [, count] = await this.hidCommand(
      APICommand.DYNAMIC_KEYMAP_MACRO_GET_COUNT,
    );
    return count;
  }

  // size is 16 bit
  async getMacroBufferSize() {
    const [, hi, lo] = await this.hidCommand(
      APICommand.DYNAMIC_KEYMAP_MACRO_GET_BUFFER_SIZE,
    );
    return shiftTo16Bit([hi, lo]);
  }

  // From protocol: id_dynamic_keymap_macro_get_buffer <offset> <size> ^<data>
  // offset is 16bit. size is 8bit.
  async getMacroBytes(active: () => boolean = () => true): Promise<number[]> {
    if (!active()) throw Error('设备已切换');
    const macroBufferSize = await this.getMacroBufferSize();
    // Desktop safety budget, not a reported hardware capacity.
    checkMacroSize(macroBufferSize);
    const deadline = performance.now() + 30000;
    // Can only get 28 bytes at a time
    const bytes: number[] = [];
    // Stop at the first failed read instead of queueing the entire buffer on a sleeping receiver.
    for (let offset = 0; offset < macroBufferSize; offset += 28) {
      if (!active()) throw Error('设备已切换');
      if (performance.now() >= deadline)
        throw Error('宏区读取超时，请重新读取');
      const size = Math.min(28, macroBufferSize - offset);
      const response = await this.hidCommand(
        APICommand.DYNAMIC_KEYMAP_MACRO_GET_BUFFER,
        [...shiftFrom16Bit(offset), size],
        undefined,
        true,
        undefined,
        active,
      );
      if (response.length < 4 + size || response[3] !== size)
        throw Error('宏区读取不完整');
      bytes.push(...response.slice(4, 4 + size));
    }
    return bytes;
  }

  // From protocol: id_dynamic_keymap_macro_set_buffer <offset> <size> <data>
  // offset is 16bit. size is 8bit. data is ASCII characters and null (0x00) delimiters/terminator, maximum 28 bytes.
  // async setMacros(macros: Macros[]) {
  async setMacroBytes(
    data: number[],
    active: () => boolean = () => true,
    expectedSize?: number,
  ) {
    const check = () => {
      if (!active()) throw Error('设备已切换');
    };
    check();
    const macroBufferSize = await this.getMacroBufferSize();
    checkMacroSize(macroBufferSize);
    const size = data.length;
    check();
    if (expectedSize !== undefined && macroBufferSize !== expectedSize)
      throw Error('宏区容量已变化');
    if (size > macroBufferSize) {
      throw new Error(
        `Macro size (${size}) exceeds buffer size (${macroBufferSize})`,
      );
    }

    const lastOffset = macroBufferSize - 1;
    const lastOffsetBytes = shiftFrom16Bit(lastOffset);

    // Clear the entire macro buffer before rewriting
    await this.resetMacros(active);
    check();
    // set last byte in buffer to non-zero (0xFF) to indicate write-in-progress
    await this.hidCommand(
      APICommand.DYNAMIC_KEYMAP_MACRO_SET_BUFFER,
      [...shiftFrom16Bit(lastOffset), 1, 0xff],
      undefined,
      true,
      undefined,
      active,
    );

    // Can only write 28 bytes at a time
    const bufferSize = 28;
    // If the buffer is full, only the completion report may write its final zero.
    for (
      let offset = 0;
      offset < Math.min(data.length, lastOffset);
      offset += bufferSize
    ) {
      check();
      const buffer = data.slice(
        offset,
        Math.min(offset + bufferSize, lastOffset),
      );
      await this.hidCommand(
        APICommand.DYNAMIC_KEYMAP_MACRO_SET_BUFFER,
        [...shiftFrom16Bit(offset), buffer.length, ...buffer],
        undefined,
        true,
        undefined,
        active,
      );
    }
    // Never mark a partial or disconnected write as complete.
    check();
    await this.hidCommand(
      APICommand.DYNAMIC_KEYMAP_MACRO_SET_BUFFER,
      [...lastOffsetBytes, 1, 0x00],
      undefined,
      true,
      undefined,
      active,
    );
  }

  async resetMacros(active?: () => boolean) {
    await this.hidCommand(
      APICommand.DYNAMIC_KEYMAP_MACRO_RESET,
      [],
      undefined,
      true,
      undefined,
      active,
    );
  }

  get commandQueueWrapper() {
    if (!globalCommandQueue[this.kbAddr]) {
      globalCommandQueue[this.kbAddr] = {isFlushing: false, commandQueue: []};
      return globalCommandQueue[this.kbAddr];
    }
    return globalCommandQueue[this.kbAddr];
  }

  async timeout(time: number) {
    this.commandQueueWrapper.pending = undefined;
    return new Promise((res, rej) => {
      this.commandQueueWrapper.commandQueue.push({
        res,
        rej,
        args: () =>
          new Promise((r) =>
            setTimeout(() => {
              r(undefined);
              res(undefined);
            }, time),
          ),
      });
      if (!this.commandQueueWrapper.isFlushing) {
        this.flushQueue();
      }
    });
  }

  isCommandQueueIdle() {
    return (
      !this.commandQueueWrapper.isFlushing &&
      this.commandQueueWrapper.commandQueue.length === 0
    );
  }

  backgroundDelay() {
    return globalCommandQueue[this.kbAddr]?.delay ?? 0;
  }

  async waitForCommandQueueIdle() {
    if (this.isCommandQueueIdle()) {
      return;
    }

    await this.timeout(0);
  }

  async hidCommand(
    command: Command,
    bytes: Array<number> = [],
    commandName?: string,
    reportErrors = true,
    onSent?: () => void,
    active?: () => boolean,
    background = false,
  ): Promise<number[]> {
    const owner = this.commandQueueWrapper;
    // Share only adjacent, unguarded immutable metadata reads. A barrier,
    // dynamic read, write, detach or pause always ends the sharing window.
    const key =
      !paused &&
      !active &&
      !onSent &&
      !background &&
      !bytes.length &&
      !commandName &&
      [1, 12, 13, 17].includes(command)
        ? [epoch, command, reportErrors].join(':')
        : undefined;
    if (key && owner.pending?.key === key)
      return (await owner.pending.result).slice();
    owner.pending = undefined;
    const result = new Promise<number[]>((res, rej) => {
      const connection = profileFor(cache[this.kbAddr]?.hid)?.connection;
      const link =
        connection === 'USB' || connection === '2.4G' ? connection : undefined;
      const scheduled = epoch;
      const allowed = () =>
        scheduled === epoch &&
        !paused &&
        globalCommandQueue[this.kbAddr] === owner &&
        (!active || active());
      const queue = this.commandQueueWrapper.commandQueue;
      const entry: CommandQueueEntry = {
        res,
        rej,
        args: [command, bytes, commandName, reportErrors, onSent],
        queuedAt: performance.now(),
        link,
        active: allowed,
        background,
      };
      // Only unsolicited refreshes yield. Never reorder user transactions or a barrier.
      let i = queue.length;
      if (!background) while (i > 0 && queue[i - 1].background) i--;
      queue.splice(i, 0, entry);
      if (!this.commandQueueWrapper.isFlushing) {
        this.flushQueue();
      }
    });
    if (!key) return result;
    owner.pending = {key, result};
    try {
      return (await result).slice();
    } finally {
      if (owner.pending?.result === result) owner.pending = undefined;
    }
  }

  async flushQueue() {
    const queue = this.commandQueueWrapper;
    if (queue.isFlushing) return;
    queue.isFlushing = true;
    try {
      while (queue.commandQueue.length) {
        const {res, rej, args, queuedAt, link, active} =
          queue.commandQueue.shift()!;
        if (active && !active()) {
          countCommand('cancelled', link);
          rej(Error('设备已切换'));
          continue;
        }
        try {
          if (typeof args === 'function') {
            res(await args());
          } else {
            const [cmd, bytes] = args;
            const prefix = [cmd, ...bytes];
            const hid = this.getHID();
            const confirm =
              hid.needsConfirmation(prefix) &&
              [1, 4, 8, 12, 13, 14, 17, 18, 20].includes(cmd);
            const issue = async () => {
              const start = performance.now();
              try {
                const data = await this._hidCommand(
                  ...args,
                  queuedAt,
                  link,
                  active,
                );
                const elapsed = performance.now() - start;
                recordCommand(link, cmd, elapsed);
                const limit = link === '2.4G' ? 55 : 30;
                queue.delay = Math.round(
                  (queue.delay ?? 0) * 0.75 +
                    Math.min(300, Math.max(0, elapsed - limit)) * 0.25,
                );
                return data;
              } catch (e) {
                queue.delay = 250;
                recordCommand(link, cmd, performance.now() - start, e);
                throw e;
              }
            };
            const data = await issue();
            if (active && !active()) throw Error('设备已切换');
            if (confirm) {
              const check = await issue();
              if (active && !active()) throw Error('设备已切换');
              if (!eqArr(data, check))
                throw new TransferFailure(
                  '超时后两次读取不一致，请重新读取',
                  link,
                  true,
                );
              hid.confirmed(prefix);
            }
            res(data);
          }
        } catch (e: any) {
          rej(e);
          // Never replay queued writes when a preceding transfer is unconfirmed.
          if (e instanceof TransferFailure) {
            for (const stale of queue.commandQueue.splice(0)) {
              if (typeof stale.args !== 'function')
                countCommand('cancelled', stale.link);
              stale.rej(e);
            }
            // Discovery owns handshake retries. Never retry or replay user commands here.
            if (
              (typeof args === 'function' ||
                args[0] !== APICommand.GET_PROTOCOL_VERSION) &&
              !e.mismatch
            ) {
              for (const listener of connectionFailures) listener(this.kbAddr);
            }
          }
          if (
            typeof args !== 'function' &&
            args[3] &&
            cache[this.kbAddr] &&
            (!active || active())
          ) {
            const deviceInfo = extractDeviceInfo(this.getHID());
            store.dispatch(
              logAppError({message: getMessageFromError(e), deviceInfo}),
            );
          }
        }
      }
    } finally {
      queue.isFlushing = false;
    }
  }

  getHID() {
    return cache[this.kbAddr].hid;
  }

  addUISyncRequestHandler(handler: (request: UISyncRequest) => void) {
    return this.getHID().addInputReportHandler((buffer: Uint8Array) => {
      const request = parseUISyncRequest(buffer);
      if (!request) {
        return false;
      }

      handler(request);
      return true;
    });
  }

  async _hidCommand(
    command: Command,
    bytes: Array<number> = [],
    commandName?: string,
    reportErrors = true,
    onSent?: () => void,
    queuedAt = performance.now(),
    link?: Link,
    active?: () => boolean,
  ): Promise<any> {
    const commandBytes = [...[COMMAND_START, command], ...bytes];
    const paddedArray = new Array(33).fill(0);
    commandBytes.forEach((val, idx) => {
      paddedArray[idx] = val;
    });

    const hid = this.getHID();
    const started = performance.now();
    countCommand('attempts', link);
    try {
      await hid.write(paddedArray, commandBytes.slice(1), active);
    } catch (error) {
      if (
        active &&
        !active() &&
        error instanceof Error &&
        error.message === '设备已切换'
      )
        throw error;
      throw new TransferFailure(error, link);
    }
    const reply = hid.readP() as Promise<Uint8Array>;
    let callbackError: Error | undefined;
    try {
      onSent?.();
    } catch (error) {
      callbackError = error instanceof Error ? error : Error('发送回调失败');
    }
    const buffer = Array.from(
      await reply.catch((error) => {
        throw new TransferFailure(error, link);
      }),
    );
    if (
      !eqArr(commandBytes.slice(1), buffer.slice(0, commandBytes.length - 1))
    ) {
      throw new TransferFailure(
        `键盘响应不匹配 (${APICommandValueToName[command] ?? command})`,
        link,
        true,
      );
    }
    matchedCommand(link, started - queuedAt, performance.now() - started);
    if (callbackError) throw callbackError;
    return buffer;
  }
}
