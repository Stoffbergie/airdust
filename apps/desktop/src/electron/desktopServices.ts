import type * as Electron from "electron";

import type { DesktopServerConnection } from "@teamdust/contracts";

import { handleCommandLineTool } from "./commandLineTool.ts";
import { handleLaunchAtLogin } from "./launchAtLogin.ts";
import { handleSetupSupport } from "./setupSupport.ts";

type IsTrustedSender = (event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => boolean;

/** Registers launch-at-login, CLI symlink, and macOS setup IPC handlers together. */
export function registerDesktopServices(
  isTrustedSender: IsTrustedSender,
  getServerConnection: () => DesktopServerConnection | null,
): () => void {
  const disposeLaunch = handleLaunchAtLogin(isTrustedSender);
  const disposeCli = handleCommandLineTool(isTrustedSender);
  const disposeSetup = handleSetupSupport(isTrustedSender, getServerConnection);
  return () => {
    disposeSetup();
    disposeCli();
    disposeLaunch();
  };
}
