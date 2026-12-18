import {useLayoutEffect, useMemo, useState} from 'react';
import {createRecording} from '../device/recording';
import {getKeycodes} from './key';
import {mapEvtToKeycode} from './key-event';
import type {RawKeycodeSequence} from './macro-api/types';

export const useKeycodeRecorder = (
  enableRecording: boolean,
  recordDelays: boolean,
) => {
  const state = useState<RawKeycodeSequence>([]);
  const [, setSequence] = state;
  const keycodes = useMemo(
    () =>
      new Set(
        getKeycodes().flatMap((menu) => menu.keycodes.map((k) => k.code)),
      ),
    [],
  );
  useLayoutEffect(() => {
    if (!enableRecording) return;
    const capture = createRecording(recordDelays);
    const handle = (evt: KeyboardEvent) => {
      evt.preventDefault();
      if (evt.repeat) return;
      const key = mapEvtToKeycode(evt);
      if (!key || !keycodes.has(key)) return;
      const events = capture(key, evt.type === 'keydown', evt.timeStamp);
      if (events.length) setSequence((previous) => previous.concat(events));
    };
    window.addEventListener('keydown', handle);
    window.addEventListener('keyup', handle);
    return () => {
      window.removeEventListener('keydown', handle);
      window.removeEventListener('keyup', handle);
    };
  }, [enableRecording, recordDelays, keycodes]);
  return state;
};
