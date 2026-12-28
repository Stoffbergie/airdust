import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxTriageResult } from "@airdust/contracts";

import { toastRpcError } from "./workspaceActionHelpers.ts";
import type { WorkspaceActionContext } from "./workspaceActions.ts";

/** One way of moving an inbox item out of its list. */
export interface InboxMove {
  readonly method:
    | "inbox.settle"
    | "inbox.archive"
    | "inbox.delete"
    | "inbox.snooze"
    | "inbox.moveToFolder";
  readonly params?: Record<string, unknown> | undefined;
}

/**
 * Puts an inbox item back in the inbox and opens it unless the user has opened something else by
 * then. Nothing happens when the item has moved again since.
 */
export async function undoInboxMove(
  ctx: WorkspaceActionContext,
  options: {
    readonly id: string;
    readonly outboxId?: string | undefined;
  },
): Promise<void> {
  const hasOpenedOther = ctx.watchOpenings();
  try {
    await callDaemonRpc("inbox.undo", {
      id: options.id,
      outboxId: options.outboxId,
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

/** Moves an inbox item. Returns whether it moved. */
export async function moveInboxItem(
  ctx: WorkspaceActionContext,
  id: string,
  move: InboxMove,
): Promise<boolean> {
  const leaving = ctx.leaveList(id);
  try {
    const { mail } = await callDaemonRpc<InboxTriageResult>(move.method, { ...move.params, id });
    if (mail === "blocked") toast("macOS is blocking changes to Apple Mail");
    await ctx.refreshSnapshot();
    leaving.finish();
    return true;
  } catch (err) {
    leaving.putBack();
    toastRpcError(err, "That could not be done");
    return false;
  }
}
