import * as Electron from "electron";

import { openInBrowser } from "../links/browserLink.ts";
import { openInCallApp } from "./callApp.ts";
import {
  type CallApp,
  findWebCall,
  isCallPage,
  isOnCallSite,
  openCallSession,
} from "./callSite.ts";
import { askBeforeLeavingCall } from "./leaveCallPrompt.ts";

const LOAD_REPLACED = -3;
const NOT_FOUND = 404;
const APP_NAMES: Readonly<Record<CallApp, string>> = { teams: "Teams", slack: "Slack" };

interface CallWindow {
  readonly app: CallApp;
  readonly win: Electron.BrowserWindow;
  readonly link: string;
  /** Whether the question what to do instead is on screen. */
  isAsking: boolean;
  /** Whether its call is loaded once more, to which a page that is still in the call objects. */
  isJoiningAgain: boolean;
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
 * page of its own, which only comes up on the way in, so what follows a sign-in page stays as well.
 * That also goes for a window that a sign-in page opens, which `openedAt` is the address of.
 */
function keepOnCallSite(win: Electron.BrowserWindow, app: CallApp, openedAt = ""): void {
  const contents = win.webContents;
  const isSignInPage = (address: string) => !isEmptyPage(address) && !isCallPage(app, address);
  contents.setWindowOpenHandler(({ url }) => {
    if (isEmptyPage(url) || isOnCallSite(app, url) || isSignInPage(contents.getURL())) {
      return { action: "allow", overrideBrowserWindowOptions: { webPreferences: LOCKED_PAGE } };
    }
    openInBrowser(url);
    return { action: "deny" };
  });
  contents.on("did-create-window", (child, { url }) => {
    keepOnCallSite(child, app, url);
    askBeforeLeavingCall(child);
  });
  let cameFrom = openedAt;
  const stay = (event: Electron.Event<{ readonly url: string; readonly isMainFrame: boolean }>) => {
    if (!event.isMainFrame) return;
    if (isSignInPage(cameFrom) || isOnCallSite(app, event.url)) {
      cameFrom = event.url;
      return;
    }
    event.preventDefault();
    openInBrowser(event.url);
  };
  contents.on("will-navigate", (event) => {
    const from = contents.getURL();
    if (!isEmptyPage(from)) cameFrom = from;
    stay(event);
  });
  contents.on("will-redirect", stay);
  contents.on("will-attach-webview", (event) => event.preventDefault());
}

async function offerOtherWays(call: CallWindow, address: string): Promise<void> {
  if (call.isAsking) return;
  call.isAsking = true;
  const name = APP_NAMES[call.app];
  const { response } = await Electron.dialog.showMessageBox(call.win, {
    message: `${name} did not open`,
    buttons: ["Try again", `Open in ${name} app`, "Close"],
    defaultId: 0,
    cancelId: 2,
  });
  if (call.win.isDestroyed()) return;
  if (response === 0) {
    call.isAsking = false;
    const { webContents } = call.win;
    if (webContents.getURL() === address) {
      webContents.reload();
      return;
    }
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
  const call: CallWindow = { app, win, link, isAsking: false, isJoiningAgain: false };
  keepOnCallSite(win, app);
  askBeforeLeavingCall(win, () => {
    const isStillInCall = call.isJoiningAgain;
    call.isJoiningAgain = false;
    return isStillInCall;
  });
  win.webContents.on("did-start-navigation", () => {
    call.isJoiningAgain = false;
  });
  win.webContents.on("did-navigate", (_event, address, status) => {
    if (status < 400 || !isCallPage(app, address)) return;
    const isLostHuddle = status === NOT_FOUND && findWebCall(address)?.app === "slack";
    if (isLostHuddle) openSlackConversation(call, address);
    else void offerOtherWays(call, address);
  });
  return call;
}

/**
 * Brings the window of a call to the front. Every huddle of a conversation has the same address, so
 * the window can still show one that is over, and joins in it again. A page may only object to that
 * once someone did something in it, which running the empty step counts as.
 */
async function returnToCall(call: CallWindow, address: string): Promise<void> {
  const { app, win } = call;
  if (win.isMinimized()) win.restore();
  win.show();
  if (app !== "slack" || call.isAsking || win.webContents.isLoadingMainFrame()) return;
  await win.webContents.executeJavaScript("0", true).catch(() => undefined);
  if (win.isDestroyed() || call.isAsking) return;
  call.isJoiningAgain = true;
  loadCall(call, address);
}

/**
 * Opens a call in the official web client of Teams or Slack, in a window of its own that stays when
 * the main window closes. Another call gets another window, so opening one never ends one. Returns
 * false for a link that is not such a call.
 */
async function openCall(link: string, signIn: string): Promise<boolean> {
  const webCall = findWebCall(link);
  if (webCall === undefined) return false;
  const { app, address } = webCall;
  const key = `${app} ${signIn} ${address}`;
  const open = callWindows.get(key);
  if (open !== undefined) {
    await returnToCall(open, address);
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
  Electron.ipcMain.handle("airdust:open-in-call-app", (_event, link: unknown) => {
    if (typeof link === "string") openInCallApp(link);
  });
}
