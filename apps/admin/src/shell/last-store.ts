// The store the user last opened, so that the admin's address opens it again (TEN-003).
const KEY = 'sb.admin.lastStore';

export function rememberStore(storeId: string): void {
  try {
    localStorage.setItem(KEY, storeId);
  } catch {
    // Storage may be disabled; the first store opens instead.
  }
}

export function lastStore(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}
