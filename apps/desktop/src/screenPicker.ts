import * as Electron from "electron";

/**
 * Leaves the choice of what to share to the picker of macOS 15 and newer. Airdust then only sees
 * what was chosen, and needs no permission to record the screen. Without that picker it shares
 * nothing.
 */
export function letPersonPickScreen(session: Electron.Session): void {
  session.setDisplayMediaRequestHandler((_request, callback) => callback(null), {
    useSystemPicker: true,
  });
}

/** Reading the list also has macOS ask the person, once, whether Airdust may record the screen. */
function listScreens(): Promise<ReadonlyArray<Electron.DesktopCapturerSource>> {
  const thumbnailSize = { width: 0, height: 0 };
  return Electron.desktopCapturer.getSources({ types: ["screen"], thumbnailSize });
}

async function mayRecordScreen(): Promise<boolean> {
  const isAllowed = () => Electron.systemPreferences.getMediaAccessStatus("screen") === "granted";
  if (!isAllowed()) await listScreens().catch(() => []);
  return isAllowed();
}

/** Shares the screen the window is on, one time, without asking which one. */
function shareWholeScreen(win: Electron.BrowserWindow): void {
  const { session } = win.webContents;
  session.setDisplayMediaRequestHandler((_request, callback) => {
    letPersonPickScreen(session);
    const shownOn = String(Electron.screen.getDisplayMatching(win.getBounds()).id);
    void listScreens().then(
      (screens) => {
        const video = screens.find((screen) => screen.display_id === shownOn) ?? screens[0];
        callback(video === undefined ? null : { video });
      },
      () => callback(null),
    );
  });
}

/**
 * Gets ready for what the person shares next: a window they pick, or the whole screen. Tells
 * whether macOS allows it.
 */
export function registerScreenShareIpc(): void {
  Electron.ipcMain.handle("airdust:prepare-screen-share", async (event, what: unknown) => {
    const win = Electron.BrowserWindow.fromWebContents(event.sender);
    if (win === null) return false;
    if (what !== "screen") {
      letPersonPickScreen(win.webContents.session);
      return true;
    }
    if (!(await mayRecordScreen())) return false;
    shareWholeScreen(win);
    return true;
  });
}
