import type {KeyboardAPI} from '../keyboard-api';
import {
  DelayTerminator,
  KeyActionPrefix,
  MacroTerminator,
  KeyAction,
  IMacroAPI,
} from './macro-api.common';
import {RawKeycodeSequence, RawKeycodeSequenceAction} from './types';

export class MacroAPIV11 implements IMacroAPI {
  constructor(
    private keyboardApi: KeyboardAPI,
    private basicKeyToByte: Record<string, number>,
    private byteToKey: Record<number, string>,
  ) {}

  async readRawKeycodeSequences(): Promise<RawKeycodeSequence[]> {
    const bytes = await this.keyboardApi.getMacroBytes();
    const macroCount = await this.keyboardApi.getMacroCount();
    return this.decode(bytes, macroCount);
  }
  decode(bytes: number[], macroCount: number): RawKeycodeSequence[] {
    let macroId = 0;
    let i = 0;
    const sequences: RawKeycodeSequence[] = [];
    let currentSequence: RawKeycodeSequence = [];

    // If macroCount is 0, macros are disabled
    if (macroCount === 0) {
      throw Error('Macros are disabled');
    }

    while (i < bytes.length && macroId < macroCount) {
      let byte = bytes[i];
      switch (byte) {
        case MacroTerminator:
          sequences[macroId] = currentSequence;
          macroId++;
          currentSequence = [];
          break;
        case KeyActionPrefix:
          byte = bytes[++i];
          switch (byte) {
            case KeyAction.Tap:
            case KeyAction.Down:
            case KeyAction.Up: {
              const action =
                byte === KeyAction.Tap
                  ? RawKeycodeSequenceAction.Tap
                  : byte === KeyAction.Down
                    ? RawKeycodeSequenceAction.Down
                    : RawKeycodeSequenceAction.Up;
              const value = bytes[++i];
              const key = this.byteToKey[value];
              if (
                !value ||
                !key ||
                key.startsWith('_') ||
                this.basicKeyToByte[key] !== value
              )
                throw Error('宏动作键码无效');
              currentSequence.push([action, key]);
              break;
            }
            case KeyAction.Delay:
              let delayBytes = [];
              byte = bytes[++i];
              while (byte !== DelayTerminator && i < bytes.length) {
                delayBytes.push(byte);
                byte = bytes[++i];
              }
              if (
                byte !== DelayTerminator ||
                !delayBytes.length ||
                delayBytes.length > 4 ||
                delayBytes.some((b) => b < 48 || b > 57)
              )
                throw Error('宏延时数据无效');
              const delayValue = delayBytes.reduce((acc, byte) => {
                acc += String.fromCharCode(byte);
                return acc;
              }, '');
              currentSequence.push([
                RawKeycodeSequenceAction.Delay,
                // Keep leading zeroes when rewriting an untouched slot.
                delayValue.length > 1 && delayValue.startsWith('0')
                  ? delayValue
                  : Number(delayValue),
              ]);
              break;
            default:
              throw `Expected a KeyAction to follow the KeyActionPrefix. Received ${byte} instead.`;
          }
          break;
        default: {
          const char = String.fromCharCode(byte);
          if (
            currentSequence.length &&
            currentSequence[currentSequence.length - 1][0] ===
              RawKeycodeSequenceAction.CharacterStream
          ) {
            currentSequence[currentSequence.length - 1] = [
              RawKeycodeSequenceAction.CharacterStream,
              (currentSequence[currentSequence.length - 1][1] as string) + char,
            ];
          } else {
            currentSequence.push([
              RawKeycodeSequenceAction.CharacterStream,
              char,
            ]);
          }
          break;
        }
      }
      i++;
    }

    return sequences;
  }
  rawKeycodeSequencesToMacroBytes(sequences: RawKeycodeSequence[]) {
    return sequences.flatMap((sequence) => {
      const bytes: number[] = [];
      sequence.forEach((element) => {
        switch (element[0]) {
          case RawKeycodeSequenceAction.Tap:
            bytes.push(
              KeyActionPrefix,
              KeyAction.Tap,
              this.basicKeyToByte[element[1]],
            );
            break;
          case RawKeycodeSequenceAction.Down:
            bytes.push(
              KeyActionPrefix,
              KeyAction.Down,
              this.basicKeyToByte[element[1]],
            );
            break;
          case RawKeycodeSequenceAction.Up:
            bytes.push(
              KeyActionPrefix,
              KeyAction.Up,
              this.basicKeyToByte[element[1]],
            );
            break;
          case RawKeycodeSequenceAction.Delay:
            const delay = String(element[1]);
            bytes.push(
              KeyActionPrefix,
              KeyAction.Delay,
              ...delay.split('').map((char) => char.charCodeAt(0)),
              DelayTerminator,
            );
            break;
          case RawKeycodeSequenceAction.CharacterStream:
            for (const char of element[1] as string)
              bytes.push(char.charCodeAt(0));
            break;
        }
      });

      bytes.push(MacroTerminator);
      return bytes;
    });
  }
  async writeRawKeycodeSequences(sequences: RawKeycodeSequence[]) {
    const macroBytes = this.rawKeycodeSequencesToMacroBytes(sequences);
    await this.keyboardApi.setMacroBytes(macroBytes);
  }
}
