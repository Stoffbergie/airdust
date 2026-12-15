// @effect-diagnostics nodeBuiltinImport:off -- Electron main process entry point.
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { DesktopServerConnection } from "@teamdust/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FetchHttpClient } from "effect/http";
import * as Electron from "electron";

import * as DesktopBackend from "./backend/DesktopBackend.ts";
import {
  APP_URL,
  handleAppProtocol,
  registerAppSchemePrivileges,
  serverOriginOf,
} from "./electron/appProtocol.ts";
import { GET_SERVER_CONNECTION_CHANNEL } from "./ipc/channels.ts";

Electron.app.setName("Teamdust");
if (process.platform === "darwin") {
  Electron.app.setPath(
    "userData",
    NodePath.join(NodeOS.homedir(), "Library", "Application Support", "Teamdust"),
  );
}

registerAppSchemePrivileges();

const isOnlyCopy = Electron.app.requestSingleInstanceLock();
if (!isOnlyCopy) {
  Electron.app.quit();
}

const devServerUrl = process.env.VITE_DEV_SERVER_URL?.trim() || undefined;
const appUrl = devServerUrl ?? APP_URL;

function resourcePath(...segments: ReadonlyArray<string>): string {
  if (Electron.app.isPackaged) return NodePath.join(process.resourcesPath, ...segments);
  return NodePath.join(__dirname, "../..", ...segments);
}

const serverEntryPath = Electron.app.isPackaged
  ? resourcePath("server", "bin.mjs")
  : resourcePath("server", "dist", "bin.mjs");
const webDirectory = Electron.app.isPackaged ? resourcePath("web") : resourcePath("web", "dist");

let mainWindow: Electron.BrowserWindow | null = null;
let isQuitting = false;
let serverConnection: DesktopServerConnection | null = null;

function createMainWindow(): Electron.BrowserWindow {
  const win = new Electron.BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 960,
    minHeight: 620,
    title: "Teamdust",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    webPreferences: {
      preload: NodePath.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.on("close", (event) => {
    if (isQuitting || process.platform !== "darwin") return;
    event.preventDefault();
    win.hide();
  });

  void win.loadURL(appUrl);
  return win;
}

Electron.ipcMain.on(GET_SERVER_CONNECTION_CHANNEL, (event) => {
  event.returnValue = serverConnection;
});

Electron.app.on("before-quit", () => {
  isQuitting = true;
});

Electron.app.on("second-instance", () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
  }
});

Electron.app.on("activate", () => {
  if (mainWindow === null || mainWindow.isDestroyed()) {
    mainWindow = createMainWindow();
  } else {
    mainWindow.show();
    mainWindow.focus();
  }
});

const backendLayer = DesktopBackend.layer({
  executablePath: process.execPath,
  serverEntryPath,
}).pipe(Layer.provide(Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer)));

const startDesktop = Effect.gen(function* () {
  yield* Effect.promise(() => Electron.app.whenReady());
  const backend = yield* DesktopBackend.DesktopBackend;
  serverConnection = backend.connection;
  if (devServerUrl === undefined) {
    handleAppProtocol(webDirectory, serverOriginOf(backend.connection.socketUrl));
  }
  mainWindow = createMainWindow();
  yield* Effect.callback<void>((resume) => {
    Electron.app.once("will-quit", () => resume(Effect.void));
  });
}).pipe(Effect.provide(backendLayer));

if (isOnlyCopy) {
  NodeRuntime.runMain(startDesktop);
}
