// @effect-diagnostics nodeBuiltinImport:off -- Finds the tool inside the app bundle and the user's home folder.
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Electron from "electron";

import type { DesktopCommandLineTool } from "@teamdust/contracts";

import { GET_COMMAND_LINE_TOOL_CHANNEL, LINK_COMMAND_LINE_TOOL_CHANNEL } from "../ipc/channels.ts";
import { linkedAt, linkTool } from "./commandLineLink.ts";

type IsTrustedSender = (event: Electron.IpcMainInvokeEvent) => boolean;

function toolPath(): string | null {
  if (!Electron.app.isPackaged) return null;
  return NodePath.join(process.resourcesPath, "cli", "teamdust");
}

async function readTool(): Promise<DesktopCommandLineTool> {
  const path = toolPath();
  if (path === null) return { path, linkedAt: null, problem: null };
  return { path, linkedAt: await linkedAt(NodeOS.homedir(), path), problem: null };
}

/** Lets the user put `teamdust` on PATH. Nothing is linked unless they ask. */
export function handleCommandLineTool(isTrustedSender: IsTrustedSender): () => void {
  Electron.ipcMain.handle(GET_COMMAND_LINE_TOOL_CHANNEL, (event) => {
    if (!isTrustedSender(event)) return null;
    return readTool();
  });
  Electron.ipcMain.handle(LINK_COMMAND_LINE_TOOL_CHANNEL, async (event) => {
    if (!isTrustedSender(event)) return null;
    const path = toolPath();
    if (path === null) return { path, linkedAt: null, problem: null };
    return { path, ...(await linkTool(NodeOS.homedir(), path)) };
  });
  return () => {
    Electron.ipcMain.removeHandler(GET_COMMAND_LINE_TOOL_CHANNEL);
    Electron.ipcMain.removeHandler(LINK_COMMAND_LINE_TOOL_CHANNEL);
  };
}
