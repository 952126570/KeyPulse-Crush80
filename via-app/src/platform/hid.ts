// One transport boundary. The legacy Electron host provides WebHID.
export function hidPort(): HID {
  return (typeof window !== 'undefined' && window.pulseHid) || navigator.hid;
}
