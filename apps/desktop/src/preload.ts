import type { DesktopBridge, DesktopServerConnection } from "@teamdust/contracts";
import { contextBridge, ipcRenderer } from "electron";

import {
  GET_SERVER_CONNECTION_CHANNEL,
  NOTIFICATION_CLICK_CHANNEL,
  OPEN_EXTERNAL_CHANNEL,
  SHOW_NOTIFICATION_CHANNEL,
} from "./ipc/channels.ts";

const notificationListeners = new Set<(conversationId: string) => void>();

ipcRenderer.on(
  NOTIFICATION_CLICK_CHANNEL,
  (_event: Electron.IpcRendererEvent, conversationId: string) => {
    for (const listener of notificationListeners) listener(conversationId);
  },
);

const bridge: DesktopBridge = {
  getServerConnection: () =>
    ipcRenderer.sendSync(GET_SERVER_CONNECTION_CHANNEL) as DesktopServerConnection | null,
  openExternal: (url: string) => ipcRenderer.invoke(OPEN_EXTERNAL_CHANNEL, url) as Promise<boolean>,
  showNotification: (options) => ipcRenderer.send(SHOW_NOTIFICATION_CHANNEL, options),
  onNotificationClick: (listener) => {
    notificationListeners.add(listener);
    return () => {
      notificationListeners.delete(listener);
    };
  },
};

contextBridge.exposeInMainWorld("teamdustDesktop", bridge);
