import type {DeviceSession, Operation} from '../../device/session';
import React, {useState} from 'react';
import {useAppDispatch, useAppSelector} from 'src/store/hooks';
import {getSelectedConnectedDevice} from 'src/store/devicesSlice';
export type Props = {
  page: string;
  settingsCategory: [number, (category: number) => void];
  testPaused: [boolean, (paused: boolean) => void];
  hubOpen: boolean;
  quick?: import('../../library/profile-hub').RequestProfile;
  consumed: () => void;
  showProfiles: () => void;
  openMapping: (slot: number, index?: number, layer?: number) => void;
  startTransfer?: boolean;
  setPlaying: (name: string) => void;
  geometry: ReturnType<typeof import('./split-layout').boardLayout>['geometry'];
  printed: string[];
  busy: boolean;
  session: DeviceSession;
  dirty: React.MutableRefObject<boolean>;
  staged: number;
  flushLights: React.MutableRefObject<
    null | ((next: () => void, failed?: () => void) => void)
  >;
};
export {effects} from '../../device/light-actions';
export function useAction(p: Props, kind: Operation) {
  const [message, say] = useState('');
  const dispatch = useAppDispatch();
  const dev = useAppSelector(getSelectedConnectedDevice);
  const active = p.session.active;
  async function run(fn: () => Promise<string>) {
    const release = p.session.begin(kind);
    if (!release) return;
    say('正在处理…');
    try {
      const text = await fn();
      if (active()) say(text);
    } catch (e) {
      say(e instanceof Error ? e.message : '操作未完成，请检查连接');
    } finally {
      release();
    }
  }
  return {message, say, run, active, dispatch, dev};
}
