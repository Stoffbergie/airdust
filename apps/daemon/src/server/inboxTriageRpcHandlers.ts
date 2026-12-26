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
  readWaitingFolder,
  readWaitingMoveAt,
  takeRefusedMailMoves,
} from "../store/MailWritebackQueue.ts";
import { sqlGet } from "../store/queryRows.ts";
import { querySnoozePresets } from "../store/SnoozePresetsQuery.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";
import { requireTargetFolder, resumeFolderMove } from "./mailFolderMove.ts";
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
  return action === undefined ? undefined : ctx.mailTriage?.record(id, { action });
}

/** Cancels a move Apple Mail was not given yet, and returns the folder it was for, if any. */
function cancelEarlierMove(ctx: DaemonRpcContext, id: string): MailTargetFolder | undefined {
  const folder = readWaitingFolder(ctx.store, id);
  if (ctx.mailTriage?.cancelMove(id) === false) {
    throw new Error("Apple Mail is already moving that message");
  }
  return folder;
}

function withFolder(place: InboxPlace, folder: MailTargetFolder | undefined): InboxPlace {
  if (folder === undefined || place.state !== "archived") return place;
  return { ...place, folder: { path: folder.path, isNew: folder.isNew } };
}

function moveInboxItem(
  ctx: DaemonRpcContext,
  place: InboxPlace & { readonly id: string },
): InboxTriageResult {
  const result = ctx.store.transaction(() => {
    const folder = cancelEarlierMove(ctx, place.id);
    if (place.state === "deleted") withdrawApprovedDraft(ctx.store, place.id);
    const previous = setInboxItemState(ctx.store, place);
    if (previous === undefined) throw new Error("That item is no longer in Airdust");
    const mail = recordMailMove(ctx, place.id, place.state);
    if (mail === "local") dropWaitingMailMove(ctx.store, place.id);
    const mailMoveAt = mail === undefined ? undefined : readWaitingMoveAt(ctx.store, place.id);
    const undo = { restore: withFolder(previous, folder), expected: place.state, mailMoveAt };
    return { ok: true, undo, mail } as const;
  });
  ctx.onMutate();
  return result;
}

/**
 * Refuses the undo of a move once its item has changed, and keeps that move from Apple Mail. A
 * later move that waits for Apple Mail is not touched.
 */
function refuseOutdatedUndo(ctx: DaemonRpcContext, p: Record<string, unknown>): void {
  const id = str(p, "id");
  const expected = optStr(p, "expected");
  if (expected === undefined) return;
  const current = sqlGet<{ readonly state: string }>(
    ctx.store.db,
    `SELECT state FROM local_triage_intent WHERE inbox_id = ?`,
    id,
  );
  const isMailMove = MAIL_MOVE_BY_STATE[expected] !== undefined;
  const waitingAt = isMailMove ? readWaitingMoveAt(ctx.store, id) : undefined;
  const isOwnMove = waitingAt === p["mailMoveAt"];
  if (current?.state === expected && (waitingAt === undefined || isOwnMove)) return;
  if (waitingAt !== undefined && isOwnMove) dropWaitingMailMove(ctx.store, id);
  throw new Error("That message has changed since, so it stays where it is");
}

/** Archives an item in Airdust and has Apple Mail put its messages in the folder. */
function moveToFolder(
  ctx: DaemonRpcContext,
  id: string,
  folder: MailTargetFolder,
): InboxTriageResult {
  const result = ctx.store.transaction(() => {
    const earlierFolder = cancelEarlierMove(ctx, id);
    const previous = setInboxItemState(ctx.store, { id, state: "archived" });
    if (previous === undefined) throw new Error("That item is no longer in Airdust");
    const mail = ctx.mailTriage?.record(id, { action: "folder", folder });
    if (mail === undefined || mail === "local") {
      throw new Error("That mail is no longer in the inbox of Apple Mail");
    }
    const restore = withFolder(previous, earlierFolder);
    const mailMoveAt = readWaitingMoveAt(ctx.store, id);
    return { ok: true, undo: { restore, expected: "archived", mailMoveAt }, mail } as const;
  });
  ctx.onMutate();
  return result;
}

function readExpectedArrivedAt(p: Record<string, unknown>): number | undefined {
  const value = p["expectedArrivedAt"];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function markInboxItem(
  ctx: DaemonRpcContext,
  id: string,
  unread: boolean,
  expectedArrivedAt?: number,
): { readonly ok: true; readonly changed: boolean; readonly arrivedAt?: number } {
  const result = ctx.store.transaction(() => {
    if (!setInboxItemUnread(ctx.store, id, unread, expectedArrivedAt)) {
      return { changed: false, arrivedAt: undefined };
    }
    noteChatInboxMark(ctx.store, id, unread);
    ctx.mailTriage?.record(id, { action: unread ? "markUnread" : "markRead" });
    const row = sqlGet<{ readonly arrived_at: number }>(
      ctx.store.db,
      `SELECT arrived_at FROM inbox_items WHERE id = ?`,
      id,
    );
    return { changed: true, arrivedAt: row?.arrived_at };
  });
  if (result.changed) ctx.onMutate();
  return result.arrivedAt === undefined
    ? { ok: true, changed: result.changed }
    : { ok: true, changed: result.changed, arrivedAt: result.arrivedAt };
}

/** Inbox triage RPCs: every way an inbox item moves, is marked, or is brought back. */
export const INBOX_TRIAGE_RPC_HANDLERS: Record<string, RpcHandler> = {
  "inbox.listSnoozePresets": (ctx) =>
    querySnoozePresets(ctx.store.db, {
      nowMs: ctx.nowMs(),
      useUtc: ctx.mode === "local-fixtures",
    }),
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
  "inbox.markRead": (ctx, p) => markInboxItem(ctx, str(p, "id"), false, readExpectedArrivedAt(p)),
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
      ctx.mailTriage?.record(id, { action: row.flagged === 1 ? "flag" : "unflag" });
    });
    refreshInboxRowOfReminder(ctx.store, id);
    ctx.onMutate();
    return { ok: true };
  },
  "inbox.undo": (ctx, p) => {
    const id = str(p, "id");
    refuseOutdatedUndo(ctx, p);
    ctx.store.transaction(() => {
      if (ctx.mailTriage?.cancelMove(id) === false) {
        throw new Error("Already moved in Apple Mail. Move it back there to see it here");
      }
      const place = applyInboxUndo(ctx.store, p, ctx.nowMs(), setInboxItemState);
      if (place.folder === undefined) recordMailMove(ctx, id, place.state);
      else resumeFolderMove(ctx, id, place.folder);
    });
    ctx.onMutate();
    return { ok: true };
  },
};
