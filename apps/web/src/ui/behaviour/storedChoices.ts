/** Reads a switch this browser remembers. */
export function readStoredBool(key: string, fallback: boolean): boolean {
  try {
    const val = window.localStorage.getItem(key);
    if (val === "true") {
      return true;
    }
    if (val === "false") {
      return false;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

/** Remembers a choice in this browser, where that is allowed. */
export function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    void 0;
  }
}
