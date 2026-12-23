// @effect-diagnostics globalDate:off
import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxPlace, InboxTriageResult, InboxTriageState } from "@airdust/contracts";
import { formatClock, formatDayLabel } from "@airdust/shared/inboxTime";

import { toastRpcError } from "./workspaceActionHelpers.ts";
import type { WorkspaceActionContext } from "./workspaceActions.ts";

const UNDO_TOAST_MS = 8_000;

/** One way of moving an inbox item out of its list, with the text shown once it has happened. */
export interface InboxMove {
  readonly method: "inbox.settle" | "inbox.archive" | "inbox.delete" | "inbox.snooze";
  readonly doneText: string;
  readonly params?: Record<string, unknown> | undefined;
}

/** Says when a snoozed item comes back: `14:00`, `tomorrow 09:00`, or `Thu 8 Jan 15:30`. */
export function describeWakeTime(wakeAt: number): string {
  const day = formatDayLabel(wakeAt, Date.now());
  if (day === "Today") return formatClock(wakeAt);
  return `${day === "Tomorrow" ? "tomorrow" : day} ${formatClock(wakeAt)}`;
}

function describeMove(doneText: string, mail: InboxTriageResult["mail"]): string {
  if (mail === "local") return `${doneText} in Airdust only`;
  if (mail === "blocked") return `${doneText} in Airdust. macOS is blocking changes to Apple Mail`;
  return doneText;
}

/**
 * Puts an inbox item back where it was, or in the inbox when no earlier place is given. Nothing
 * happens when the item is no longer in the `expected` state.
 */
export async function undoInboxMove(
  ctx: Pick<WorkspaceActionContext, "refreshSnapshot">,
  options: {
    readonly id: string;
    readonly outboxId?: string | undefined;
    readonly restore?: InboxPlace | undefined;
    readonly expected?: InboxTriageState | undefined;
  },
): Promise<void> {
  try {
    await callDaemonRpc("inbox.undo", { ...options });
    await ctx.refreshSnapshot();
  } catch (err) {
    toastRpcError(err, "Undo failed");
  }
}

/** Moves an inbox item and offers an undo for as long as Apple Mail is being held back. */
export async function moveInboxItem(
  ctx: WorkspaceActionContext,
  id: string,
  move: InboxMove,
): Promise<boolean> {
  try {
    const result = await callDaemonRpc<InboxTriageResult>(move.method, { ...move.params, id });
    toast(describeMove(move.doneText, result.mail), {
      duration: UNDO_TOAST_MS,
      action: {
        label: "Undo",
        onAction: () => {
          void undoInboxMove(ctx, { id, restore: result.previous, expected: result.state });
        },
      },
    });
    await ctx.refreshSnapshot();
    return true;
  } catch (err) {
    toastRpcError(err, "That could not be done");
    return false;
  }
}
