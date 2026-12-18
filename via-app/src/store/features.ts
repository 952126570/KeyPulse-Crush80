import {createSelector} from '@reduxjs/toolkit';
import type {AppThunk} from './index';
import {
  getSelectedConnectedDevice,
  getSelectedKeyboardAPI,
} from './devicesSlice';
import {getSelectedDefinition} from './definitionsSlice';
import {
  getNumberOfLayers,
  getSelectedRawLayers,
  saveKeymapSuccess,
} from './keymapSlice';
import {readBackupLayers} from '../device/keymap';
import {
  getCustomCommands,
  getSelectedCustomMenuData,
  updateV3MenuData,
} from './menusSlice';
import {getAST, getMacroBufferSize, loadMacros} from './macrosSlice';
import {capabilities, requiredReads} from '../device/capabilities';
import {macroStatus, unreadableMacro} from '../device/macro-journal';
import {hasLighting, lighting, valid} from '../device/lighting';
import type {DeviceSession} from '../device/session';
import type {RootState} from './index';

export const getCapabilities = createSelector(
  getSelectedConnectedDevice,
  getCustomCommands,
  (s: RootState) => s.macros.status,
  (s: RootState) => s.menus.status,
  (s: RootState) => s.firmware.query,
  (dev, commands, macros, lights, firmware) =>
    capabilities(dev, hasLighting(commands), macros, lights, firmware),
);
// Caller owns the session for the whole read, or for the entire restore.
const readFeatures =
  (
    session: DeviceSession,
    page: 'macros' | 'backup',
  ): AppThunk<Promise<void>> =>
  async (dispatch, get) => {
    const dev = getSelectedConnectedDevice(get());
    if (!dev || !session.active()) throw Error('设备已切换');
    const status = macroStatus(dev);
    if (status === 'unavailable') throw Error(unreadableMacro);
    const pending = status === 'pending';
    if (pending && page === 'backup')
      throw Error('请先在宏管理中处理上次未确认的写入');
    const needed = requiredReads(page, getCapabilities(get()), pending);
    const readLayout = async () => {
      const api = getSelectedKeyboardAPI(get());
      const def = getSelectedDefinition(get());
      if (!api || !def) throw Error('请重新连接键盘');
      const {matrix} = def;
      return readBackupLayers(
        getNumberOfLayers(get()),
        matrix.rows * matrix.cols,
        () => api.getLayerCount(dev.protocol),
        (index) =>
          api.readRawMatrix(matrix, index, dev.protocol, session.active),
        session.active,
      );
    };
    const layers = page === 'backup' ? await readLayout() : undefined;
    for (const feature of needed) {
      if (!session.active()) throw Error('设备已切换');
      if (feature === 'macros') {
        await dispatch(loadMacros(dev));
        if (get().macros.status !== 'supported')
          throw Error('宏区读取失败，请唤醒键盘后重试');
      } else {
        try {
          await dispatch(updateV3MenuData(dev));
          if (
            !valid(
              lighting(
                getSelectedCustomMenuData(get()),
                getCustomCommands(get()),
              ),
            )
          )
            throw Error();
        } catch {
          throw Error('灯光读取失败，请唤醒键盘后重试');
        }
      }
    }
    if (!session.active()) throw Error('设备已切换');
    if (layers) dispatch(saveKeymapSuccess({layers, devicePath: dev.path}));
  };

export const prepareFeatures =
  (
    session: DeviceSession,
    page: 'macros' | 'backup',
  ): AppThunk<Promise<void>> =>
  async (dispatch) => {
    const release = session.begin('read');
    if (!release) throw Error('设备忙，请稍后重试');
    try {
      await dispatch(readFeatures(session, page));
    } finally {
      release();
    }
  };

export function backupValues(state: RootState) {
  return JSON.stringify([
    getSelectedRawLayers(state).map((layer) => layer.keymap),
    // A tap and separate down/up events look identical but use different capacity.
    getAST(state),
    getMacroBufferSize(state),
    lighting(getSelectedCustomMenuData(state), getCustomCommands(state)),
  ]);
}

export const verifyRestoreSource =
  (session: DeviceSession, before: string): AppThunk<Promise<boolean>> =>
  async (dispatch, get) => {
    await dispatch(readFeatures(session, 'backup'));
    return session.active() && before === backupValues(get());
  };
