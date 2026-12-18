import {desktop} from 'src/platform/desktop';
import {discover} from '../device/discovery';
import {profileFor} from '../device/profiles';
import {isStudio} from 'src/utils/running-context';
import React, {createRef, useEffect} from 'react';
import styled from 'styled-components';
import {getByteForCode} from '../utils/key';
import {startMonitoring, usbDetect} from '../utils/usb-hid';
import {
  getLightingDefinition,
  isVIADefinitionV2,
  isVIADefinitionV3,
  LightingValue,
} from '@the-via/reader';
import {
  dismissInvalidProtocolDevice,
  dismissUnresolvedDefinitionDevice,
  getConnectedDevices,
  getIsSelectedDeviceReady,
  setScanFailed,
  getInvalidProtocolDeviceWarning,
  getSelectedKeyboardAPI,
  getUnresolvedDefinitionDeviceWarning,
} from 'src/store/devicesSlice';
import {
  loadSupportedIds,
  reloadConnectedDevices,
} from 'src/store/devicesThunks';
import {getDisableFastRemap} from '../store/settingsSlice';
import {useAppDispatch, useAppSelector} from 'src/store/hooks';
import {
  getSelectedKey,
  getSelectedLayerIndex,
  updateSelectedKey as updateSelectedKeyAction,
} from 'src/store/keymapSlice';
import {
  getBasicKeyToByte,
  getSelectedDefinition,
  getSelectedKeyDefinitions,
} from 'src/store/definitionsSlice';
import {syncCustomMenuValuesFromRequest} from 'src/store/menusSlice';
import {OVERRIDE_HID_CHECK} from 'src/utils/override';
import {
  KeyboardValue,
  onConnectionFailure,
  pauseVIA,
} from 'src/utils/keyboard-api';
import {Trans, useTranslation} from 'react-i18next';
import {MessageDialog} from './inputs/message-dialog';
import {formatNumberAsHex} from 'src/utils/format';

const ErrorHome = styled.div`
  background: var(--bg_gradient);
  display: flex;
  flex-direction: column;
  flex-grow: 1;
  height: 100%;
  overflow: hidden;
  height: auto;
  left: 0;
  right: 0;
  bottom: 0;
  padding-top: 24px;
  position: absolute;
  border-top: 1px solid var(--border_color_cell);
`;

const UsbError = styled.div`
  align-items: center;
  display: flex;
  color: var(--color_label);
  flex-direction: column;
  height: 100%;
  justify-content: center;
  margin: 0 auto;
  max-width: 650px;
  text-align: center;
`;

const UsbErrorIcon = styled.div`
  font-size: 2rem;
`;

const UsbErrorHeading = styled.h1`
  margin: 1rem 0 0;
`;

const UsbErrorWebHIDLink = styled.a`
  text-decoration: underline;
  color: var(--color_label-highlighted);
`;

const timeoutRepeater =
  (fn: () => void, timeout: number, numToRepeat = 0) =>
  () =>
    setTimeout(() => {
      fn();
      if (numToRepeat > 0) {
        timeoutRepeater(fn, timeout, numToRepeat - 1)();
      }
    }, timeout);

interface HomeProps {
  children?: React.ReactNode;
  hasHIDSupport: boolean;
  allowWithoutHID?: boolean;
}

export const Home: React.FC<HomeProps> = (props) => {
  const {t} = useTranslation();
  const {hasHIDSupport} = props;

  const dispatch = useAppDispatch();
  const selectedKey = useAppSelector(getSelectedKey);
  const selectedDefinition = useAppSelector(getSelectedDefinition);
  const connectedDevices = useAppSelector(getConnectedDevices);
  const invalidProtocolDevice = useAppSelector(getInvalidProtocolDeviceWarning);
  const unresolvedDefinitionDevice = useAppSelector(
    getUnresolvedDefinitionDeviceWarning,
  );
  const selectedLayerIndex = useAppSelector(getSelectedLayerIndex);
  const selectedKeyDefinitions = useAppSelector(getSelectedKeyDefinitions);
  const disableFastRemap = useAppSelector(getDisableFastRemap);
  const {basicKeyToByte} = useAppSelector(getBasicKeyToByte);
  const api = useAppSelector(getSelectedKeyboardAPI);

  const updateDevicesRepeat: () => void = timeoutRepeater(
    () => {
      dispatch(reloadConnectedDevices());
    },
    500,
    1,
  );

  const toggleLights = async () => {
    if (!api || !selectedDefinition) {
      return;
    }

    const delay = 200;

    if (
      isVIADefinitionV2(selectedDefinition) &&
      getLightingDefinition(
        selectedDefinition.lighting,
      ).supportedLightingValues.includes(LightingValue.BACKLIGHT_EFFECT)
    ) {
      const val = await api.getRGBMode();
      const newVal = val !== 0 ? 0 : 1;
      for (let i = 0; i < 3; i++) {
        api.timeout(i === 0 ? 0 : delay);
        api.setRGBMode(newVal);
        api.timeout(delay);
        await api.setRGBMode(val);
      }
    }

    if (isVIADefinitionV3(selectedDefinition)) {
      for (let i = 0; i < 6; i++) {
        api.timeout(i === 0 ? 0 : delay);
        await api.setKeyboardValue(KeyboardValue.DEVICE_INDICATION, i);
      }
    }
  };

  const homeElem = createRef<HTMLDivElement>();

  useEffect(() => {
    if (!hasHIDSupport) {
      return;
    }

    if (homeElem.current) {
      homeElem.current.focus();
    }

    startMonitoring();
    if (isStudio) {
      const activity = (event: KeyboardEvent) => {
        // The test page consumes ordinary keys in capture phase. They can
        // still wake an idle receiver, but never use input from a dialog.
        if (
          event.repeat ||
          event.isComposing ||
          (event.defaultPrevented && !document.querySelector('.testPage')) ||
          document.querySelector('dialog[open]')
        ) return;
        if (
          event.target instanceof HTMLElement &&
          event.target.closest(
            'input, textarea, select, [contenteditable], dialog',
          )
        )
          return;
        loop.hint();
      };
      function watchReceiver(waiting: boolean) {
        if (waiting) {
          window.addEventListener('keydown', activity);
          window.addEventListener('focus', loop.hint);
        } else {
          window.removeEventListener('keydown', activity);
          window.removeEventListener('focus', loop.hint);
        }
      }
      let mounted = true;
      const loop = discover(
        async (initial) => {
          if (initial) await dispatch(loadSupportedIds());
          else await dispatch(reloadConnectedDevices());
          dispatch(setScanFailed(false));
          const status = dispatch((_, get) => {
            const state = get();
            if (getIsSelectedDeviceReady(state)) return 'connected' as const;
            return Object.values(state.devices.invalidProtocolDevicePaths).some(
              (device) => profileFor(device)?.connection === '2.4G',
            )
              ? ('receiver' as const)
              : ('absent' as const);
          });
          if (mounted) watchReceiver(status === 'receiver');
          return status;
        },
        () => {
          watchReceiver(false);
          dispatch(setScanFailed(true));
        },
      );
      const onChange = loop.refresh;
      usbDetect.on('change', onChange);
      const offFailure = onConnectionFailure((path) => {
        if (
          dispatch(
            (_, get) =>
              getIsSelectedDeviceReady(get()) &&
              get().devices.selectedDevicePath === path,
          )
        )
          loop.refresh();
      });
      const scanFailed = () => {
        dispatch(setScanFailed(true));
        loop.refresh();
      };
      window.addEventListener('kp-scan-failed', scanFailed);
      const offPause = desktop?.onPause?.(() => {
        pauseVIA(true);
        loop.pause();
      });
      const offResume = desktop?.onResume(() => {
        pauseVIA(false);
        loop.resume();
        window.dispatchEvent(new Event('kp-wake'));
      });
      window.addEventListener('kp-retry', onChange);
      return () => {
        mounted = false;
        loop.dispose();
        offFailure();
        window.removeEventListener('kp-scan-failed', scanFailed);
        watchReceiver(false);
        offPause?.();
        offResume?.();
        window.removeEventListener('kp-retry', onChange);
        usbDetect.off('change', onChange);
      };
    }
    usbDetect.on('change', updateDevicesRepeat);
    dispatch(loadSupportedIds());

    return () => {
      // Cleanup function equiv to componentWillUnmount
      usbDetect.off('change', updateDevicesRepeat);
    };
  }, []); // Passing an empty array as the second arg makes the body of the function equiv to componentDidMount (not including the cleanup func)

  useEffect(() => {
    dispatch(updateSelectedKeyAction(null));

    // Only trigger flashing lights when multiple devices are connected
    // if (Object.values(connectedDevices).length > 1) {
    //   toggleLights();
    // }
  }, [api]);

  useEffect(() => {
    if (!api) {
      return;
    }

    return api.addUISyncRequestHandler((request) => {
      void Promise.resolve(
        dispatch(syncCustomMenuValuesFromRequest(request)),
      ).catch(() => {});
    });
  }, [api]);

  return !hasHIDSupport && !props.allowWithoutHID && !OVERRIDE_HID_CHECK ? (
    <ErrorHome ref={homeElem} tabIndex={0}>
      <UsbError>
        <UsbErrorIcon>❌</UsbErrorIcon>
        <UsbErrorHeading>{t('USB Detection Error')}</UsbErrorHeading>
        <p>
          <Trans
            i18nKey="USB detection failed. Check that your browser <docs>supports WebHID</docs> and try again."
            components={{
              docs: (
                <UsbErrorWebHIDLink
                  href="https://caniuse.com/?search=webhid"
                  target="_blank"
                />
              ),
            }}
          />
        </p>
      </UsbError>
    </ErrorHome>
  ) : (
    <>
      {!isStudio && invalidProtocolDevice && (
        <MessageDialog
          isOpen={true}
          confirmLabel="OK"
          onConfirm={() => {
            dispatch(dismissInvalidProtocolDevice(invalidProtocolDevice));
          }}
        >
          {t(
            "VIA can see {{deviceName}} through WebHID.\nVID: {{vid}} | PID: {{pid}}\n\n{{deviceName}} does not seem to respond like a VIA-enabled keyboard.\n\nIf {{deviceName}} should support VIA, make sure it is running VIA-compatible firmware.\nIf it is, authorization and/or initialization procedures may have failed—unplug the keyboard, reconnect it, and try again.\nIf the problem persists, please contact your keyboard's manufacturer or vendor for assistance.",
            {
              deviceName: invalidProtocolDevice.productName || t('this device'),
              vid: formatNumberAsHex(invalidProtocolDevice.vendorId, 4),
              pid: formatNumberAsHex(invalidProtocolDevice.productId, 4),
            },
          )}
        </MessageDialog>
      )}
      {!isStudio && !invalidProtocolDevice && unresolvedDefinitionDevice && (
        <MessageDialog
          isOpen={true}
          confirmLabel="OK"
          onConfirm={() => {
            dispatch(
              dismissUnresolvedDefinitionDevice(unresolvedDefinitionDevice),
            );
          }}
        >
          {t(
            "VIA could not find a {{definitionVersion}} definition for {{deviceName}}.\nVID: {{vid}} | PID: {{pid}}\n\nThis means that:\n- this keyboard is not officially supported through the remote definition database\n- the definition file of the keyboard has not been sideloaded through the Design tab\n\nPlease contact your keyboard's manufacturer or vendor to add it to the database, or upload the JSON definition provided by your keyboard's manufacturer or vendor in the Design tab.",
            {
              definitionVersion:
                unresolvedDefinitionDevice.requiredDefinitionVersion.toUpperCase(),
              deviceName:
                unresolvedDefinitionDevice.productName || t('this keyboard'),
              vid: formatNumberAsHex(unresolvedDefinitionDevice.vendorId, 4),
              pid: formatNumberAsHex(unresolvedDefinitionDevice.productId, 4),
            },
          )}
        </MessageDialog>
      )}
      {props.children}
    </>
  );
};
