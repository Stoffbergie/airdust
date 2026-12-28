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
};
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
    void look();
  });
}

async function look(): Promise<void> {
  try {
    const view = await callDaemonRpc<WhatsAppSendingView>("whatsapp.readSending", {});
    const { isAdding, isAwaited, hasFailed } = sending;
    const isMissing = !view.hasShortcut;
    change({
      view,
      isAdding: isAdding && isMissing,
      isAwaited: isAwaited && isMissing,
      hasFailed: hasFailed && isMissing,
    });
  } catch {
    change({ isAdding: false });
    lookOnceBack();
  }
}

/** Whether a text for this account has to stay in its box, until sending with WhatsApp is set up. */
export function needsWhatsAppSetup(accountId: string | undefined): boolean {
  return isWhatsApp(accountId) && sending.view?.hasShortcut === false;
}

/** Finds that out for an account whose chats were not opened yet. */
export async function checkWhatsAppSetup(accountId: string | undefined): Promise<boolean> {
  if (isWhatsApp(accountId)) await look();
  return needsWhatsAppSetup(accountId);
}

/** Somebody who comes back without the shortcut can ask for it again. */
async function lookOnReturn(): Promise<void> {
  await look();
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

/** Whether messages can go out with WhatsApp from this Mac, looked at again while that is set up. */
export function useWhatsAppSending(): WhatsAppSending {
  const current = useSyncExternalStore(subscribe, () => sending);
  const { isAwaited } = current;
  useEffect(() => {
    const onReturn = () => void lookOnReturn();
    void look();
    window.addEventListener("focus", onReturn);
    return () => window.removeEventListener("focus", onReturn);
  }, []);
  useEffect(() => {
    if (!isAwaited) return;
    const timer = window.setInterval(() => void look(), LOOK_AGAIN_MS);
    return () => window.clearInterval(timer);
  }, [isAwaited]);
  return current;
}
