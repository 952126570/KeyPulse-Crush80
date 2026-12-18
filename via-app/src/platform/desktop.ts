// One host contract for the renderer. No Electron imports in device services.
export type CloseAction = 'ask' | 'tray' | 'exit';
export type Startup = 'off' | 'window' | 'tray' | 'other';
export type Toggle = 'tray' | 'closeToTray' | 'login';
export type Notice = 'project' | 'credits' | 'renderer' | 'native' | 'fonts';
export type Prefs = {
  tray: boolean;
  closeToTray?: boolean;
  closeAction?: CloseAction;
  login: boolean;
  startup?: Startup;
};
export type RateSample = {
  samples: number;
  hz: number | null;
  deviation: number | null;
  peak: number | null;
  power: number | null;
  secondary: number | null;
  secondary_power: number | null;
};
export type BleReading = {
  slot: 1 | 2 | 3;
  battery: number | null;
  crc: string | null;
};
export interface DesktopHost {
  bleStatus?(force: boolean): Promise<BleReading | null>;
  rawTiming?: boolean;
  receiverActivity?(): Promise<boolean>;
  watchRate?(
    pid: number,
    fn: (value: RateSample | null) => void,
    timing?: (
      channel: import('../components/panes/input-timing').TimingChannel,
    ) => void,
    series?: number,
  ): () => void;
  usbPeriod?(pid: number): Promise<number | null>;
  hideToTray(): Promise<boolean>;
  quit(): void;
  draft(key: 'keys' | 'macro', changed: boolean): void;
  activity(playing: boolean, busy: boolean): void;
  onProfiles?(fn: () => void): () => void;
  onStop(fn: () => void): () => void;
  prefs(): Promise<Prefs>;
  readNotice?(notice: Notice): Promise<string>;
  saveExport?(kind: 'library' | 'layout', data: string): Promise<boolean>;
  onClose?(fn: (action: 'ask' | 'exit') => void): () => void;
  setStartup?(mode: Startup, expected: Startup): Promise<Prefs>;
  setCloseAction?(action: CloseAction): Promise<Prefs>;
  resolveClose?(action: 'tray' | 'exit', remember: boolean): Promise<boolean>;
  set(key: Toggle, value: boolean): Promise<Prefs>;
  set(key: 'dark', value: boolean): Promise<void>;
  foreground(fn: (name: string) => void): () => void;
  onPause?(fn: () => void): () => void;
  onResume(fn: () => void): () => void;
}
declare global {
  interface Window {
    pulseDesktop?: DesktopHost;
    pulseHid?: HID & {inventory?(): readonly HIDDevice[]};
  }
}
export const desktop = window.pulseDesktop;
