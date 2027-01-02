import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxBefore, InboxTriageResult, MailAccessNews } from "@airdust/contracts";

import { endTold } from "../../window/headerNotices.ts";
import { showFailure, showFailureNotice } from "../../window/notices.ts";
import type { WorkspaceActionContext } from "../../workspace/workspaceActions.ts";
import type { InboxItem } from "../../workspace/workspaceTypes.ts";
import { isFlaggedChat, isKeptByFlag } from "./inboxItems.ts";
import { changeMark, readMarkedItem } from "./inboxMarks.ts";
import type { LeavesTo } from "./list/useListedItems.ts";
import { forgetMovesOf, noteMove } from "./undoMoves.ts";

/** One way of moving an inbox item out of its list. */
export interface InboxMove {
  readonly method:
    | "inbox.settle"
    | "inbox.archive"
    | "inbox.delete"
    | "inbox.snooze"
    | "inbox.moveToFolder";
  readonly params?: Record<string, unknown> | undefined;
  /** Ends what its own row or its chat says about it, for once it is back. */
  readonly endOwnWords?: (() => void) | undefined;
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
  forgetMovesOf(options.id);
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

/** Reads how an item was before a move, from the answer to it. A failed move has no such thing. */
async function readBefore(result: Promise<InboxTriageResult>): Promise<InboxBefore | undefined> {
  const { before } = await result.catch(() => ({ before: undefined }));
  return before;
}

/** Moves an item, and remembers how it was so that the move can be undone. */
function callMove(
  ctx: WorkspaceActionContext,
  id: string,
  move: Omit<InboxMove, "method"> & {
    readonly method: InboxMove["method"] | "inbox.undo";
    readonly reopen?: (() => void) | undefined;
  },
): Promise<InboxTriageResult> {
  const { method, params, reopen, endOwnWords } = move;
  const item = ctx.findItem(id);
  const name = item?.kind === "channel" ? item.title : (item?.sender ?? "");
  const result = callDaemonRpc<InboxTriageResult>(method, { ...params, id });
  const before = readBefore(result);
  noteMove({ id, name, method, before, reopen, endOwnWords }, ctx.refreshSnapshot);
  return result;
}

/** Moves a settled, archived or snoozed item back to New. In a list of those the next one opens. */
export async function restoreInboxItem(ctx: WorkspaceActionContext, id: string): Promise<void> {
  const leaving = ctx.leavesWhenRestored(id) ? ctx.leaveList(id, "elsewhere") : undefined;
  try {
    await callMove(ctx, id, { method: "inbox.undo", reopen: leaving?.putBack });
    await ctx.whenSnapshotCurrent();
    leaving?.finish();
  } catch (err) {
    leaving?.putBack();
    showFailure(err, "That could not be moved");
  }
}

/** Settles what its flag keeps in its place: only its unread look goes, and what is open stays. */
async function settleInPlace(ctx: WorkspaceActionContext, item: InboxItem): Promise<void> {
  const settled = callMove(ctx, item.id, { method: "inbox.settle" })
    .then(() => ctx.refreshSnapshot())
    .then(
      () => true,
      (err: unknown) => {
        showFailure(err, "That could not be done");
        return false;
      },
    );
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
    const { mail } = await callMove(ctx, id, { ...move, reopen: leaving.putBack });
    if (mail === "blocked") {
      tellMailAccess("denied");
    }
    await ctx.whenSnapshotCurrent();
    leaving.finish();
    return true;
  } catch (err) {
    leaving.putBack();
    showFailure(err, "That could not be done");
    return false;
  }
}

function findMarkedItem(ctx: WorkspaceActionContext, id: string): InboxItem | undefined {
  const item = ctx.findItem(id);
  return item === undefined || item === null ? undefined : readMarkedItem(item);
}

/** Settles an item. Flagged mail and invitations stay where they are, and a flagged chat as it is. */
export async function settleInboxItem(ctx: WorkspaceActionContext, id: string): Promise<void> {
  const item = findMarkedItem(ctx, id);
  if (item !== undefined && isFlaggedChat(item)) return;
  if (item !== undefined && isKeptByFlag(item)) await settleInPlace(ctx, item);
  else await moveInboxItem(ctx, id, { method: "inbox.settle" });
}

/** Archives an item, unless it is a flagged chat. */
export async function archiveInboxItem(ctx: WorkspaceActionContext, id: string): Promise<void> {
  const item = findMarkedItem(ctx, id);
  if (item !== undefined && isFlaggedChat(item)) return;
  await moveInboxItem(ctx, id, { method: "inbox.archive" });
}
