import * as Electron from "electron";

/** Asks before a page that is in a call closes. A page without a call closes right away. */
export function askBeforeLeavingCall(win: Electron.BrowserWindow): void {
  win.webContents.on("will-prevent-unload", (event) => {
    const choice = Electron.dialog.showMessageBoxSync(win, {
      message: "Leave this call?",
      buttons: ["Leave", "Stay"],
      defaultId: 1,
      cancelId: 1,
    });
    if (choice === 0) event.preventDefault();
  });
}
