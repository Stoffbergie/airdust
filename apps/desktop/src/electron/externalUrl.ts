import * as Electron from "electron";

/** Parses and allows only `https:`, `http:`, and `mailto:` URLs for external shell opens. */
export function parseExternalUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol !== "https:" &&
      parsed.protocol !== "http:" &&
      parsed.protocol !== "mailto:"
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Opens an allowed external URL in the system default handler. */
export async function openExternalUrl(rawUrl: string): Promise<boolean> {
  const parsed = parseExternalUrl(rawUrl);
  if (parsed === null) return false;
  try {
    await Electron.shell.openExternal(parsed.toString());
    return true;
  } catch {
    return false;
  }
}
