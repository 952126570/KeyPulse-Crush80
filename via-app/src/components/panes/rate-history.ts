// Device paths are ephemeral. Only the last resolved frequency per connection
// type survives a restart. A historical result is never a spectrum sample.
let serial = 0;
let current: {path: string; pid: number; series: number} | undefined;
const remembered = new Map<number, number | null>();
const key = (pid: number) => 'kp.rate.last.' + pid;
const supported = (pid: number) => pid === 0x5055 || pid === 0x5088;
export function rateSeries(pid?: number, path?: string) {
  if (!pid || !path || !supported(pid)) return 0;
  if (current?.path !== path || current.pid !== pid)
    current = {path, pid, series: ++serial};
  return current.series;
}
export function lastRate(pid?: number) {
  if (!pid || !supported(pid)) return null;
  if (!remembered.has(pid)) {
    let value = 0;
    try {
      value = Number(localStorage.getItem(key(pid)));
    } catch {}
    remembered.set(pid, [125, 250, 500, 1000].includes(value) ? value : null);
  }
  return remembered.get(pid) ?? null;
}
export function rememberRate(pid: number, hz: number) {
  if (
    !supported(pid) ||
    ![125, 250, 500, 1000].includes(hz) ||
    lastRate(pid) === hz
  )
    return;
  remembered.set(pid, hz);
  try {
    localStorage.setItem(key(pid), String(hz));
  } catch {}
}
export function resetRate(pid?: number) {
  if (!pid || !supported(pid)) return;
  current = undefined;
  remembered.set(pid, null);
  try {
    localStorage.removeItem(key(pid));
  } catch {}
}
