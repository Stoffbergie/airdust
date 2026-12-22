import type { EventKitWriteResult } from "../adapters/calendar/eventKitBridge.ts";
import type { CalendarWindow } from "../adapters/calendar/eventKitSync.ts";
import type { ChatUnlockRpcResult } from "../adapters/chatSyncCoordinator.ts";
import type { MailWritebackAction } from "../adapters/mail/mailWriteback.ts";
import {
  createLocalAgentDraft,
  stageApproveAgentDraft,
  updateAgentDraft,
} from "../store/DraftMutations.ts";
import {
  markInboxItemRead,
  setInboxItemState,
  stageMailReply,
  stageNewMail,
  toggleInboxItemFlag,
  wakeDueSnoozedItems,
} from "../store/InboxMutations.ts";
import { queryHoverPeek, querySnoozeContext } from "../store/InboxPeekQuery.ts";
import { queryMailThreadDetail } from "../store/MailDetailQuery.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { SearchLane } from "../store/SearchLane.ts";
import { queryNoteBody, searchNoteIds } from "../store/SnapshotExtrasQuery.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { type LiveSyncState, queryWorkspaceSnapshot } from "../store/WorkspaceSnapshotQuery.ts";
import { ADMIN_RPC_HANDLERS } from "./adminRpcHandlers.ts";
import { CALENDAR_RPC_HANDLERS } from "./calendarRpcHandlers.ts";
import { CHAT_RPC_HANDLERS } from "./chatRpcHandlers.ts";
import {
  applyInboxUndo,
  listMailFolderRpc,
  optStr,
  resolveMailAccount,
  str,
} from "./rpcHelpers.ts";

/** Context passed into the daemon RPC method dispatcher. */
export interface DaemonRpcContext {
  readonly store: StoreDb;
  readonly searchLane: SearchLane;
  readonly daemonVersion: string;
  readonly mode: "live" | "local-fixtures";
  readonly nowMs: () => number;
  readonly liveSyncState?: (() => LiveSyncState | undefined) | undefined;
  readonly onCalendarViewed?: ((window: CalendarWindow) => void) | undefined;
  readonly onSourcesChanged?: ((mailStartModeChanged: boolean) => void) | undefined;
  readonly onRecheckPermissions?: (() => Promise<void>) | undefined;
  readonly onUnlockTeamsSession?: (() => Promise<ChatUnlockRpcResult> | undefined) | undefined;
  readonly onUnlockSlackSession?: (() => Promise<ChatUnlockRpcResult> | undefined) | undefined;
  readonly onMailWriteback?: ((inboxId: string, action: MailWritebackAction) => void) | undefined;
  readonly onCancelMailWriteback?: ((inboxId: string) => boolean) | undefined;
  readonly resolveCalendarEventId?: ((eventId: string) => string) | undefined;
  readonly onCalendarUpsertWriteback?:
    | ((eventId: string, isNew: boolean) => Promise<EventKitWriteResult | undefined>)
    | undefined;
  readonly onCalendarDeleteWriteback?:
    | ((
        eventId: string,
        providerEventId: string | undefined,
      ) => Promise<EventKitWriteResult | undefined>)
    | undefined;
  readonly onOutboxStaged?: (() => void) | undefined;
  readonly onMutate: () => void;
}

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

function mutate(ctx: DaemonRpcContext, result: unknown = { ok: true }): unknown {
  ctx.onMutate();
  return result;
}

const RPC_TABLE: Record<string, RpcHandler> = {
  "workspace.snapshot": (ctx) => {
    const now = ctx.nowMs();
    wakeDueSnoozedItems(ctx.store, now);
    return queryWorkspaceSnapshot(ctx.store, {
      daemonVersion: ctx.daemonVersion,
      mode: ctx.mode,
      nowMs: now,
      liveSync: ctx.liveSyncState?.(),
    });
  },
  "inbox.settle": (ctx, p) => {
    setInboxItemState(ctx.store, { id: str(p, "id"), state: "settled" });
    return mutate(ctx);
  },
  "inbox.archive": (ctx, p) => {
    const id = str(p, "id");
    setInboxItemState(ctx.store, { id, state: "archived" });
    ctx.onMailWriteback?.(id, "archive");
    return mutate(ctx);
  },
  "inbox.delete": (ctx, p) => {
    const id = str(p, "id");
    setInboxItemState(ctx.store, { id, state: "deleted" });
    ctx.onMailWriteback?.(id, "trash");
    return mutate(ctx);
  },
  "inbox.markRead": (ctx, p) => {
    const id = str(p, "id");
    markInboxItemRead(ctx.store, id);
    ctx.onMailWriteback?.(id, "markRead");
    return mutate(ctx);
  },
  "inbox.flag": (ctx, p) => {
    const id = str(p, "id");
    toggleInboxItemFlag(ctx.store, id);
    const row = sqlGet<{ readonly flagged: number }>(
      ctx.store.db,
      `SELECT flagged FROM inbox_items WHERE id = ?`,
      id,
    );
    if (row !== undefined) {
      ctx.onMailWriteback?.(id, row.flagged === 1 ? "flag" : "unflag");
    }
    return mutate(ctx);
  },
  "inbox.snooze": (ctx, p) => {
    setInboxItemState(ctx.store, {
      id: str(p, "id"),
      state: "snoozed",
      snoozeLabel: str(p, "label", "Later today"),
      snoozedUntil: typeof p["wakeAt"] === "number" ? p["wakeAt"] : undefined,
    });
    return mutate(ctx);
  },
  "inbox.undo": (ctx, p) => {
    const id = str(p, "id");
    applyInboxUndo(ctx.store, p, ctx.nowMs(), setInboxItemState);
    const writebackCancelled = ctx.onCancelMailWriteback?.(id) ?? true;
    return mutate(ctx, { ok: true, writebackCancelled });
  },
  "inbox.hoverPeek": (ctx, p) => queryHoverPeek(ctx.store.db, str(p, "id"), ctx.nowMs()) ?? null,
  "inbox.snoozeContext": (ctx) => querySnoozeContext(ctx.store.db, ctx.nowMs()),
  "mail.getDetail": (ctx, p) => queryMailThreadDetail(ctx.store.db, str(p, "inboxId")) ?? null,
  "mail.listFolder": (ctx, p) => listMailFolderRpc(ctx.store, ctx.mode, p),
  "notes.getBody": (ctx, p) => queryNoteBody(ctx.store.db, str(p, "id")) ?? null,
  "notes.search": (ctx, p) => searchNoteIds(ctx.store.db, str(p, "query")),
  "mail.stageReply": (ctx, p) => {
    const inboxId = str(p, "inboxId");
    const acc = resolveMailAccount(ctx.store, p, inboxId);
    const res = stageMailReply(ctx.store, {
      inboxId,
      accountId: acc.accountId,
      accountAddress: acc.accountAddress,
      body: str(p, "body"),
      recipients: optStr(p, "recipients"),
    });
    ctx.onOutboxStaged?.();
    return mutate(ctx, res);
  },
  "mail.stageNew": (ctx, p) => {
    const acc = resolveMailAccount(ctx.store, p);
    const res = stageNewMail(ctx.store, {
      accountId: acc.accountId,
      accountAddress: acc.accountAddress,
      to: str(p, "to"),
      subject: str(p, "subject"),
      body: str(p, "body"),
      attachmentNames: Array.isArray(p["attachmentNames"])
        ? (p["attachmentNames"] as Array<string>)
        : undefined,
    });
    ctx.onOutboxStaged?.();
    return mutate(ctx, res);
  },
  "drafts.update": (ctx, p) => {
    updateAgentDraft(ctx.store, {
      inboxId: str(p, "inboxId"),
      closingText: optStr(p, "closingText"),
      toggleClaimId: optStr(p, "toggleClaimId"),
      removeToEmail: optStr(p, "removeToEmail"),
      addToRecipient:
        typeof p["addToRecipient"] === "object" && p["addToRecipient"] !== null
          ? (p["addToRecipient"] as { readonly name: string; readonly email: string })
          : undefined,
    });
    return mutate(ctx);
  },
  "drafts.stageApprove": (ctx, p) => {
    const res = stageApproveAgentDraft(ctx.store, str(p, "inboxId")) ?? null;
    if (res !== null) ctx.onOutboxStaged?.();
    return mutate(ctx, res);
  },
  "drafts.createLocal": (ctx, p) => {
    const acc = resolveMailAccount(ctx.store, p);
    return mutate(ctx, {
      inboxId: createLocalAgentDraft(ctx.store, {
        target: str(p, "target"),
        subject: str(p, "subject"),
        body: str(p, "body"),
        accountId: acc.accountId,
        accountAddress: acc.accountAddress,
      }),
    });
  },
  ...ADMIN_RPC_HANDLERS,
  ...CHAT_RPC_HANDLERS,
  ...CALENDAR_RPC_HANDLERS,
};

/** Dispatches a UI RPC method against `StoreDb` and `SearchLane`. */
export async function dispatchDaemonRpc(
  ctx: DaemonRpcContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === "system.recheckPermissions") {
    await ctx.onRecheckPermissions?.();
    return { ok: true };
  }
  if (method === "search.query") {
    const allowedAccounts = sqlAll<{ readonly id: string; readonly seq: number }>(
      ctx.store.db,
      `SELECT id, seq FROM accounts WHERE enabled = 1 ORDER BY seq ASC`,
    );
    return ctx.searchLane.searchAsync(str(params, "query"), allowedAccounts);
  }
  const handler = Object.hasOwn(RPC_TABLE, method) ? RPC_TABLE[method] : undefined;
  if (handler === undefined) {
    throw new Error(`Unknown RPC method: ${method}`);
  }
  return handler(ctx, params);
}
