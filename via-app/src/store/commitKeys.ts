import {type Change, bufferedKeyIO, writeChanges} from '../device/keymap';
import {assertSwitches} from '../device/board';
import type {DeviceSession} from '../device/session';
import {
  getSelectedConnectedDevice,
  getSelectedKeyboardAPI,
} from './devicesSlice';
import {getSelectedDefinition} from './definitionsSlice';
import {getSelectedRawLayers, loadLayerSuccess} from './keymapSlice';
import type {AppThunk} from './index';

// Both remapping and backup restore must publish only confirmed device values.
export const commitKeys =
  (
    session: DeviceSession,
    changes: Change[],
    confirmed: (item: Change) => void,
  ): AppThunk<Promise<void>> =>
  async (dispatch, get) => {
    const state = get();
    const device = getSelectedConnectedDevice(state);
    const api = getSelectedKeyboardAPI(state);
    const def = getSelectedDefinition(state);
    if (!session.active() || !device || !api || !def) throw Error('设备已切换');
    assertSwitches(
      changes,
      getSelectedRawLayers(state).length,
      def.matrix.rows,
      def.matrix.cols,
    );
    const io = bufferedKeyIO(
      api,
      def.matrix,
      getSelectedRawLayers(state).length,
    );
    await writeChanges(io, changes, session.active, (item) => {
      const keymap = [...getSelectedRawLayers(get())[item.layer].keymap];
      keymap[item.row * def.matrix.cols + item.col] = item.to;
      dispatch(
        loadLayerSuccess({
          devicePath: device.path,
          layerIndex: item.layer,
          keymap,
        }),
      );
      confirmed(item);
    });
  };
