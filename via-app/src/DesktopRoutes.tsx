import {
  getSelectedConnectedDevice,
  getIsSelectedDeviceReady,
} from './store/devicesSlice';
import {hasPendingMacro} from './device/macro-journal';
import React from 'react';
import {Home} from './components/Home';
import {StudioHome} from './components/panes/studio-home';
import {getCapabilities} from './store/features';
import {available} from './device/capabilities';
import {useAppSelector} from './store/hooks';
import {getSelectedDefinition} from './store/definitionsSlice';

// Keep detection, reconnect, and UI sync in Home. Only mount the dedicated
// Crush 80 pages, without the upstream canvas, console and firmware routes.
function Workspace() {
  const definition = useAppSelector(getSelectedDefinition);
  const loaded = useAppSelector(getIsSelectedDeviceReady);
  const caps = useAppSelector(getCapabilities);
  const device = useAppSelector(getSelectedConnectedDevice);

  const preview = !definition || !loaded;
  const sections = ['Keymap'];
  // Keep the navigation rail in place while the new interface is loading.
  if (preview || available(caps.macros) || hasPendingMacro(device))
    sections.push('Macros');
  sections.push('Save');
  if (preview || available(caps.lighting)) sections.push('Lighting');
  return (
    <StudioHome sections={sections} openSection={() => {}} preview={preview} />
  );
}

export default class DesktopRoutes extends React.Component {
  state = {failed: false};
  static getDerivedStateFromError() {
    return {failed: true};
  }
  render() {
    if (this.state.failed)
      return (
        <div className="c80 dark desktopError" role="alert">
          <h1>界面加载失败</h1>
          <p>重新加载后，请核对键盘上的配置。未保存的修改可能丢失。</p>
          <button onClick={() => window.location.reload()}>重新加载</button>
        </div>
      );
    return (
      <Home hasHIDSupport={!!window.pulseHid || 'hid' in navigator}>
        <Workspace />
      </Home>
    );
  }
}
