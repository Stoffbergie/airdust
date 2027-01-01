import * as Electron from "electron";

const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

/** Opens a web or mail link in the app the person uses for it. Any other kind of link is dropped. */
export function openInBrowser(link: string): void {
  if (!URL.canParse(link)) return;
  const url = new URL(link);
  if (ALLOWED_PROTOCOLS.has(url.protocol)) void Electron.shell.openExternal(url.toString());
}
