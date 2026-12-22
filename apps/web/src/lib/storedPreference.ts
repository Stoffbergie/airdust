/** Reads a remembered choice. Storage can be unavailable, which counts as nothing remembered. */
export function readStoredText(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Remembers a choice for the next time the app opens. */
export function storeText(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    void 0;
  }
}
