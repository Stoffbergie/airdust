import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxTriageResult, MailAccessNews } from "@airdust/contracts";

import { endTold } from "../../window/headerNotices.ts";
import { showFailure, showFailureNotice } from "../../window/notices.ts";
import { runRpcAndTell } from "../../workspace/workspaceActionHelpers.ts";
import type { WorkspaceActionContext } from "../../workspace/workspaceActions.ts";
import type { InboxItem } from "../../workspace/workspaceTypes.ts";
import { isKeptByFlag } from "./inboxItems.ts";
import { changeMark, readMarkedItem } from "./inboxMarks.ts";
import type { LeavesTo } from "./list/useListedItems.ts";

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

const MAIL_ACCESS_NOTICE = "mail-access";

/** Says that macOS keeps Airdust from moving mail and where to allow it, until it is allowed. */
export function tellMailAccess(news: MailAccessNews): void {
  if (news === "allowed") {
    endTold(MAIL_ACCESS_NOTICE);
    return;
  }
  const notice = {
    text: "Airdust may not change Apple Mail. Allow it in System Settings, under Automation",
    settings: "automation",
  } as const;
  showFailureNotice(notice, MAIL_ACCESS_NOTICE, { outlivesWindow: true });
}

/**
 * Puts an inbox item back in the inbox and opens it unless the user has opened something else by
 * then. Nothing happens when the item has moved again since. Returns whether it went through.
 */
export async function undoInboxMove(
  ctx: WorkspaceActionContext,
  options: {
    readonly id: string;
    readonly outboxId?: string | undefined;
  },
): Promise<boolean> {
  const hasOpenedOther = ctx.watchOpenings();
  try {
    await callDaemonRpc("inbox.undo", {
      id: options.id,
      outboxId: options.outboxId,
    });
    await ctx.refreshSnapshot();
    if (hasOpenedOther()) return true;
    ctx.setInspectedHistoryId(options.id);
    ctx.setSelectedInboxId(options.id);
    return true;
  } catch (err) {
    showFailure(err, "Undo failed");
    return false;
  }
}

/** Moves a settled, archived or snoozed item back to the inbox and opens the next one. */
export async function restoreInboxItem(ctx: WorkspaceActionContext, id: string): Promise<void> {
  const leaving = ctx.leaveList(id, "elsewhere");
  try {
    await callDaemonRpc("inbox.undo", { id });
    await ctx.refreshSnapshot();
    leaving.finish();
  } catch (err) {
    leaving.putBack();
    showFailure(err, "That could not be moved");
  }
}

/** Puts away what its flag keeps in its place: only its unread look goes, and what is open stays. */
async function putAwayInPlace(
  ctx: WorkspaceActionContext,
  item: InboxItem,
  method: "inbox.settle" | "inbox.archive",
): Promise<void> {
  const settled = runRpcAndTell(ctx, {
    method,
    failure: "That could not be done",
    params: { id: item.id },
  });
  if (!readMarkedItem(item).unread) return;
  await changeMark(item, { name: "unread", isOn: false }, () => settled);
}

const LEAVES_TO: Readonly<Partial<Record<InboxMove["method"], LeavesTo>>> = {
  "inbox.settle": "settled",
  "inbox.archive": "archived",
};

/** Moves an inbox item. Returns whether it moved. */
export async function moveInboxItem(
  ctx: WorkspaceActionContext,
  id: string,
  move: InboxMove,
): Promise<boolean> {
  const leaving = ctx.leaveList(id, LEAVES_TO[move.method] ?? "elsewhere");
  try {
    const { mail } = await callDaemonRpc<InboxTriageResult>(move.method, { ...move.params, id });
    if (mail === "blocked") {
      tellMailAccess("denied");
    }
    await ctx.refreshSnapshot();
    leaving.finish();
    return true;
  } catch (err) {
    leaving.putBack();
    showFailure(err, "That could not be done");
    return false;
  }
}

/** Settles an item, which leaves one that is kept by its flag where it is. */
export async function settleInboxItem(ctx: WorkspaceActionContext, id: string): Promise<void> {
  const item = ctx.findItem(id);
  const isKept = item !== undefined && item !== null && isKeptByFlag(readMarkedItem(item));
  if (isKept) await putAwayInPlace(ctx, item, "inbox.settle");
  else await moveInboxItem(ctx, id, { method: "inbox.settle" });
}

/** Archives an item. A flagged chat stays where it is until its flag is taken off. */
export async function archiveInboxItem(ctx: WorkspaceActionContext, id: string): Promise<void> {
  const item = ctx.findItem(id);
  const isKept = item?.kind === "channel" && isKeptByFlag(readMarkedItem(item));
  if (isKept) await putAwayInPlace(ctx, item, "inbox.archive");
  else await moveInboxItem(ctx, id, { method: "inbox.archive" });
}
