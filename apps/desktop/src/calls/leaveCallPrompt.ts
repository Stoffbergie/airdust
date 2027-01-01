import * as Electron from "electron";

import { forgetRestart } from "../update/updateRestart.ts";

/**
 * Asks before a page that is in a call closes. A page without a call closes right away. The page
 * stays without a question when `shouldStay` says so.
 */
export function askBeforeLeavingCall(
  win: Electron.BrowserWindow,
  shouldStay: () => boolean = () => false,
): void {
  win.webContents.on("will-prevent-unload", (event) => {
    if (shouldStay()) {
      forgetRestart();
      return;
    }
    const choice = Electron.dialog.showMessageBoxSync(win, {
      message: "Leave this call?",
      buttons: ["Leave", "Stay"],
      defaultId: 1,
      cancelId: 1,
    });
    if (choice === 0) event.preventDefault();
    else forgetRestart();
  });
}
