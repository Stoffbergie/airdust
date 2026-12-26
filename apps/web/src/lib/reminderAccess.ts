import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import { toastRpcError } from "./workspaceActionHelpers.ts";

const ACCESS_TOAST_ID = "reminder-access-prompt";

interface ReminderAccessRequest {
  /** Whether the person allowed changes in Airdust, so that only macOS still has to ask. */
  readonly isAllowed: boolean;
  /** Groups compatible queued retries so clicking Allow never runs a hidden deletion or add. */
  readonly kind?: "add" | "remove";
  /** Asks the person to allow them. Returns whether they did. */
  readonly onAllowChanges: () => Promise<boolean>;
  readonly retry: () => Promise<void> | void;
}

interface DeferredPrompt {
  readonly question: string;
  readonly access: ReminderAccessRequest;
}

let isAllowingAccess = false;
let promptVersion = 0;
let pendingKind: "add" | "remove" | undefined;
let pendingRetries: Array<() => Promise<void> | void> = [];
let deferredPrompts: Array<DeferredPrompt> = [];

function resetPending(): void {
  pendingRetries = [];
  pendingKind = undefined;
  deferredPrompts = [];
}

async function drainRetries(): Promise<void> {
  const work = pendingRetries.shift();
  if (work === undefined) return;
  try {
    await work();
  } catch {
    void 0;
  }
  await drainRetries();
}

/** Offers to allow changes to Apple Reminders, and does what was asked once the person has. */
export function offerReminderAccess(question: string, access: ReminderAccessRequest): void {
  const nextKind = access.kind ?? "add";
  if (isAllowingAccess) {
    if (nextKind === "add" && pendingKind === "add") {
      pendingRetries.push(access.retry);
    } else {
      deferredPrompts.push({ question, access });
    }
    return;
  }
  pendingKind = nextKind;
  pendingRetries = [access.retry];
  const { isAllowed, onAllowChanges } = access;
  const version = ++promptVersion;
  let handled = false;
  const allow = async () => {
    if (handled || isAllowingAccess) return;
    handled = true;
    isAllowingAccess = true;
    let wasAllowed = false;
    try {
      if (!isAllowed && !(await onAllowChanges())) {
        resetPending();
        return;
      }
      wasAllowed = true;
      await callDaemonRpc("reminders.askForAccess", {});
      await drainRetries();
      pendingKind = undefined;
    } catch (err) {
      resetPending();
      toastRpcError(err, "Apple Reminders is still closed to Airdust");
    } finally {
      isAllowingAccess = false;
      const next = wasAllowed ? deferredPrompts.shift() : undefined;
      if (!wasAllowed) deferredPrompts = [];
      if (next !== undefined) offerReminderAccess(next.question, next.access);
    }
  };
  toast(question, {
    id: ACCESS_TOAST_ID,
    action: { label: "Allow", onAction: () => void allow() },
    onDismiss: () => {
      if (!isAllowingAccess && promptVersion === version) resetPending();
    },
  });
}
