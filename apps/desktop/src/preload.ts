import { contextBridge, ipcRenderer } from "electron";

import type {
  DesktopBridge,
  DesktopCallTrayAction,
  DesktopCallTrayState,
  DesktopCommandLineTool,
  DesktopLaunchAtLogin,
  DesktopNotificationReply,
  DesktopNotificationTarget,
  DesktopServerConnection,
  DesktopUpdateState,
} from "@teamdust/contracts";

import {
  APP_UPDATE_STATE_CHANNEL,
  CALL_TRAY_ACTION_CHANNEL,
  CHECK_FOR_APP_UPDATES_CHANNEL,
  GET_APP_UPDATE_STATE_CHANNEL,
  GET_COMMAND_LINE_TOOL_CHANNEL,
  GET_LAUNCH_AT_LOGIN_CHANNEL,
  GET_SERVER_CONNECTION_CHANNEL,
  INSTALL_APP_UPDATE_CHANNEL,
  LINK_COMMAND_LINE_TOOL_CHANNEL,
  NOTIFICATION_CLICK_CHANNEL,
  NOTIFICATION_MARK_READ_CHANNEL,
  NOTIFICATION_REPLY_CHANNEL,
  OPEN_EXTERNAL_CHANNEL,
  SET_BADGE_COUNT_CHANNEL,
  SET_LAUNCH_AT_LOGIN_CHANNEL,
  SHOW_NOTIFICATION_CHANNEL,
  SYNC_CALL_TRAY_CHANNEL,
  SYSTEM_RESUME_CHANNEL,
} from "./ipc/channels.ts";

const notificationListeners = new Set<(target: DesktopNotificationTarget) => void>();

ipcRenderer.on(
  NOTIFICATION_CLICK_CHANNEL,
  (_event: Electron.IpcRendererEvent, target: DesktopNotificationTarget) => {
    for (const listener of notificationListeners) listener(target);
  },
);

const notificationReplyListeners = new Set<(payload: DesktopNotificationReply) => void>();

ipcRenderer.on(
  NOTIFICATION_REPLY_CHANNEL,
  (_event: Electron.IpcRendererEvent, payload: DesktopNotificationReply) => {
    for (const listener of notificationReplyListeners) listener(payload);
  },
);

const notificationMarkReadListeners = new Set<(target: DesktopNotificationTarget) => void>();

ipcRenderer.on(
  NOTIFICATION_MARK_READ_CHANNEL,
  (_event: Electron.IpcRendererEvent, target: DesktopNotificationTarget) => {
    for (const listener of notificationMarkReadListeners) listener(target);
  },
);

const systemResumeListeners = new Set<() => void>();

ipcRenderer.on(SYSTEM_RESUME_CHANNEL, () => {
  for (const listener of systemResumeListeners) listener();
});

let lastAppUpdateState: DesktopUpdateState | null = null;
const appUpdateListeners = new Set<(state: DesktopUpdateState) => void>();

ipcRenderer.on(
  APP_UPDATE_STATE_CHANNEL,
  (_event: Electron.IpcRendererEvent, updateState: DesktopUpdateState) => {
    lastAppUpdateState = updateState;
    for (const listener of appUpdateListeners) listener(updateState);
  },
);

const callTrayActionListeners = new Set<(action: DesktopCallTrayAction) => void>();

ipcRenderer.on(
  CALL_TRAY_ACTION_CHANNEL,
  (_event: Electron.IpcRendererEvent, action: DesktopCallTrayAction) => {
    for (const listener of callTrayActionListeners) listener(action);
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
  onNotificationReply: (listener) => {
    notificationReplyListeners.add(listener);
    return () => {
      notificationReplyListeners.delete(listener);
    };
  },
  onNotificationMarkRead: (listener) => {
    notificationMarkReadListeners.add(listener);
    return () => {
      notificationMarkReadListeners.delete(listener);
    };
  },
  onSystemResume: (listener) => {
    systemResumeListeners.add(listener);
    return () => {
      systemResumeListeners.delete(listener);
    };
  },
  setBadgeCount: (count) => ipcRenderer.send(SET_BADGE_COUNT_CHANNEL, count),
  getAppUpdateState: () =>
    ipcRenderer.invoke(GET_APP_UPDATE_STATE_CHANNEL) as Promise<DesktopUpdateState>,
  onAppUpdateState: (listener) => {
    appUpdateListeners.add(listener);
    if (lastAppUpdateState !== null) listener(lastAppUpdateState);
    return () => {
      appUpdateListeners.delete(listener);
    };
  },
  checkForAppUpdates: () =>
    ipcRenderer.invoke(CHECK_FOR_APP_UPDATES_CHANNEL) as Promise<DesktopUpdateState>,
  installAppUpdate: () => ipcRenderer.invoke(INSTALL_APP_UPDATE_CHANNEL) as Promise<boolean>,
  getLaunchAtLogin: () =>
    ipcRenderer.invoke(GET_LAUNCH_AT_LOGIN_CHANNEL) as Promise<DesktopLaunchAtLogin>,
  setLaunchAtLogin: (enabled: boolean) =>
    ipcRenderer.invoke(SET_LAUNCH_AT_LOGIN_CHANNEL, enabled) as Promise<DesktopLaunchAtLogin>,
  getCommandLineTool: () =>
    ipcRenderer.invoke(GET_COMMAND_LINE_TOOL_CHANNEL) as Promise<DesktopCommandLineTool>,
  linkCommandLineTool: () =>
    ipcRenderer.invoke(LINK_COMMAND_LINE_TOOL_CHANNEL) as Promise<DesktopCommandLineTool>,
  syncCallTrayState: (state: DesktopCallTrayState) =>
    ipcRenderer.send(SYNC_CALL_TRAY_CHANNEL, state),
  onCallTrayAction: (listener) => {
    callTrayActionListeners.add(listener);
    return () => {
      callTrayActionListeners.delete(listener);
    };
  },
};

contextBridge.exposeInMainWorld("teamdustDesktop", bridge);
