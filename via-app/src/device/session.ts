// The HID queue serializes reports. This gate protects an entire read / modify /
// verify operation. Never queue user intent across connection boundaries.
export type Operation =
  | 'read'
  | 'keymap'
  | 'macros'
  | 'restore'
  | 'firmware'
  | 'rule'
  | 'lighting'
  | 'light-edit';
export function createSession(active: () => boolean) {
  let owner: {kind: Operation} | undefined;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  return {
    active,
    busy: () => !!owner && owner.kind !== 'light-edit',
    occupied: () => !!owner,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    begin(kind: Operation) {
      if (!active() || owner) return;
      const token = {kind};
      owner = token;
      notify();
      return () => {
        if (owner !== token) return;
        owner = undefined;
        notify();
      };
    },
  };
}
export type DeviceSession = ReturnType<typeof createSession>;
