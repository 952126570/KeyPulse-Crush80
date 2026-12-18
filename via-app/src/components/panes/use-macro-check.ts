import {useMemo} from 'react';
import {useAppSelector} from 'src/store/hooks';
import {
  getSelectedConnectedDevice,
  getSelectedKeyboardAPI,
} from 'src/store/devicesSlice';
import {getSelectedKeycodesVersion} from 'src/store/firmwareSlice';
import {
  getAST,
  getExpressions,
  getMacroBufferSize,
} from 'src/store/macrosSlice';
import {getMacroAPI, isDelaySupported} from 'src/utils/macro-api';
import {getBasicKeyDict} from 'src/utils/key-to-byte/dictionary-store';
import {planMacros} from '../../device/macro-plan';
export function useMacroCheck() {
  const device = useAppSelector(getSelectedConnectedDevice),
    api = useAppSelector(getSelectedKeyboardAPI),
    version = useAppSelector(getSelectedKeycodesVersion),
    limit = useAppSelector(getMacroBufferSize),
    ast = useAppSelector(getAST),
    previous = useAppSelector(getExpressions);
  return useMemo(() => {
    const codec = device && api && getMacroAPI(device.protocol, version, api);
    return (list: string[]) => {
      if (!device || !codec) throw Error('请重新连接设备');
      return planMacros(
        list,
        previous,
        ast,
        limit,
        getBasicKeyDict(device.protocol, version),
        isDelaySupported(device.protocol),
        codec,
      ).bytes.length;
    };
  }, [device, api, version, limit, previous, ast]);
}
