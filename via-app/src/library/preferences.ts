import {recoverImport} from './archive';
import {assertImportIdle, local} from './local';

const keys = {
  theme: 'studio.theme',
  language: 'studio.keyLang',
  delays: 'studio.recordDelays',
  splits: 'studio.splits',
};
export const themes = ['light', 'miku', 'dark'] as const;
export type Theme = (typeof themes)[number];
export const themeNames: Record<Theme, string> = {
  light: '浅色',
  dark: '深色',
  miku: '初音青',
};
export function nextTheme(current: Theme): Theme {
  return themes[(themes.indexOf(current) + 1) % themes.length];
}
type Preferences = {
  theme: Theme;
  language: 'zh' | 'en';
  delays: boolean;
  splits: number;
};
type State = Preferences & {
  unavailable: boolean;
  unsaved: boolean;
  recovery: 'restored' | 'failed' | null;
};
type Key = keyof Preferences;
function read(db: Pick<Storage, 'getItem'>): Preferences {
  const splits = db.getItem(keys.splits) ?? '';
  const recorded = db.getItem(keys.delays);
  let delays = recorded === 'true';
  if (recorded === null) {
    // Only migrate the preference used by the desktop editor. Device
    // definitions and the legacy theme cache are never trusted on startup.
    const old = db.getItem('via-app-store');
    try {
      delays =
        JSON.parse(old ?? 'null')?.settings?.macroEditor
          ?.recordDelaysEnabled === true;
    } catch {
      /* Ignore malformed legacy cache without overwriting it. */
    }
  }
  const savedTheme = db.getItem(keys.theme);
  return {
    theme: themes.find((theme) => theme === savedTheme) ?? 'dark',
    language: db.getItem(keys.language) === 'en' ? 'en' : 'zh',
    delays,
    splits: /^[0-7]$/.test(splits) ? Number(splits) : 0,
  };
}
export function createPreferences(db = local) {
  let state: State = {
    theme: 'dark',
    language: 'zh',
    delays: false,
    splits: 0,
    unavailable: false,
    unsaved: false,
    recovery: null,
  };
  const pending = new Set<Key>();
  const listeners = new Set<() => void>();
  function publish() {
    state = {...state, unsaved: pending.size !== 0};
    listeners.forEach((fn) => fn());
  }
  function persist(key: Key) {
    const text = String(state[key]);
    try {
      db.setItem(keys[key], text);
      if (db.getItem(keys[key]) === text) pending.delete(key);
    } catch {
      /* Keep this explicit choice for the session and manual retry. */
    }
  }
  function set<K extends Key>(key: K, value: Preferences[K]) {
    state = {...state, [key]: value};
    pending.add(key);
    persist(key);
    publish();
  }
  function refresh() {
    try {
      const saved = read(db);
      state = {
        ...state,
        unavailable: false,
        theme: pending.has('theme') ? state.theme : saved.theme,
        language: pending.has('language') ? state.language : saved.language,
        splits: pending.has('splits') ? state.splits : saved.splits,
        delays: pending.has('delays') ? state.delays : saved.delays,
      };
      pending.forEach(persist);
      try {
        const restored = recoverImport(db);
        state.recovery =
          restored || state.recovery === 'restored' ? 'restored' : null;
      } catch {
        state.recovery = 'failed';
      }
    } catch {
      state = {...state, unavailable: true};
    }
    publish();
  }
  function checkImport() {
    try {
      assertImportIdle(db);
    } catch {
      state = {...state, recovery: 'failed'};
      publish();
    }
  }
  return {
    set,
    refresh,
    checkImport,
    get: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}
export const preferences = createPreferences();
