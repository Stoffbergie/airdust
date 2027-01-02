import type {
  InboxBefore,
  InboxPlace,
  InboxTriageResult,
  InboxTriageState,
} from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import type { DaemonRpcContext } from "../../server/DaemonRpcHandlers.ts";
import { applyInboxUndo, optStr, str } from "../../server/rpcHelpers.ts";
import { sqlGet } from "../../store/queryRows.ts";
import { withdrawApprovedDraft } from "../agents/store/drafts/draftApprovals.ts";
import { getMailApp, listMacApps } from "../appModules.ts";
import { runInBackground } from "../chat/chatReadRpcHandlers.ts";
import { noteChatInboxMark } from "../chat/list/chatContainerMeta.ts";
import {
  forgetOwedReadOfRow,
  markRowReadAtProvider,
  oweReadOfPutAwayRow,
} from "../chat/reading/chatOwedReads.ts";
import { markPassedMessageRead } from "../chat/reading/chatReadMarks.ts";
import type { MailTargetFolder } from "../mailApp.ts";
import {
  isFlaggedChat,
  setInboxItemState,
  setInboxItemUnread,
  toggleInboxItemFlag,
} from "./store/InboxMutations.ts";
import { queryHoverPeek } from "./store/InboxPeekQuery.ts";
import { querySnoozePresets } from "./store/SnoozePresetsQuery.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const MAIL_MOVE_BY_STATE: Readonly<Record<string, "archive" | "trash" | undefined>> = {
  archived: "archive",
  deleted: "trash",
};

/** Has Apple Mail follow an item to where it is now, when that is somewhere Apple Mail knows. */
export function recordMailMove(
  ctx: DaemonRpcContext,
  id: string,
  state: InboxTriageState,
  folder?: MailTargetFolder,
): InboxTriageResult["mail"] {
  if (folder !== undefined) return ctx.mailTriage?.record(id, { action: "folder", folder });
  const action = MAIL_MOVE_BY_STATE[state];
  return action === undefined ? undefined : ctx.mailTriage?.record(id, { action });
}

function cancelEarlierMove(ctx: DaemonRpcContext, id: string): void {
  if (ctx.mailTriage?.cancelMove(id) === false) {
    throw new KnownFailure("Apple Mail is already moving that message");
  }
}

export const ALREADY_MOVED = "Already moved in Apple Mail. Move it back there to see it here";

/** Takes back what Apple Mail was going to do with an item, for when it is brought back here. */
export function takeBackMailMove(ctx: DaemonRpcContext, id: string): void {
  if (ctx.mailTriage?.cancelMove(id) === false) throw new KnownFailure(ALREADY_MOVED);
}

/** An inbox item, and the message that was seen in it when it can have changed since. */
interface SeenItem {
  readonly id: string;
  readonly targetId?: string | undefined;
}

function hasMovedOn(ctx: DaemonRpcContext, { id, targetId }: SeenItem): boolean {
  if (targetId === undefined) return false;
  const row = sqlGet(
    ctx.store.db,
    `SELECT 1 FROM inbox_items WHERE id = ? AND (target_id != ? OR state != 'open')`,
    id,
    targetId,
  );
  return row !== undefined;
}

function markSeenRead(ctx: DaemonRpcContext, { id, targetId }: SeenItem): boolean {
  if (targetId === undefined) return false;
  return markPassedMessageRead(ctx.store, { inboxId: id, itemId: targetId });
}

function describeMove(
  ctx: DaemonRpcContext,
  before: InboxBefore,
  mail: InboxTriageResult["mail"],
): InboxTriageResult {
  const isMoved = mail === "queued" || mail === "blocked";
  const mailMoveId = isMoved ? ctx.mailTriage?.readMoveId(before.id) : undefined;
  return { ok: true, before: { ...before, mailMoveId }, mail };
}

function moveInboxItem(ctx: DaemonRpcContext, place: InboxPlace & SeenItem): InboxTriageResult {
  const result = ctx.store.transaction((): InboxTriageResult => {
    if (hasMovedOn(ctx, place)) {
      markSeenRead(ctx, place);
      return { ok: true };
    }
    if (place.state !== "deleted" && isFlaggedChat(ctx.store, place.id)) return { ok: true };
    cancelEarlierMove(ctx, place.id);
    if (place.state === "deleted") withdrawApprovedDraft(ctx.store, place.id);
    const before = setInboxItemState(ctx.store, place);
    if (before === undefined) throw new KnownFailure("That item is no longer in Airdust");
    const mail = recordMailMove(ctx, place.id, place.state);
    if (mail === "local") getMailApp().filing.dropWaitingMove(ctx.store, place.id);
    if (place.state !== "snoozed") oweReadOfPutAwayRow(ctx.store, place.id);
    return describeMove(ctx, before, mail);
  });
  ctx.onMutate();
  return result;
}

/** Archives an item in Airdust and has Apple Mail put its messages in the folder. */
function moveToFolder(
  ctx: DaemonRpcContext,
  id: string,
  folder: MailTargetFolder,
): InboxTriageResult {
  const result = ctx.store.transaction((): InboxTriageResult => {
    cancelEarlierMove(ctx, id);
    const before = setInboxItemState(ctx.store, { id, state: "archived" });
    if (before === undefined) throw new KnownFailure("That item is no longer in Airdust");
    const mail = ctx.mailTriage?.record(id, { action: "folder", folder });
    if (mail === undefined || mail === "local") {
      throw new KnownFailure("That mail is no longer in the inbox of Apple Mail");
    }
    return describeMove(ctx, before, mail);
  });
  ctx.onMutate();
  return result;
}

/**
 * Marks the draft read that the row of a chat stands for in the window. That row gets a new version
 * too, so the window stops holding on to its own mark.
 */
function readDraftOfChat({ store }: DaemonRpcContext, chatInboxId: string, draftId: string) {
  if (!setInboxItemUnread(store, draftId, false)) return false;
  store.db.prepare(`UPDATE inbox_items SET rev = rev + 1 WHERE id = ?`).run(chatInboxId);
  return true;
}

export function markInboxItem(
  ctx: DaemonRpcContext,
  {
    unread,
    draftId,
    ...item
  }: SeenItem & {
    readonly unread: boolean;
    readonly draftId?: string | undefined;
  },
): { readonly ok: true } {
  const { id } = item;
  if (hasMovedOn(ctx, item)) {
    if (!unread && markSeenRead(ctx, item)) ctx.onMutate();
    return { ok: true };
  }
  const changed = ctx.store.transaction(() => {
    const hasReadDraft = draftId !== undefined && readDraftOfChat(ctx, id, draftId);
    if (!setInboxItemUnread(ctx.store, id, unread)) return hasReadDraft;
    noteChatInboxMark(ctx.store, id, unread);
    if (unread) forgetOwedReadOfRow(ctx.store, id);
    ctx.mailTriage?.record(id, { action: unread ? "markUnread" : "markRead" });
    return true;
  });
  if (changed) ctx.onMutate();
  if (changed && !unread) runInBackground(markRowReadAtProvider(ctx.store, id, ctx.onMutate));
  return { ok: true };
}

/** Inbox triage RPCs: every way an inbox item moves, is marked, or is brought back. */
export const INBOX_TRIAGE_RPC_HANDLERS: Record<string, RpcHandler> = {
  "inbox.listSnoozePresets": (ctx) =>
    querySnoozePresets(ctx.store.db, {
      nowMs: ctx.nowMs(),
      useUtc: ctx.mode === "local-fixtures",
    }),
  "inbox.hoverPeek": (ctx, p) =>
    queryHoverPeek(ctx.store.db, str(p, "id"), {
      nowMs: ctx.nowMs(),
      useUtc: ctx.mode === "local-fixtures",
    }) ?? null,
  "inbox.settle": (ctx, p) =>
    moveInboxItem(ctx, { id: str(p, "id"), targetId: optStr(p, "targetId"), state: "settled" }),
  "inbox.archive": (ctx, p) => moveInboxItem(ctx, { id: str(p, "id"), state: "archived" }),
  "inbox.delete": (ctx, p) => moveInboxItem(ctx, { id: str(p, "id"), state: "deleted" }),
  "inbox.snooze": (ctx, p) => {
    const wakeAt = p["wakeAt"];
    if (typeof wakeAt !== "number" || !Number.isFinite(wakeAt)) {
      throw new KnownFailure("Choose when it should come back");
    }
    if (wakeAt <= ctx.nowMs()) throw new KnownFailure("That time has passed. Choose a later one");
    return moveInboxItem(ctx, {
      id: str(p, "id"),
      state: "snoozed",
      snoozeLabel: optStr(p, "label"),
      snoozedUntil: wakeAt,
    });
  },
  "inbox.moveToFolder": (ctx, p) =>
    moveToFolder(ctx, str(p, "id"), getMailApp().filing.requireTargetFolder(ctx, p)),
  "inbox.takeRefusedMoves": (ctx) => getMailApp().filing.takeRefusedMoves(ctx.store),
  "inbox.takeMailAccess": (ctx) => ctx.mailTriage?.takeAccessNews() ?? null,
  "inbox.markRead": (ctx, p) =>
    markInboxItem(ctx, {
      id: str(p, "id"),
      targetId: optStr(p, "targetId"),
      unread: false,
      draftId: optStr(p, "draftId"),
    }),
  "inbox.markUnread": (ctx, p) => markInboxItem(ctx, { id: str(p, "id"), unread: true }),
  "inbox.flag": (ctx, p) => {
    const id = str(p, "id");
    ctx.store.transaction(() => {
      toggleInboxItemFlag(ctx.store, id);
      const row = sqlGet<{ readonly flagged: number }>(
        ctx.store.db,
        `SELECT flagged FROM inbox_items WHERE id = ?`,
        id,
      );
      if (row === undefined) throw new KnownFailure("That item is no longer in Airdust");
      ctx.mailTriage?.record(id, { action: row.flagged === 1 ? "flag" : "unflag" });
    });
    for (const { refreshInboxRow } of listMacApps()) refreshInboxRow?.(ctx.store, id);
    ctx.onMutate();
    return { ok: true };
  },
  "inbox.undo": (ctx, p): InboxTriageResult => {
    const id = str(p, "id");
    const before = ctx.store.transaction(() => {
      const mailFolder = ctx.mailTriage?.readWaitingFolder(id);
      takeBackMailMove(ctx, id);
      const wasAt = applyInboxUndo(ctx.store, p, ctx.nowMs(), setInboxItemState);
      forgetOwedReadOfRow(ctx.store, id);
      return wasAt && { ...wasAt, mailFolder };
    });
    ctx.notifier?.ignore(id);
    ctx.onMutate();
    return { ok: true, before };
  },
};
