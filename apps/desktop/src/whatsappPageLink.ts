// @effect-diagnostics globalDate:off nodeBuiltinImport:off
import * as NodeTimersPromises from "node:timers/promises";

import type * as Electron from "electron";

import { keepLinkedPage, openPageWindow, readPage, readPageState } from "./whatsappPage.ts";

const LOOK_INTERVAL_MS = 400;
const FIRST_CODE_WITHIN_MS = 30_000;
const SCAN_WITHIN_MS = 10 * 60_000;
const LINK_WITHIN_MS = 2 * 60_000;
/** Reads the code as a picture, and asks for a new one when WhatsApp stopped making them. */
const FIND_CODE = `(() => {
  const box = document.querySelector("[data-testid=link-device-qr-code]");
  const refresh = box?.querySelector("[data-testid=link_device_qr_expired_refresh_button]");
  refresh?.click();
  const code = refresh ? undefined : box?.querySelector("canvas")?.toDataURL();
  const isAsking = Boolean(document.querySelector("[data-testid=link_device_qr_phone_number_link]"));
  return { code, isAsking };
})()`;

interface CodeOnPage {
  readonly code?: string | undefined;
  /** Whether the page still waits for a phone. */
  readonly isAsking: boolean;
}

async function findCode(win: Electron.BrowserWindow): Promise<CodeOnPage> {
  const found = await readPage(win, FIND_CODE);
  return (found as CodeOnPage | undefined) ?? { isAsking: true };
}

let unscannedPage: Electron.BrowserWindow | undefined;
let linking: Promise<boolean> | undefined;
let showCode: (picture: string | undefined) => void = () => undefined;

/** Stops waiting for a phone. Once one scanned the code, linking goes on until it is done. */
export function stopLinkingWhatsAppPage(): void {
  if (unscannedPage === undefined) return;
  unscannedPage.destroy();
  unscannedPage = undefined;
  linking = undefined;
}

/** From here on, leaving the screen no longer ends this page. */
function stopHolding(win: Electron.BrowserWindow): void {
  if (unscannedPage === win) unscannedPage = undefined;
}

async function waitForPhone(win: Electron.BrowserWindow): Promise<boolean> {
  let shown: string | undefined;
  let scanUntil: number | undefined;
  let deadline = Date.now() + FIRST_CODE_WITHIN_MS;
  while (!win.isDestroyed() && Date.now() < deadline) {
    if (win.webContents.isLoadingMainFrame()) shown = undefined;
    if ((await readPageState(win)) === "linked") {
      stopHolding(win);
      keepLinkedPage(win);
      return true;
    }
    const { code, isAsking } = await findCode(win);
    if (code !== undefined && code !== shown) {
      scanUntil ??= Date.now() + SCAN_WITHIN_MS;
      deadline = scanUntil;
      unscannedPage = win;
      shown = code;
      showCode(code);
    }
    if (shown !== undefined && !isAsking && unscannedPage === win) {
      unscannedPage = undefined;
      deadline = Date.now() + LINK_WITHIN_MS;
      showCode(undefined);
    }
    await NodeTimersPromises.setTimeout(LOOK_INTERVAL_MS);
  }
  stopHolding(win);
  if (!win.isDestroyed()) win.destroy();
  return false;
}

/**
 * Links the page to the phone that scans its code, and tells whether that worked. Each new code is
 * shown as a picture, and nothing is shown any more once the code was scanned. Somebody who comes
 * back while a scanned code is still linking waits for that one.
 */
export function linkWhatsAppPage(
  showCodeNow: (picture: string | undefined) => void,
): Promise<boolean> {
  stopLinkingWhatsAppPage();
  showCode = showCodeNow;
  if (linking !== undefined) {
    showCode(undefined);
    return linking;
  }
  const win = openPageWindow();
  unscannedPage = win;
  const current = waitForPhone(win).finally(() => {
    if (linking === current) linking = undefined;
  });
  linking = current;
  return current;
}
