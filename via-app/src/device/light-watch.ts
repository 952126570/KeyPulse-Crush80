import {ids, valid} from './lighting';

// Fn shortcuts can be consumed entirely by the keyboard. Check one field per
// tick, giving mode every other turn. Never publish a partially read scene.
const fields = [1, 0, 1, 2, 1, 3];
export async function checkLights(
  previous: number[],
  field: number | undefined,
  read: (field: number) => Promise<number[]>,
  active: () => boolean,
) {
  if (!valid(previous) || !active()) return;
  const result: Record<string, number[]> = {};
  async function sample(i: number) {
    const length = i === 3 ? 2 : 1;
    const value = (await read(i)).slice(0, length);
    if (!active()) return;
    if (value.length !== length) throw Error('灯光回复不完整');
    const candidate = previous.slice();
    candidate.splice(i, length, ...value);
    if (!valid(candidate)) throw Error('灯光参数无效');
    result[ids[i]] = value;
    return value;
  }
  let firstMode: number | undefined;
  if (field !== undefined) {
    const first = await sample(field);
    if (!first || first.every((x, j) => x === previous[field + j])) return;
    if (field === 1) firstMode = first[0];
  }
  // If Fn cycles the mode again during a changed-mode read, retry the
  // dependent fields once. A held key must not start an unbounded loop.
  for (let attempt = 0; attempt < 2; attempt++) {
    for (const i of [0, 2, 3, 1]) {
      if (i !== 1 && i === field) continue;
      if (!active() || !(await sample(i))) return;
    }
    const lastMode = result[ids[1]][0];
    if (firstMode === undefined || firstMode === lastMode) {
      const next = ids.flatMap((id) => result[id]);
      if (valid(next) && next.some((x, i) => x !== previous[i])) return result;
      return;
    }
    firstMode = lastMode;
  }
}

export function watchLights(
  wireless: boolean,
  foreground: () => boolean,
  check: (
    field: number | undefined,
    current: () => boolean,
  ) => Promise<void | boolean>,
) {
  const period = wireless ? 1000 : 600;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cursor = 0,
    epoch = 0,
    running = false,
    refresh = false,
    failures = 0,
    quiet = 0,
    paused = false;
  function schedule() {
    clearTimeout(timer);
    if (!paused && !running && foreground())
      timer = setTimeout(
        tick,
        refresh
          ? 150
          : period *
              (failures
                ? 2 ** failures
                : wireless
                  ? 1 + Math.min(2, Math.floor(quiet / 12))
                  : 1),
      );
  }
  async function tick() {
    const token = epoch;
    const current = () => token === epoch && foreground();
    if (!current()) return;
    running = true;
    const field = refresh ? undefined : fields[cursor];
    refresh = false;
    try {
      const changed = await check(field, current);
      if (current()) {
        cursor = field === undefined ? 0 : (cursor + 1) % fields.length;
        failures = 0;
        quiet = changed || field === undefined ? 0 : Math.min(24, quiet + 1);
      }
    } catch {
      if (current()) failures = Math.min(4, failures + 1);
    } finally {
      running = false;
      schedule();
    }
  }
  schedule();
  return {
    activity() {
      if (paused || !foreground()) return;
      const slow = quiet >= 12 || failures > 0;
      quiet = 0;
      if (!slow || running) return;
      failures = 0;
      cursor = 0;
      clearTimeout(timer);
      timer = setTimeout(tick, 150);
    },
    resume() {
      quiet = 0;
      failures = 0;
      epoch++;
      paused = false;
      refresh = true;
      schedule();
    },
    stop() {
      epoch++;
      paused = true;
      clearTimeout(timer);
    },
  };
}
