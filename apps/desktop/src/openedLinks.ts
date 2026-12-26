import * as Electron from "electron";

const SUPPORTED_LINK_PREFIX = "airdust://note/";
const waitingLinks: Array<string> = [];

/**
 * Takes in `airdust://` links that are opened in other apps. Supported links queue here until the
 * window asks for them, which it does when it is ready and whenever it hears of a new one.
 */
export function registerOpenedLinks(options: {
  readonly showWindow: () => void;
  readonly getWindow: () => Electron.BrowserWindow | null;
}): void {
  Electron.app.on("open-url", (event, url) => {
    event.preventDefault();
    if (!url.startsWith(SUPPORTED_LINK_PREFIX)) return;
    waitingLinks.push(url);
    options.showWindow();
    options.getWindow()?.webContents.send("airdust:link-opened");
  });
  Electron.ipcMain.handle("airdust:take-opened-link", () => waitingLinks.shift());
}
