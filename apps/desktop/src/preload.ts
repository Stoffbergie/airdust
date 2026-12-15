import type { DesktopBridge, DesktopServerConnection } from "@teamdust/contracts";
import { contextBridge, ipcRenderer } from "electron";

import { GET_SERVER_CONNECTION_CHANNEL } from "./ipc/channels.ts";

const bridge: DesktopBridge = {
  getServerConnection: () =>
    ipcRenderer.sendSync(GET_SERVER_CONNECTION_CHANNEL) as DesktopServerConnection | null,
};

contextBridge.exposeInMainWorld("teamdustDesktop", bridge);
