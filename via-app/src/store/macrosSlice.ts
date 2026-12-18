import {planMacros} from '../device/macro-plan';
import {getBasicKeyDict} from '../utils/key-to-byte/dictionary-store';
import {macroJournal, type MacroPort} from '../device/macro-journal';
import {createSelector, createSlice, PayloadAction} from '@reduxjs/toolkit';
import {KeyboardAPI} from 'src/utils/keyboard-api';
import {getMacroAPI, isDelaySupported} from 'src/utils/macro-api';
import {
  rawSequenceToOptimizedSequence,
  sequenceToExpression,
} from 'src/utils/macro-api/macro-api.common';
import {RawKeycodeSequence} from 'src/utils/macro-api/types';
import type {ConnectedDevice} from '../types/types';
import {
  clearAllDevices,
  selectDevice,
  getDeviceGeneration,
  getSelectedConnectedDevice,
  getSelectedKeyboardAPI,
} from './devicesSlice';
import type {AppThunk, RootState} from './index';
import {getSelectedKeycodesVersion} from './firmwareSlice';

type MacrosState = {
  ast: RawKeycodeSequence[];
  macroBufferSize: number;
  macroCount: number;
  isFeatureSupported: boolean;
  status: import('../device/capabilities').ReadState;
};

const macrosInitialState: MacrosState = {
  ast: [],
  macroBufferSize: 0,
  macroCount: 0,
  isFeatureSupported: true,
  status: 'unverified',
};

const macrosSlice = createSlice({
  name: 'macros',
  initialState: macrosInitialState,
  reducers: {
    loadMacrosSuccess: (
      state,
      action: PayloadAction<{
        ast: RawKeycodeSequence[];
        macroBufferSize: number;
        macroCount: number;
      }>,
    ) => {
      state.status = 'supported';
      state.isFeatureSupported = true;
      state.ast = action.payload.ast;
      state.macroBufferSize = action.payload.macroBufferSize;
      state.macroCount = action.payload.macroCount;
    },
    saveMacrosSuccess: (
      state,
      action: PayloadAction<{ast: RawKeycodeSequence[]}>,
    ) => {
      state.ast = action.payload.ast;
    },
    startRead: (state) => {
      state.status = 'loading';
    },
    failedRead: () => ({...macrosInitialState, status: 'failed' as const}),
    setMacrosNotSupported: (state) => {
      state.status = 'unsupported';
      state.isFeatureSupported = false;
      state.ast = [];
      state.macroCount = 0;
      state.macroBufferSize = 0;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(selectDevice, () => macrosInitialState)
      .addCase(clearAllDevices, () => macrosInitialState);
  },
});

export const {loadMacrosSuccess, saveMacrosSuccess, setMacrosNotSupported} =
  macrosSlice.actions;

export default macrosSlice.reducer;

export const loadMacros =
  (connectedDevice: ConnectedDevice): AppThunk<Promise<void>> =>
  async (dispatch, getState) => {
    const {protocol} = connectedDevice;
    const active = currentConnection(connectedDevice, getState);
    if (!active() || getState().macros.status === 'loading') return;
    if (protocol < 8) {
      dispatch(setMacrosNotSupported());
    } else {
      try {
        dispatch(macrosSlice.actions.startRead());
        const state = getState();
        const api = getSelectedKeyboardAPI(state) as KeyboardAPI;
        const keycodesVersion = getSelectedKeycodesVersion(state);
        const macroApi = getMacroAPI(protocol, keycodesVersion, api);
        if (!macroApi) {
          dispatch(setMacrosNotSupported());
          return;
        }
        {
          const {
            bytes,
            size: macroBufferSize,
            count: macroCount,
          } = await macroPort(api, active).read();
          if (!macroCount || macroCount > macroBufferSize)
            throw Error('宏槽位无效');
          const sequences = macroApi.decode(bytes, macroCount);
          if (bytes.at(-1) !== 0 || sequences.length !== macroCount)
            throw Error('宏区读取不完整');
          if (!active()) return;
          dispatch(
            loadMacrosSuccess({ast: sequences, macroBufferSize, macroCount}),
          );
        }
      } catch (err) {
        if (active()) dispatch(macrosSlice.actions.failedRead());
      }
    }
  };

function currentConnection(device: ConnectedDevice, get: () => RootState) {
  const generation = getDeviceGeneration(get());
  return () =>
    getDeviceGeneration(get()) === generation &&
    getSelectedConnectedDevice(get())?.path === device.path;
}
function macroPort(api: KeyboardAPI, active: () => boolean): MacroPort {
  return {
    active,
    async read() {
      if (!active()) throw Error('设备已切换');
      const bytes = await api.getMacroBytes(active);
      if (!active()) throw Error('设备已切换');
      const count = await api.getMacroCount();
      if (!active()) throw Error('设备已切换');
      return {size: bytes.length, count, bytes};
    },
    write: (image) => api.setMacroBytes(image.bytes, active, image.size),
  };
}
export const saveMacros =
  (device: ConnectedDevice, macros: string[]): AppThunk<Promise<void>> =>
  async (dispatch, get) => {
    const state = get();
    const api = getSelectedKeyboardAPI(state);
    const active = currentConnection(device, get);
    if (!active() || !api) throw Error('设备已切换');
    const {macroCount, macroBufferSize, ast} = state.macros;
    if (
      state.macros.status !== 'supported' ||
      !macroCount ||
      ast.length !== macroCount ||
      macros.length !== macroCount
    )
      throw Error('宏数量与设备不符');
    const codec = getMacroAPI(
      device.protocol,
      getSelectedKeycodesVersion(state),
      api,
    );
    const {sequences, bytes: next} = planMacros(
      macros,
      getExpressions(state),
      ast,
      macroBufferSize,
      getBasicKeyDict(device.protocol, getSelectedKeycodesVersion(state)),
      isDelaySupported(device.protocol),
      codec,
    );
    const original = codec.rawKeycodeSequencesToMacroBytes(ast);
    await macroJournal(device).save(
      macroPort(api, active),
      {count: macroCount, size: macroBufferSize, bytes: original},
      next,
    );
    if (!active()) throw Error('设备已切换');
    dispatch(saveMacrosSuccess({ast: sequences}));
  };

export const restoreMacros =
  (device: ConnectedDevice): AppThunk<Promise<void>> =>
  async (dispatch, get) => {
    const state = get();
    const active = currentConnection(device, get);
    const api = getSelectedKeyboardAPI(state);
    if (!active() || !api) throw Error('设备已切换');
    const journal = macroJournal(device);
    const before = journal.get();
    const codec = getMacroAPI(
      device.protocol,
      getSelectedKeycodesVersion(state),
      api,
    );
    const ast = codec.decode(before.bytes, before.count);
    if (
      ast.length !== before.count ||
      codec.rawKeycodeSequencesToMacroBytes(ast).join() !== before.bytes.join()
    )
      throw Error('恢复点无法完整解析');
    await journal.restore(macroPort(api, active), before);
    if (!active()) throw Error('设备已切换');
    dispatch(
      loadMacrosSuccess({
        ast,
        macroCount: before.count,
        macroBufferSize: before.size,
      }),
    );
  };

export const getIsMacroFeatureSupported = (state: RootState) =>
  state.macros.isFeatureSupported;

export const getAST = (state: RootState) => state.macros.ast;
export const getMacroBufferSize = (state: RootState) =>
  state.macros.macroBufferSize;
export const getMacroCount = (state: RootState) => state.macros.macroCount;

export const getExpressions = createSelector(getAST, (sequences) =>
  sequences.map((sequence) => {
    const optimizedSequence = rawSequenceToOptimizedSequence(sequence);
    const expression = sequenceToExpression(optimizedSequence);
    return expression;
  }),
);

export const getIsDelaySupported = createSelector(
  getSelectedConnectedDevice,
  (device) => !!device && isDelaySupported(device.protocol),
);
