import React from 'react';
import {desktop, type BleReading} from '../../platform/desktop';

type State = {
  reading: BleReading | null;
  refreshing: boolean;
  refresh: () => void;
};
export const Bluetooth = React.createContext<State>({
  reading: null,
  refreshing: false,
  refresh: () => {},
});
export function bluetoothLabel(r: BleReading) {
  return `蓝牙 ${r.slot}` + (r.battery === null ? '' : ` · ${r.battery}%`);
}
// Keep Bluetooth telemetry independent of the selected VIA editor and its lifetime.
export function useBluetooth(): State {
  const [reading, setReading] = React.useState<BleReading | null>(null);
  const [refreshing, setRefreshing] = React.useState(false);
  const manual = React.useRef<() => void>(() => {});
  React.useEffect(() => {
    if (!desktop?.bleStatus) return;
    const read = desktop.bleStatus;
    let generation = 0,
      active = false,
      locked = false,
      busy = false,
      queued = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      active = false;
      generation++;
      queued = false;
      clearTimeout(timer);
      setReading(null);
      setRefreshing(false);
    };
    async function check(force = false) {
      if (!active) return;
      clearTimeout(timer);
      if (busy) {
        queued = true;
        return;
      }
      const ticket = generation;
      busy = true;
      if (force) setRefreshing(true);
      const data = await read(force).catch(() => null);
      busy = false;
      if (!active) return;
      if (queued || ticket !== generation) {
        queued = false;
        void check(true);
        return;
      }
      setRefreshing(false);
      setReading((old) =>
        old?.slot === data?.slot &&
        old?.battery === data?.battery &&
        old?.crc === data?.crc
          ? old
          : data,
      );
      // Check link state locally. The host limits uncached reads to once per minute.
      timer = setTimeout(() => void check(), data ? 5000 : 15000);
    }
    const start = () => {
      if (locked || document.hidden || !document.hasFocus()) return;
      if (!active) {
        active = true;
        void check(true);
      }
    };
    const visibility = () => (document.hidden ? stop() : start());
    const offPause = desktop?.onPause?.(() => {
      locked = true;
      stop();
    });
    const offResume = desktop?.onResume(() => {
      locked = false;
      start();
    });
    const refresh = () => void check(true);
    manual.current = refresh;
    window.addEventListener('focus', start);
    window.addEventListener('blur', stop);
    window.addEventListener('kp-retry', refresh);
    document.addEventListener('visibilitychange', visibility);
    start();
    return () => {
      stop();
      offPause?.();
      offResume?.();
      window.removeEventListener('focus', start);
      window.removeEventListener('blur', stop);
      window.removeEventListener('kp-retry', refresh);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);
  return {reading, refreshing, refresh: () => manual.current()};
}
