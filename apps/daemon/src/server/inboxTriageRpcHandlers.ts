import type { InboxPlace, InboxTriageResult, InboxTriageState } from "@airdust/contracts";

import { noteChatInboxMark } from "../adapters/chatContainerMeta.ts";
import { refreshInboxRowOfReminder } from "../adapters/reminders/reminderInboxSync.ts";
import { withdrawApprovedDraft } from "../store/draftApprovals.ts";
import {
  setInboxItemState,
  setInboxItemUnread,
  toggleInboxItemFlag,
} from "../store/InboxMutations.ts";
import {
  dropWaitingMailMove,
  type MailTargetFolder,
  takeRefusedMailMoves,
} from "../store/MailWritebackQueue.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { requireTargetFolder } from "./mailFolderMove.ts";
import { applyInboxUndo, optStr, str } from "./rpcHelpers.ts";

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const MAIL_MOVE_BY_STATE: Readonly<Record<string, "archive" | "trash" | undefined>> = {
  archived: "archive",
  deleted: "trash",
};

/** Has Apple Mail follow an item to where it is now, when that is somewhere Apple Mail knows. */
function recordMailMove(
  ctx: DaemonRpcContext,
  id: string,
  state: InboxTriageState,
): InboxTriageResult["mail"] {
  const action = MAIL_MOVE_BY_STATE[state];
  return action === undefined ? undefined : ctx.mailTriage?.record(id, action);
}

function moveInboxItem(
  ctx: DaemonRpcContext,
  place: InboxPlace & { readonly id: string },
): InboxTriageResult {
  const moved = ctx.store.transaction(() => {
    if (ctx.mailTriage?.cancelMove(place.id) === false) {
      throw new Error("Apple Mail is already moving that message");
    }
    if (place.state === "deleted") withdrawApprovedDraft(ctx.store, place.id);
    const previous = setInboxItemState(ctx.store, place);
    if (previous === undefined) throw new Error("That item is no longer in Airdust");
    const mail = recordMailMove(ctx, place.id, place.state);
    if (place.state === "archived" && mail === "local") {
      dropWaitingMailMove(ctx.store, place.id, "deleted");
    }
    return { previous, mail };
  });
  ctx.onMutate();
  return { ok: true, state: place.state, ...moved };
}

/** Refuses the undo of a move once its item has changed, and keeps that move from Apple Mail. */
function refuseOutdatedUndo(ctx: DaemonRpcContext, id: string, expected: string | undefined): void {
  if (expected === undefined) return;
  const current = sqlGet<{ readonly state: string }>(
    ctx.store.db,
    `SELECT state FROM local_triage_intent WHERE inbox_id = ?`,
    id,
  );
  if (current?.state === expected) return;
  if (expected === "archived" || expected === "deleted") {
    dropWaitingMailMove(ctx.store, id, expected);
  }
  throw new Error("That message has changed since, so it stays where it is");
}

/** Archives an item in Airdust and has Apple Mail put its messages in the folder. */
function moveToFolder(
  ctx: DaemonRpcContext,
  id: string,
  folder: MailTargetFolder,
): InboxTriageResult {
  const moved = ctx.store.transaction(() => {
    if (ctx.mailTriage?.cancelMove(id) === false) {
      throw new Error("Apple Mail is already moving that message");
    }
    const previous = setInboxItemState(ctx.store, { id, state: "archived" });
    if (previous === undefined) throw new Error("That item is no longer in Airdust");
    const mail = ctx.mailTriage?.record(id, "folder", folder);
    if (mail === undefined || mail === "local") {
      throw new Error("That mail is no longer in the inbox of Apple Mail");
    }
    return { previous, mail };
  });
  ctx.onMutate();
  return { ok: true, state: "archived", ...moved };
}

function markInboxItem(ctx: DaemonRpcContext, id: string, unread: boolean): { readonly ok: true } {
  const changed = ctx.store.transaction(() => {
    if (!setInboxItemUnread(ctx.store, id, unread)) return false;
    noteChatInboxMark(ctx.store, id, unread);
    ctx.mailTriage?.record(id, unread ? "markUnread" : "markRead");
    return true;
  });
  if (changed) ctx.onMutate();
  return { ok: true };
}

/** Inbox triage RPCs: every way an inbox item moves, is marked, or is brought back. */
export const INBOX_TRIAGE_RPC_HANDLERS: Record<string, RpcHandler> = {
  "inbox.settle": (ctx, p) => moveInboxItem(ctx, { id: str(p, "id"), state: "settled" }),
  "inbox.archive": (ctx, p) => moveInboxItem(ctx, { id: str(p, "id"), state: "archived" }),
  "inbox.delete": (ctx, p) => moveInboxItem(ctx, { id: str(p, "id"), state: "deleted" }),
  "inbox.snooze": (ctx, p) => {
    const wakeAt = p["wakeAt"];
    if (typeof wakeAt !== "number" || !Number.isFinite(wakeAt)) {
      throw new Error("Choose when it should come back");
    }
    if (wakeAt <= ctx.nowMs()) throw new Error("That time has passed. Choose a later one");
    return moveInboxItem(ctx, {
      id: str(p, "id"),
      state: "snoozed",
      snoozeLabel: optStr(p, "label"),
      snoozedUntil: wakeAt,
    });
  },
  "inbox.moveToFolder": (ctx, p) => moveToFolder(ctx, str(p, "id"), requireTargetFolder(ctx, p)),
  "inbox.takeRefusedMoves": (ctx) => takeRefusedMailMoves(ctx.store),
  "inbox.markRead": (ctx, p) => markInboxItem(ctx, str(p, "id"), false),
  "inbox.markUnread": (ctx, p) => markInboxItem(ctx, str(p, "id"), true),
  "inbox.flag": (ctx, p) => {
    const id = str(p, "id");
    ctx.store.transaction(() => {
      toggleInboxItemFlag(ctx.store, id);
      const row = sqlGet<{ readonly flagged: number }>(
        ctx.store.db,
        `SELECT flagged FROM inbox_items WHERE id = ?`,
        id,
      );
      if (row === undefined) throw new Error("That item is no longer in Airdust");
      ctx.mailTriage?.record(id, row.flagged === 1 ? "flag" : "unflag");
    });
    refreshInboxRowOfReminder(ctx.store, id);
    ctx.onMutate();
    return { ok: true };
  },
  "inbox.undo": (ctx, p) => {
    const id = str(p, "id");
    refuseOutdatedUndo(ctx, id, optStr(p, "expected"));
    ctx.store.transaction(() => {
      if (ctx.mailTriage?.cancelMove(id) === false) {
        throw new Error("Already moved in Apple Mail. Move it back there to see it here");
      }
      recordMailMove(ctx, id, applyInboxUndo(ctx.store, p, ctx.nowMs(), setInboxItemState));
    });
    ctx.onMutate();
    return { ok: true };
  },
};
