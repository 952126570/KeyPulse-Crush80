function readOverride() {
  // Native HID is provided by the desktop bridge. This legacy browser
  // preference must not be required to initialize the desktop bundle.
  if (window.pulseHid) return false;
  try {
    const key = 'override_hid_check';
    const param = new URL(window.location.href).searchParams.get(key);
    if (param !== null) localStorage.setItem(key, param);
    return localStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
}
export const OVERRIDE_HID_CHECK = readOverride();
