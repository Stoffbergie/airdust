import * as Electron from "electron";

import { dressPdfViewer } from "./pdfViewer.ts";

const ALLOWED_PERMISSIONS = new Set(["clipboard-sanitized-write"]);
const CALL_DEVICE_PERMISSIONS = new Set(["media", "speaker-selection"]);
const ALLOWED_EXTERNAL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

function isAppUrl(target: string, appUrl: URL): boolean {
  try {
    const parsed = new URL(target);
    return parsed.protocol === appUrl.protocol && parsed.host === appUrl.host;
  } catch {
    return false;
  }
}

function openExternalIfAllowed(url: string): void {
  try {
    const parsed = new URL(url);
    if (ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol)) {
      void Electron.shell.openExternal(parsed.toString());
    }
  } catch {
    void 0;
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
  if (!isMainFrame || !isAppUrl(requestingUrl, appUrl) || mediaTypes.length === 0) return false;
  if (process.platform !== "darwin") return true;
  for (const mediaType of mediaTypes) {
    const device = mediaType === "video" ? "camera" : "microphone";
    if (!(await Electron.systemPreferences.askForMediaAccess(device))) return false;
  }
  return true;
}

function lockDownWindow(win: Electron.BrowserWindow, appUrl: URL): void {
  const contents = win.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    openExternalIfAllowed(url);
    return { action: "deny" };
  });
  contents.on("will-navigate", (event, url) => {
    if (isAppUrl(url, appUrl)) return;
    event.preventDefault();
    openExternalIfAllowed(url);
  });
  contents.on("will-redirect", (event, url) => {
    if (!isAppUrl(url, appUrl)) {
      event.preventDefault();
    }
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());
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
  return Electron.nativeTheme.shouldUseDarkColors ? "#0b0b0b" : "#fcfcfc";
}

/** Creates the native macOS `hiddenInset` Airdust window with locked-down renderer security. */
export function createMainWindow(options: {
  readonly appUrl: URL;
  readonly preloadPath: string;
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
  dressPdfViewer(win.webContents, options.appUrl.href);
  const matchBackground = () => win.setBackgroundColor(windowBackground());
  Electron.nativeTheme.on("updated", matchBackground);
  win.once("closed", () => Electron.nativeTheme.off("updated", matchBackground));
  win.once("ready-to-show", () => {
    win.show();
    win.focus();
  });
  void win.loadURL(options.appUrl.toString());
  return win;
}
