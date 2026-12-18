// Resolve WebView storage at the point of use. Even looking up the property
// can throw. Never substitute an empty or in-memory database for user data.
export const local = {
  getItem(key: string) {
    return localStorage.getItem(key);
  },
  setItem(key: string, value: string) {
    localStorage.setItem(key, value);
  },
  removeItem(key: string) {
    localStorage.removeItem(key);
  },
  key(index: number) {
    return localStorage.key(index);
  },
  get length() {
    return localStorage.length;
  },
};
export const journal = 'kp.library.rollback.v1';
export function assertImportIdle(db: Pick<Storage, 'getItem'>) {
  if (db.getItem(journal) !== null)
    throw Error('上次导入尚未恢复，请在设置中重试');
}
