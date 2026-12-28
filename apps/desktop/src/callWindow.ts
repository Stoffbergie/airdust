import * as Electron from "electron";

import { openInBrowser } from "./browserLink.ts";
import { openInCallApp } from "./callApp.ts";
import {
  type CallApp,
  findWebCall,
  isCallPage,
  isOnCallSite,
  openCallSession,
} from "./callSite.ts";

const LOAD_REPLACED = -3;
const APP_NAMES: Readonly<Record<CallApp, string>> = { teams: "Teams", slack: "Slack" };

interface CallWindow {
  readonly app: CallApp;
  readonly win: Electron.BrowserWindow;
  readonly link: string;
}

const callWindows = new Map<string, CallWindow>();

const LOCKED_PAGE: Electron.WebPreferences = {
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  webviewTag: false,
  navigateOnDragDrop: false,
};

function isEmptyPage(address: string): boolean {
  return address === "" || address === "about:blank";
}

/**
 * Keeps a page and every window it opens on the addresses of its app. A company can have a sign-in
 * page of its own, which only comes up on the way in, so what follows a sign-in page stays as
 * well.
 */
function keepOnCallSite(win: Electron.BrowserWindow, app: CallApp): void {
  const contents = win.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    if (isEmptyPage(url) || isOnCallSite(app, url)) {
      return { action: "allow", overrideBrowserWindowOptions: { webPreferences: LOCKED_PAGE } };
    }
    openInBrowser(url);
    return { action: "deny" };
  });
  contents.on("did-create-window", (child) => keepOnCallSite(child, app));
  let cameFrom = "";
  const stay = (event: Electron.Event<{ readonly url: string; readonly isMainFrame: boolean }>) => {
    if (!event.isMainFrame) return;
    const isSigningIn = !isEmptyPage(cameFrom) && !isCallPage(app, cameFrom);
    if (isSigningIn || isOnCallSite(app, event.url)) {
      cameFrom = event.url;
      return;
    }
    event.preventDefault();
    openInBrowser(event.url);
  };
  contents.on("will-navigate", (event) => {
    cameFrom = contents.getURL();
    stay(event);
  });
  contents.on("will-redirect", stay);
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.on("will-prevent-unload", (event) => {
    const choice = Electron.dialog.showMessageBoxSync(win, {
      message: "Leave this call?",
      buttons: ["Leave", "Stay"],
      defaultId: 1,
      cancelId: 1,
    });
    if (choice === 0) event.preventDefault();
  });
}

async function offerOtherWays(call: CallWindow, address: string): Promise<void> {
  const name = APP_NAMES[call.app];
  const { response } = await Electron.dialog.showMessageBox(call.win, {
    message: `${name} did not open`,
    buttons: ["Try again", `Open in ${name} app`, "Close"],
    defaultId: 0,
    cancelId: 2,
  });
  if (call.win.isDestroyed()) return;
  if (response === 0) {
    loadCall(call, address);
    return;
  }
  if (response === 1) openInCallApp(call.link);
  call.win.close();
}

/** A page that goes on to another one by itself also ends its first load, which is no failure. */
function loadCall(call: CallWindow, address: string): void {
  call.win.loadURL(address).catch((error: { readonly errno?: number }) => {
    const wasReplaced = error.errno === LOAD_REPLACED;
    if (!wasReplaced && !call.win.isDestroyed()) void offerOtherWays(call, address);
  });
}

/** Opens the conversation when the link of its huddle leads nowhere: the huddle starts there too. */
function openSlackConversation(call: CallWindow, address: string): void {
  const [, , teamId, channelId] = new URL(address).pathname.split("/");
  loadCall(call, `https://app.slack.com/client/${teamId ?? ""}/${channelId ?? ""}`);
}

function createCallWindow(app: CallApp, signIn: string, link: string): CallWindow {
  const win = new Electron.BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 480,
    minHeight: 400,
    title: APP_NAMES[app],
    webPreferences: { ...LOCKED_PAGE, session: openCallSession(app, signIn) },
  });
  const call: CallWindow = { app, win, link };
  keepOnCallSite(win, app);
  win.webContents.on("did-navigate", (_event, address, status) => {
    const isLostHuddle = status >= 400 && findWebCall(address)?.app === "slack";
    if (isLostHuddle) openSlackConversation(call, address);
  });
  return call;
}

/**
 * Opens a call in the official web client of Teams or Slack, in a window of its own that stays when
 * the main window closes. Another call gets another window, so opening one never ends one. Returns
 * false for a link that is not such a call.
 */
function openCall(link: string, signIn: string): boolean {
  const webCall = findWebCall(link);
  if (webCall === undefined) return false;
  const { app, address } = webCall;
  const key = `${app} ${signIn} ${address}`;
  const open = callWindows.get(key);
  if (open !== undefined) {
    if (open.win.isMinimized()) open.win.restore();
    open.win.show();
    return true;
  }
  const call = createCallWindow(app, signIn, link);
  callWindows.set(key, call);
  call.win.once("closed", () => callWindows.delete(key));
  loadCall(call, address);
  return true;
}

/** Lets the main window open calls. */
export function registerCallIpcHandler(): void {
  Electron.ipcMain.handle("airdust:open-call", (_event, link: unknown, signIn: unknown) => {
    if (typeof link !== "string" || typeof signIn !== "string") return false;
    return openCall(link, signIn);
  });
}
