import type * as Electron from "electron";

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
