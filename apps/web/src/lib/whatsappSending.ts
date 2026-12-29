import { useEffect, useSyncExternalStore } from "react";

import { callDaemonRpc, followDaemonRevisions } from "@airdust/client-runtime/daemonClient";
import type { WhatsAppSendingView } from "@airdust/contracts";

const LOOK_AGAIN_MS = 1500;
const ADD_WITHIN_MS = 2 * 60_000;

interface WhatsAppSending {
  /** Unknown until this Mac was looked at once. */
  readonly view: WhatsAppSendingView | undefined;
  /** Shortcuts is open with the shortcut, for the person to add it. */
  readonly isAdding: boolean;
  /** It may still appear, also after the person came back without it. */
  readonly isAwaited: boolean;
  /** The shortcut could not be made the last time. */
  readonly hasFailed: boolean;
  /** What came of asking macOS for the window of WhatsApp the last time, when not access. */
  readonly windowProblem: "refused" | "failed" | undefined;
}

/** Whether a text can go out from this Mac to a chat that is there already. */
export function maySendTexts(
  { hasShortcut, isLinked }: WhatsAppSendingView,
  isFirst = false,
): boolean {
  return hasShortcut || (isLinked && !isFirst);
}

/** Whether messages of an account go out with WhatsApp. */
export function isWhatsApp(accountId: string | undefined): boolean {
  return accountId?.startsWith("whatsapp:") === true;
}

let sending: WhatsAppSending = {
  view: undefined,
  isAdding: false,
  isAwaited: false,
  hasFailed: false,
  windowProblem: undefined,
};
let latestLook = 0;
let shownLook = 0;
let giveUpTimer: number | undefined;
let stopWaiting: (() => void) | undefined;
const listeners = new Set<() => void>();

function change(next: Partial<WhatsAppSending>): void {
  sending = { ...sending, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Looks again once the background service answers something. */
function lookOnceBack(): void {
  stopWaiting?.();
  stopWaiting = followDaemonRevisions(() => {
    stopWaiting?.();
    stopWaiting = undefined;
    void lookAtWhatsAppSetup();
  });
}

/** Looks at what is set up on this Mac to send with WhatsApp. */
export async function lookAtWhatsAppSetup(): Promise<void> {
  latestLook += 1;
  const thisLook = latestLook;
  try {
    const view = await callDaemonRpc<WhatsAppSendingView>("whatsapp.readSending", {});
    if (thisLook < shownLook) return;
    shownLook = thisLook;
    const { isAdding, isAwaited, hasFailed, windowProblem } = sending;
    const isMissing = !view.hasShortcut;
    change({
      view,
      isAdding: isAdding && isMissing,
      isAwaited: isAwaited && isMissing,
      hasFailed: hasFailed && isMissing,
      windowProblem: view.hasWindowAccess ? undefined : windowProblem,
    });
  } catch {
    change({ isAdding: false });
    lookOnceBack();
  }
}

/** Shows at once that WhatsApp was linked, before the page tells the daemon that it is there. */
export async function noteWhatsAppLinked(): Promise<void> {
  if (sending.view === undefined) await lookAtWhatsAppSetup();
  if (sending.view === undefined) return;
  latestLook += 1;
  shownLook = latestLook;
  change({ view: { ...sending.view, isLinked: true, mayUseWindow: true } });
}

/** What a message is made of, as far as that decides what has to be set up for it. */
export interface WhatsAppMessageParts {
  readonly hasText: boolean;
  readonly hasFiles: boolean;
  readonly isAnswer: boolean;
  /** Whether nothing was written in the chat yet, which only the shortcut can begin. */
  readonly isFirst: boolean;
}

/**
 * What a message for this account waits for, so that it has to stay in its box until then. Files
 * and answers also wait for the first look at this Mac.
 */
export function findMissingWhatsAppSetup(
  accountId: string | undefined,
  { hasText, hasFiles, isAnswer, isFirst }: WhatsAppMessageParts,
): "shortcut" | "window" | "look" | undefined {
  const { view } = sending;
  if (!isWhatsApp(accountId)) return undefined;
  const needsWindow = hasFiles || isAnswer;
  if (view === undefined) return needsWindow ? "look" : undefined;
  if (needsWindow && !view.mayUseWindow) return "window";
  return hasText && !isAnswer && !maySendTexts(view, isFirst) ? "shortcut" : undefined;
}

/** Finds out whether a text can go out from an account whose chats were not opened yet. */
export async function checkWhatsAppSetup(
  accountId: string | undefined,
  isFirst = false,
): Promise<boolean> {
  if (isWhatsApp(accountId)) await lookAtWhatsAppSetup();
  const text = { hasText: true, hasFiles: false, isAnswer: false, isFirst };
  return findMissingWhatsAppSetup(accountId, text) !== undefined;
}

/** Looks when a box opens only while something is missing, as each look starts two programs. */
async function lookForMissing(): Promise<void> {
  const { view } = sending;
  if (view === undefined || !maySendTexts(view) || !view.mayUseWindow) await lookAtWhatsAppSetup();
}

/**
 * Somebody who comes back may have taken the shortcut or the access away. The shortcut can be asked
 * for again then, and what is wrong with the access stays shown until it is there.
 */
async function lookOnReturn(): Promise<void> {
  await lookAtWhatsAppSetup();
  change({ isAdding: false });
}

/** Opens the shortcut that sends with WhatsApp in Shortcuts, where the person adds it. */
export async function addWhatsAppShortcut(): Promise<void> {
  change({ isAdding: true, isAwaited: true, hasFailed: false });
  window.clearTimeout(giveUpTimer);
  giveUpTimer = window.setTimeout(
    () => change({ isAdding: false, isAwaited: false }),
    ADD_WITHIN_MS,
  );
  try {
    await callDaemonRpc("whatsapp.offerShortcut", {});
  } catch {
    change({ isAdding: false, isAwaited: false, hasFailed: true });
  }
}

/**
 * Asks macOS to let Airdust use the window of WhatsApp, for what no shortcut can do: files, replies
 * with a quote, reactions and marking read.
 */
export async function allowWhatsAppWindow(): Promise<boolean> {
  change({ windowProblem: undefined });
  try {
    const { isAllowed } = await callDaemonRpc<{ readonly isAllowed: boolean }>(
      "whatsapp.askForWindow",
      {},
    );
    if (sending.view !== undefined) {
      latestLook += 1;
      shownLook = latestLook;
      const mayUseWindow = isAllowed || sending.view.mayUseWindow;
      change({ view: { ...sending.view, mayUseWindow, hasWindowAccess: isAllowed } });
    }
    if (!isAllowed) change({ windowProblem: "refused" });
    return isAllowed;
  } catch {
    change({ windowProblem: "failed" });
    return false;
  }
}

/** Does something with the window of WhatsApp, once that is allowed. */
export async function withWhatsAppWindow(run: () => void): Promise<void> {
  if (sending.view === undefined) await lookAtWhatsAppSetup();
  if (sending.view?.mayUseWindow === true || (await allowWhatsAppWindow())) run();
}

/**
 * Whether messages can go out with WhatsApp from this Mac, looked at again while that is set up, or
 * once more where somebody wants to check it.
 */
export function useWhatsAppSending({ isChecking = false } = {}): WhatsAppSending {
  const current = useSyncExternalStore(subscribe, () => sending);
  const { isAwaited } = current;
  useEffect(() => {
    const onReturn = () => void lookOnReturn();
    void (isChecking ? lookAtWhatsAppSetup() : lookForMissing());
    window.addEventListener("focus", onReturn);
    return () => window.removeEventListener("focus", onReturn);
  }, [isChecking]);
  useEffect(() => {
    if (!isAwaited) return;
    const timer = window.setInterval(() => void lookAtWhatsAppSetup(), LOOK_AGAIN_MS);
    return () => window.clearInterval(timer);
  }, [isAwaited]);
  return current;
}
