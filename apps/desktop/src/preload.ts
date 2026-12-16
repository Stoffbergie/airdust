import * as Electron from "electron";

Electron.contextBridge.exposeInMainWorld("__AIRDUST_DESKTOP__", true);
