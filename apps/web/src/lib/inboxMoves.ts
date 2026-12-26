// @effect-diagnostics globalDate:off
import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxTriageResult, InboxUndo } from "@airdust/contracts";
import { formatClock, formatDayLabel } from "@airdust/shared/inboxTime";

import { toastRpcError } from "./workspaceActionHelpers.ts";
import type { WorkspaceActionContext } from "./workspaceActions.ts";

const UNDO_TOAST_MS = 8_000;

/** One way of moving an inbox item out of its list, with the text shown once it has happened. */
export interface InboxMove {
  readonly method:
    | "inbox.settle"
    | "inbox.archive"
    | "inbox.delete"
    | "inbox.snooze"
    | "inbox.moveToFolder";
  readonly doneText: string;
  readonly params?: Record<string, unknown> | undefined;
}

/**
 * Says when a snoozed item comes back: `14:00`, `tomorrow 09:00`, or `Thu 8 Jan 15:30`. Sample data
 * stands still at `fixedNowMs`.
 */
export function describeWakeTime(wakeAt: number, fixedNowMs: number | undefined): string {
  const useUtc = fixedNowMs !== undefined;
  const day = formatDayLabel(wakeAt, fixedNowMs ?? Date.now(), useUtc);
  const time = formatClock(wakeAt, useUtc);
  if (day === "Today") return time;
  return `${day === "Tomorrow" ? "tomorrow" : day} ${time}`;
}

function describeMove(doneText: string, mail: InboxTriageResult["mail"]): string {
  if (mail === "local") return `${doneText} in Airdust only`;
  if (mail === "blocked") return `${doneText} in Airdust. macOS is blocking changes to Apple Mail`;
  return doneText;
}

/**
 * Puts an inbox item back where it was, or in the inbox when the `undo` of its move is not given,
 * and opens it unless the user has opened something else by then. Nothing happens when the item has
 * moved again since.
 */
export async function undoInboxMove(
  ctx: WorkspaceActionContext,
  options: {
    readonly id: string;
    readonly outboxId?: string | undefined;
    readonly undo?: InboxUndo | undefined;
  },
): Promise<void> {
  const hasOpenedOther = ctx.watchOpenings();
  try {
    await callDaemonRpc("inbox.undo", {
      id: options.id,
      outboxId: options.outboxId,
      ...options.undo,
    });
    await ctx.refreshSnapshot();
    if (hasOpenedOther()) return;
    ctx.setInspectedHistoryId(options.id);
    ctx.setSelectedInboxId(options.id);
  } catch (err) {
    toastRpcError(err, "Undo failed");
  }
}

/** Moves a settled, archived or snoozed item back to the inbox and opens the next one. */
export async function restoreInboxItem(ctx: WorkspaceActionContext, id: string): Promise<void> {
  const leaving = ctx.leaveList(id);
  try {
    await callDaemonRpc("inbox.undo", { id });
    await ctx.refreshSnapshot();
    leaving.finish();
  } catch (err) {
    leaving.putBack();
    toastRpcError(err, "That could not be moved");
  }
}

/** Moves an inbox item and offers an undo for as long as Apple Mail is being held back. */
export async function moveInboxItem(
  ctx: WorkspaceActionContext,
  id: string,
  move: InboxMove,
): Promise<void> {
  const leaving = ctx.leaveList(id);
  try {
    const result = await callDaemonRpc<InboxTriageResult>(move.method, { ...move.params, id });
    toast(describeMove(move.doneText, result.mail), {
      duration: UNDO_TOAST_MS,
      action: {
        label: "Undo",
        onAction: () => {
          void undoInboxMove(ctx, { id, undo: result.undo });
        },
      },
    });
    await ctx.refreshSnapshot();
    leaving.finish();
  } catch (err) {
    leaving.putBack();
    toastRpcError(err, "That could not be done");
  }
}
