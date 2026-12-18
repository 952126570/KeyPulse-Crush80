import defaultsDeep from 'lodash.defaultsdeep';
import type {StoreData} from '../types/types';

export class Store {
  store: StoreData;
  private scheduled = false;
  constructor(
    defaults: StoreData,
    private readonly memoryOnly = false,
  ) {
    this.store = defaults;
    if (memoryOnly) return;
    try {
      const saved = JSON.parse(localStorage.getItem('via-app-store') ?? 'null');
      if (saved && typeof saved === 'object' && !Array.isArray(saved))
        this.store = defaultsDeep(saved, defaults);
    } catch {
      // A broken definition cache must not prevent opening the local library.
    }
  }
  get<K extends keyof StoreData>(key: K): StoreData[K] {
    return this.store[key];
  }
  set<K extends keyof StoreData>(key: K, value: StoreData[K]) {
    const newStoreData = {
      ...this.store,
      [key]: {...value},
    };
    this.store = newStoreData;
    // Coalesce cache writes. Never clear unrelated user data under quota pressure.
    if (this.memoryOnly || this.scheduled) return;
    this.scheduled = true;
    setTimeout(() => {
      this.scheduled = false;
      try {
        localStorage.setItem('via-app-store', JSON.stringify(this.store));
      } catch {
        try {
          localStorage.setItem(
            'via-app-store',
            JSON.stringify({settings: this.store.settings}),
          );
        } catch {
          document.documentElement.dataset.storageWarning = 'true';
          window.dispatchEvent(new Event('kp-storage-unavailable'));
        }
      }
    }, 0);
  }
}
