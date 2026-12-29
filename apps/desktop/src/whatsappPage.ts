// @effect-diagnostics globalTimers:off nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Electron from "electron";

import type { PageTask, WindowAnswer } from "@airdust/shared/whatsappPage";

import { removeAppNames } from "./callSite.ts";
import { lookUntil } from "./whatsappPageHands.ts";
import { doOnWhatsAppPage } from "./whatsappPageTasks.ts";

const PAGE_URL = "https://web.whatsapp.com/";
const LOAD_MS = 45_000;
/** Shorter than the daemon waits, so that nothing is sent once that gave up. */
const TASK_WITHIN_MS = 110_000;
const LINK_WITHIN_MS = 10 * 60_000;
/** The page takes about half a gigabyte, so it is only there around the moments it is used. */
const UNLOAD_AFTER_MS = 5 * 60_000;
const FIND_STATE = `(() => {
  if (document.querySelector("#pane-side [role=row]")) return "linked";
  return document.querySelector("canvas, [data-link-code]") ? "signedOut" : "loading";
})()`;

type PageState = "linked" | "signedOut" | "loading";

function linkedMark(): string {
  return NodePath.join(Electron.app.getPath("userData"), "whatsapp-page-linked");
}

/** Whether the person linked the page to their WhatsApp, as far as this app knows. */
export function isWhatsAppPageLinked(): boolean {
  return NodeFS.existsSync(linkedMark());
}

function openPageSession(): Electron.Session {
  const session = Electron.session.fromPartition("persist:whatsapp-web");
  session.setUserAgent(removeAppNames(session.getUserAgent()));
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
  return session;
}

function createPageWindow(isShown: boolean): Electron.BrowserWindow {
  const win = new Electron.BrowserWindow({
    show: isShown,
    width: 1280,
    height: 900,
    title: "Link WhatsApp",
    webPreferences: {
      session: openPageSession(),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      navigateOnDragDrop: false,
      backgroundThrottling: false,
    },
  });
  const { webContents } = win;
  webContents.setAudioMuted(true);
  webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  webContents.on("will-navigate", (event) => {
    if (!event.url.startsWith(PAGE_URL)) event.preventDefault();
  });
  webContents.on("will-prevent-unload", (event) => event.preventDefault());
  return win;
}

async function readState(win: Electron.BrowserWindow): Promise<PageState> {
  if (win.isDestroyed()) return "loading";
  const state: unknown = await win.webContents.executeJavaScript(FIND_STATE).catch(() => "loading");
  return state === "linked" || state === "signedOut" ? state : "loading";
}

let hiddenPage: Electron.BrowserWindow | undefined;
let unloadTimer: NodeJS.Timeout | undefined;

let currentUse: Promise<void> | undefined;

/** Resolves once nothing is done on the page any more, or is nothing when that is so already. */
export function findPageUse(): Promise<void> | undefined {
  return currentUse;
}

/** Lets go of the page, which also lets the app quit when nothing else is open. */
function unloadPage(): void {
  clearTimeout(unloadTimer);
  hiddenPage?.destroy();
  hiddenPage = undefined;
}

/** Lets go of the page as soon as what is done there is finished. */
export async function unloadWhatsAppPage(): Promise<void> {
  await currentUse;
  unloadPage();
}

/** Keeps the page there until something was done and told to who asked for it. */
export async function usePage(work: () => Promise<void>): Promise<void> {
  clearTimeout(unloadTimer);
  const use = Promise.withResolvers<void>();
  currentUse = use.promise;
  try {
    await work();
  } finally {
    currentUse = undefined;
    unloadTimer = setTimeout(unloadPage, UNLOAD_AFTER_MS);
    use.resolve();
  }
}

/** Has the page ready out of sight, or says why it is not. */
async function openHiddenPage(): Promise<Electron.BrowserWindow | string> {
  if (hiddenPage === undefined || hiddenPage.isDestroyed()) {
    hiddenPage = createPageWindow(false);
    hiddenPage.webContents.loadURL(PAGE_URL).catch(() => undefined);
  }
  const win = hiddenPage;
  const state = await lookUntil(async () => {
    const seen = await readState(win);
    return seen === "loading" ? undefined : seen;
  }, LOAD_MS);
  if (state === "linked") return win;
  unloadPage();
  if (state === undefined) return "whatsapp_page_not_loaded";
  NodeFS.rmSync(linkedMark(), { force: true });
  return "whatsapp_page_signed_out";
}

/** Forgets the phone that was linked, so that Settings offers to link another one. */
async function forgetLinkedPhone(): Promise<void> {
  unloadPage();
  await openPageSession().clearStorageData();
  NodeFS.rmSync(linkedMark(), { force: true });
}

async function doTask(task: PageTask): Promise<WindowAnswer> {
  const page = await openHiddenPage();
  if (typeof page === "string") return { reason: page, mayBeSent: false };
  const answer = await doOnWhatsAppPage(page.webContents, task);
  if (answer.reason === "whatsapp_page_other_number") {
    await forgetLinkedPhone().catch(() => undefined);
  }
  return answer;
}

/** Does something in WhatsApp without showing anything, and lets go of a page that got stuck. */
export async function runWhatsAppPageTask(task: PageTask): Promise<WindowAnswer> {
  const late = Promise.withResolvers<WindowAnswer>();
  const timer = setTimeout(() => {
    unloadPage();
    late.resolve({ reason: "whatsapp_no_answer", mayBeSent: true });
  }, TASK_WITHIN_MS);
  try {
    return await Promise.race([doTask(task), late.promise]);
  } finally {
    clearTimeout(timer);
  }
}

/** Shows the page for the person to scan its code with their phone, and tells whether they did. */
export async function linkWhatsAppPage(): Promise<boolean> {
  unloadPage();
  const win = createPageWindow(true);
  win.webContents.loadURL(PAGE_URL).catch(() => undefined);
  const outcome = await lookUntil(async () => {
    if (win.isDestroyed()) return "closed";
    return (await readState(win)) === "linked" ? "linked" : undefined;
  }, LINK_WITHIN_MS);
  if (!win.isDestroyed()) win.destroy();
  if (outcome !== "linked") return false;
  NodeFS.writeFileSync(linkedMark(), "", { mode: 0o600 });
  return true;
}
