// This is conceptually an extension of devicesSlice, but has been separated to remove circular module dependencies between deviceSlice and other slices that import from it

import {
  getDefinitionsFromStore,
  getSupportedIdsFromStore,
  syncStore,
} from '../utils/device-store';
import {getRecognisedDevices, getVendorProductId} from '../utils/hid-keyboards';
import {probeProtocols} from '../device/probe-protocols';
import {KeyboardAPI} from '../utils/keyboard-api';
import type {AppThunk} from './index';
import {
  reloadDefinitions,
  loadLayoutOptions,
  updateDefinitions,
  getDefinitions,
  loadStoredCustomDefinitions,
} from './definitionsSlice';
import {loadKeymapFromDevice} from './keymapSlice';
import {updateLightingData} from './lightingSlice';
import {loadMacros} from './macrosSlice';
import {updateV3MenuData} from './menusSlice';
import {
  clearAllDevices,
  getDeviceGeneration,
  getConnectedDevices,
  getForceAuthorize,
  getSelectedDevicePath,
  getSupportedIds,
  selectDevice,
  markDeviceReady,
  setForceAuthorize,
  updateConnectedDevices,
  updateInvalidProtocolDevices,
  updateUnresolvedDefinitionDevices,
  updateSupportedIds,
} from './devicesSlice';
import type {
  AuthorizedDevice,
  AuthorizedDevices,
  ConnectedDevice,
  ConnectedDevices,
  Device,
  WebVIADevice,
} from 'src/types/types';
import {isStudio} from 'src/utils/running-context';
import {createRetry} from 'src/utils/retry';
import {extractDeviceInfo, logAppError} from './errorsSlice';
import {tryForgetDevice, isPresent} from 'src/shims/node-hid';
import {isAuthorizedDeviceConnected} from 'src/utils/type-predicates';
import {loadFirmwareVersion, loadKeycodesVersion} from './firmwareSlice';
import {loadDefinitionName} from './definitionNameSlice';
import {KeycodesVersionProtocolError} from 'src/utils/keycodes-version';

const selectConnectedDeviceRetry = createRetry(8, 100);

export const selectConnectedDeviceByPath =
  (path: string): AppThunk<Promise<void>> =>
  async (dispatch, getState) => {
    // John you drongo, don't trust the compiler, dispatches are totes awaitable for async thunks
    await dispatch(reloadConnectedDevices());
    const connectedDevice = getConnectedDevices(getState())[path];
    if (connectedDevice) {
      await dispatch(selectConnectedDevice(connectedDevice));
    }
  };

// TODO: should we change these other thunks to use the selected device state instead of params?
// Maybe not? the nice this about this is we don't have to null check the device
const selectConnectedDevice =
  (connectedDevice: ConnectedDevice): AppThunk =>
  async (dispatch, getState) => {
    const deviceInfo = extractDeviceInfo(connectedDevice);
    let generation = getDeviceGeneration(getState());
    const current = () => generation === getDeviceGeneration(getState());
    try {
      await dispatch(loadKeycodesVersion(connectedDevice));
      if (!current()) return;
      dispatch(selectDevice(connectedDevice));
      generation = getDeviceGeneration(getState());
      // John you drongo, don't trust the compiler, dispatches are totes awaitable for async thunks
      if (!isStudio) await dispatch(loadMacros(connectedDevice));
      await dispatch(loadLayoutOptions());

      const {protocol} = connectedDevice;
      try {
        if (!isStudio && protocol < 11) {
          // John you drongo, don't trust the compiler, dispatches are totes awaitable for async thunks
          await dispatch(updateLightingData(connectedDevice));
        } else if (!isStudio && protocol >= 11) {
          await dispatch(loadDefinitionName(connectedDevice));
          await dispatch(loadFirmwareVersion(connectedDevice));
          // John you drongo, don't trust the compiler, dispatches are totes awaitable for async thunks
          await dispatch(updateV3MenuData(connectedDevice));
        }
      } catch (e) {
        dispatch(
          logAppError({
            message: 'Loading lighting/menu data failed',
            deviceInfo,
          }),
        );
      }

      // John you drongo, don't trust the compiler, dispatches are totes awaitable for async thunks
      if (!current()) return;
      await dispatch(loadKeymapFromDevice(connectedDevice));
      if (!current()) return;
      dispatch(markDeviceReady(connectedDevice.path));
      selectConnectedDeviceRetry.clear();
    } catch (e) {
      if (!current()) return;
      if (e instanceof KeycodesVersionProtocolError) {
        selectConnectedDeviceRetry.clear();
        return;
      }
      if (isStudio) {
        if (
          getSelectedDevicePath(getState()) === connectedDevice.path ||
          !getSelectedDevicePath(getState())
        ) {
          dispatch(clearAllDevices());
        }
        return;
      }
      if (selectConnectedDeviceRetry.retriesLeft()) {
        dispatch(
          logAppError({
            message: 'Loading device failed - retrying',
            deviceInfo,
          }),
        );
        selectConnectedDeviceRetry.retry(() => {
          dispatch(selectConnectedDevice(connectedDevice));
        });
      } else {
        dispatch(
          logAppError({
            message: 'All retries failed for attempting connection with device',
            deviceInfo,
          }),
        );
        console.log('Hard resetting device store:', e);
        dispatch(clearAllDevices());
      }
    }
  };

let scanId = 0;
function authorized(device: WebVIADevice, protocol: number): AuthorizedDevice {
  const {path, productId, vendorId, productName} = device;

  return {
    path,
    productId,
    vendorId,
    protocol,
    productName,
    usbRevision: (device._device as HIDDevice & {usbRevision?: number})
      ?.usbRevision,
    hasResolvedDefinition: false,
    requiredDefinitionVersion: protocol >= 11 ? 'v3' : 'v2',
    vendorProductId: getVendorProductId(device.vendorId, device.productId),
  };
}
// This scans for potentially compatible devices, filter out the ones that have the correct protocol
// and then optionally will select the first one if the current selection is non-existent
export const reloadConnectedDevices =
  ({requestAuthorization = false} = {}): AppThunk =>
  async (dispatch, getState) => {
    const state = getState();
    const scan = ++scanId;
    const initialPath = getSelectedDevicePath(state);
    const includeUnlisted = getForceAuthorize(state) || requestAuthorization;

    // TODO: should we store in local storage for when offline?
    // Might be worth looking at whole store to work out which bits to store locally
    const supportedIds = getSupportedIds(state);

    const recognisedDevices = await getRecognisedDevices(
      supportedIds,
      includeUnlisted,
      requestAuthorization,
    );

    if (scan !== scanId) return;
    const early = isStudio && recognisedDevices.length > 1 && !initialPath;
    let provisional: string | undefined;
    const protocolVersions = await probeProtocols(
      recognisedDevices,
      (device) => new KeyboardAPI(device.path).getProtocolVersion(!isStudio),
      early
        ? async (device, version) => {
            if (scan !== scanId || getSelectedDevicePath(getState())) return;
            const info = authorized(device, version);
            await dispatch(reloadDefinitions([info]));
            if (
              scan !== scanId ||
              !isPresent(device) ||
              getSelectedDevicePath(getState()) ||
              !isAuthorizedDeviceConnected(info, getDefinitions(getState()))
            )
              return;
            const ready: ConnectedDevice = {
              ...info,
              hasResolvedDefinition: true,
            };
            provisional = ready.path;
            dispatch(updateConnectedDevices({[ready.path]: ready}));
            await dispatch(selectConnectedDevice(ready));
          }
        : undefined,
    );
    if (scan !== scanId) return;
    const recognisedDevicesWithBadProtocol = recognisedDevices.filter(
      (_, i) => protocolVersions[i] === -1,
    );

    if (!isStudio && recognisedDevicesWithBadProtocol.length) {
      // Should we exit early??
      recognisedDevicesWithBadProtocol.forEach((device: WebVIADevice) => {
        const deviceInfo = extractDeviceInfo(device);
        dispatch(
          logAppError({
            message: 'Received invalid protocol version from device',
            deviceInfo,
          }),
        );
      });
    }
    dispatch(
      updateInvalidProtocolDevices(
        recognisedDevicesWithBadProtocol.reduce<Record<string, Device>>(
          (devices, device) => {
            const {
              path,
              productId,
              vendorId,
              productName,
              interface: intf,
            } = device;
            devices[path] = {
              path,
              productId,
              vendorId,
              productName,
              interface: intf,
            };
            return devices;
          },
          {},
        ),
      ),
    );

    const authorizedDevices: AuthorizedDevice[] = recognisedDevices
      .map((device, idx) => authorized(device, protocolVersions[idx]))
      .filter(
        (device, i) =>
          device.protocol !== -1 &&
          (!isStudio || isPresent(recognisedDevices[i])),
      );

    await dispatch(reloadDefinitions(authorizedDevices));

    if (scan !== scanId) return;
    const newDefinitions = getDefinitions(getState());
    const connectedDevices = authorizedDevices
      .filter((device) => isAuthorizedDeviceConnected(device, newDefinitions))
      .reduce<ConnectedDevices>((devices, device) => {
        devices[device.path] = {
          ...device,
          hasResolvedDefinition: true,
        };
        return devices;
      }, {});

    const unresolvedDefinitionDevices = authorizedDevices
      .filter((device) => !isAuthorizedDeviceConnected(device, newDefinitions))
      .reduce<AuthorizedDevices>((devices, device) => {
        devices[device.path] = device;
        return devices;
      }, {});

    dispatch(updateUnresolvedDefinitionDevices(unresolvedDefinitionDevices));

    // Remove authorized devices that we could not find definitions for
    authorizedDevices
      .filter((device) => !isAuthorizedDeviceConnected(device, newDefinitions))
      .forEach(tryForgetDevice);

    const selectedDevicePath = getSelectedDevicePath(getState());
    // A failed provisional load must not be replayed by the late probe.
    if (provisional && !selectedDevicePath)
      delete connectedDevices[provisional];
    const validDevicesArr = Object.entries(connectedDevices);
    dispatch(updateConnectedDevices(connectedDevices));

    // John you drongo, don't trust the compiler, dispatches are totes awaitable for async thunks
    // If we haven't chosen a selected device yet and there is a valid device, try that
    if (
      (!selectedDevicePath || !connectedDevices[selectedDevicePath]) &&
      validDevicesArr.length > 0
    ) {
      const firstConnectedDevice = validDevicesArr[0][1];

      await dispatch(selectConnectedDevice(firstConnectedDevice));
    } else if (validDevicesArr.length === 0) {
      // An empty re-scan must not remount settings, close dialogs or clear forms.
      if (selectedDevicePath !== null) dispatch(selectDevice(null));
      dispatch(setForceAuthorize(false));
    }
  };

export const loadSupportedIds = (): AppThunk => async (dispatch) => {
  await syncStore();
  dispatch(updateSupportedIds(getSupportedIdsFromStore()));
  // John you drongo, don't trust the compiler, dispatches are totes awaitable for async thunks
  await dispatch(updateDefinitions(getDefinitionsFromStore()));
  await dispatch(loadStoredCustomDefinitions());
  await dispatch(reloadConnectedDevices());
};
