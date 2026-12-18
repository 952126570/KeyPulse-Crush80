import {getByteToKey} from '../key';
import {getBasicKeyDict} from '../key-to-byte/dictionary-store';
import type {KeyboardAPI} from '../keyboard-api';
import {compileMacro} from '../../device/macro-plan';
import type {ValidationResult} from './macro-api.common';
import {MacroAPI} from './macro-api';
import {MacroAPIV11} from './macro-api.v11';

export const getMacroAPI = (
  protocol: number,
  keycodesVersion: number | undefined,
  keyboardApi: KeyboardAPI,
) => {
  const basicKeyToByte = getBasicKeyDict(protocol, keycodesVersion);
  const byteToKey = getByteToKey(basicKeyToByte);
  return protocol >= 11
    ? new MacroAPIV11(keyboardApi, basicKeyToByte, byteToKey)
    : new MacroAPI(keyboardApi, basicKeyToByte, byteToKey);
};

export const getMacroValidator =
  (protocol: number, version?: number) =>
  (text: string): ValidationResult => {
    try {
      compileMacro(
        text,
        getBasicKeyDict(protocol, version ?? 0),
        isDelaySupported(protocol),
      );
      return {isValid: true};
    } catch (error) {
      return {
        isValid: false,
        errorMessage: error instanceof Error ? error.message : '宏格式无效',
      };
    }
  };

export const isDelaySupported = (protocol: number) => protocol >= 11;
