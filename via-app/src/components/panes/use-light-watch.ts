import {useEffect} from 'react';
import {useAppDispatch, useAppSelector} from 'src/store/hooks';
import {
  getSelectedConnectedDevice,
  getSelectedKeyboardAPI,
} from 'src/store/devicesSlice';
import {
  getCustomCommands,
  getSelectedCustomMenuData,
  updateSelectedCustomMenuData,
} from 'src/store/menusSlice';
import {profileFor} from '../../device/profiles';
import {ids, lighting} from '../../device/lighting';
import {watchLights, checkLights} from '../../device/light-watch';
import type {Props} from './studio-context';

export function useLightWatch(p: Props, enabled: boolean, changed: () => void) {
  const dispatch = useAppDispatch();
  const api = useAppSelector(getSelectedKeyboardAPI);
  const dev = useAppSelector(getSelectedConnectedDevice);
  const commands = useAppSelector(getCustomCommands);
  const {session, flushLights} = p;
  useEffect(() => {
    if (!enabled || !dev || !api) return;
    const foreground = () => !document.hidden && document.hasFocus();
    const watcher = watchLights(
      profileFor(dev)?.connection === '2.4G',
      foreground,
      async (field, current) => {
        // A background read must never lock the controls or win over a user edit.
        const idle = () =>
          current() &&
          session.active() &&
          !session.occupied() &&
          !document.querySelector('dialog[open]') &&
          !flushLights.current;
        if (!idle() || !api.isCommandQueueIdle()) return;
        const cached = dispatch((_, get) => getSelectedCustomMenuData(get()));
        const active = () =>
          idle() &&
          dispatch((_, get) => getSelectedCustomMenuData(get())) === cached;
        const values = await checkLights(
          lighting(cached, commands),
          field,
          async (i) =>
            (
              await api.getCustomMenuValue(commands[ids[i]], {
                active,
                background: true,
                reportErrors: false,
              })
            ).slice(1),
          active,
        );
        if (!values || !active()) return;
        changed();
        dispatch(
          updateSelectedCustomMenuData({
            devicePath: dev.path,
            menuData: {...cached, ...values},
          }),
        );
        return true;
      },
    );
    const activity = () => watcher.activity();
    window.addEventListener('pointerdown', activity, true);
    window.addEventListener('keydown', activity, true);
    function visibility() {
      if (foreground()) watcher.resume();
      else watcher.stop();
    }
    window.addEventListener('focus', visibility);
    window.addEventListener('blur', watcher.stop);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      watcher.stop();
      window.removeEventListener('pointerdown', activity, true);
      window.removeEventListener('keydown', activity, true);
      window.removeEventListener('focus', visibility);
      window.removeEventListener('blur', watcher.stop);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [
    enabled,
    dev?.path,
    api,
    session,
    flushLights,
    commands,
    dispatch,
    changed,
  ]);
}
