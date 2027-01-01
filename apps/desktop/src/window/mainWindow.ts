import * as Electron from "electron";

import { askBeforeLeavingCall } from "../calls/leaveCallPrompt.ts";
import { askForDevices } from "../calls/mediaAccess.ts";
import { letPersonPickScreen } from "../calls/screenPicker.ts";
import { dressPdfViewer } from "../files/pdfViewer.ts";
import { openInBrowser } from "../links/browserLink.ts";
import { restWhileUntouched } from "./restingWindow.ts";
import { offerCorrections } from "./spelling.ts";

/** Asking to share a screen only opens the picker of macOS, where the person chooses. */
const ALLOWED_PERMISSIONS = new Set(["clipboard-sanitized-write", "display-capture"]);
const CALL_DEVICE_PERMISSIONS = new Set(["media", "speaker-selection"]);

function isAppUrl(target: string, appUrl: URL): boolean {
  try {
    const parsed = new URL(target);
    return parsed.protocol === appUrl.protocol && parsed.host === appUrl.host;
  } catch {
    return false;
  }
}

/**
 * Gives the app itself the camera or microphone it asks for. This is the only place where macOS may
 * ask the person, and the app only gets here when they turn one of the two on.
 */
async function allowCallDevices(
  details: Electron.MediaAccessPermissionRequest,
  appUrl: URL,
): Promise<boolean> {
  const { mediaTypes = [], isMainFrame, requestingUrl } = details;
  if (!isMainFrame || !isAppUrl(requestingUrl, appUrl)) return false;
  return askForDevices(mediaTypes);
}

function lockDownWindow(win: Electron.BrowserWindow, appUrl: URL): void {
  const contents = win.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    openInBrowser(url);
    return { action: "deny" };
  });
  contents.on("will-navigate", (event, url) => {
    if (isAppUrl(url, appUrl)) return;
    event.preventDefault();
    openInBrowser(url);
  });
  contents.on("will-redirect", (event, url) => {
    if (!isAppUrl(url, appUrl)) {
      event.preventDefault();
    }
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());
  letPersonPickScreen(contents.session);
  contents.session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    if (permission !== "media") {
      callback(ALLOWED_PERMISSIONS.has(permission));
      return;
    }
    void allowCallDevices(details, appUrl).then(callback, () => callback(false));
  });
  contents.session.setPermissionCheckHandler((_contents, permission, origin, details) => {
    const isForCall = CALL_DEVICE_PERMISSIONS.has(permission);
    if (isForCall) return details.isMainFrame && isAppUrl(details.requestingUrl ?? origin, appUrl);
    return ALLOWED_PERMISSIONS.has(permission);
  });
}

function windowBackground(): string {
  return Electron.nativeTheme.shouldUseDarkColors ? "#0d0d0d" : "#fcfcfc";
}

/** Shows the window in front, or only loads it until the person turns to an app that started behind. */
function showWhenWanted(win: Electron.BrowserWindow, isAskedFor: () => boolean): void {
  const showInFront = () => {
    win.show();
    win.focus();
  };
  const startedBehind = process.platform === "darwin" && !Electron.app.isActive();
  if (!startedBehind || isAskedFor()) {
    showInFront();
    return;
  }
  const stopWaiting = () => Electron.app.off("did-become-active", showInFront);
  Electron.app.once("did-become-active", showInFront);
  win.once("show", stopWaiting);
  win.once("closed", stopWaiting);
}

/** Creates the native macOS `hiddenInset` Airdust window with locked-down renderer security. */
export function createMainWindow(options: {
  readonly appUrl: URL;
  readonly preloadPath: string;
  readonly isAskedFor: () => boolean;
}): Electron.BrowserWindow {
  const win = new Electron.BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 880,
    minHeight: 560,
    show: false,
    title: "Airdust",
    backgroundColor: windowBackground(),
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 16, y: 20 },
    webPreferences: {
      preload: options.preloadPath,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      navigateOnDragDrop: false,
      spellcheck: true,
    },
  });
  lockDownWindow(win, options.appUrl);
  askBeforeLeavingCall(win);
  offerCorrections(win);
  restWhileUntouched(win);
  dressPdfViewer(win.webContents, options.appUrl.href);
  const matchBackground = () => win.setBackgroundColor(windowBackground());
  Electron.nativeTheme.on("updated", matchBackground);
  win.once("closed", () => Electron.nativeTheme.off("updated", matchBackground));
  win.once("ready-to-show", () => showWhenWanted(win, options.isAskedFor));
  void win.loadURL(options.appUrl.toString());
  return win;
}
