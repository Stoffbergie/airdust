import type { CalendarWriteback } from "../adapters/calendar/calendarWriteback.ts";
import type { CalendarWindow } from "../adapters/calendar/eventKitSync.ts";
import type { ChatConnectResult } from "../adapters/chatSyncCoordinator.ts";
import type { ReminderWriteback } from "../adapters/reminders/reminderWriteback.ts";
import { queryMailThreadWithReplyTargets } from "../outbox/replyContext.ts";
import {
  createLocalAgentDraft,
  hasDraftChanged,
  stageApproveAgentDraft,
  updateAgentDraft,
} from "../store/DraftMutations.ts";
import { wakeDueSnoozedItems } from "../store/InboxMutations.ts";
import { queryHoverPeek } from "../store/InboxPeekQuery.ts";
import { sqlAll } from "../store/queryRows.ts";
import type { SearchLane } from "../store/SearchLane.ts";
import type { SnapshotParts } from "../store/SnapshotParts.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { type LiveSyncState, queryWorkspaceSnapshot } from "../store/WorkspaceSnapshotQuery.ts";
import { ADMIN_RPC_HANDLERS } from "./adminRpcHandlers.ts";
import { CALENDAR_RPC_HANDLERS } from "./calendarRpcHandlers.ts";
import { CHAT_RPC_HANDLERS } from "./chatRpcHandlers.ts";
import type { Connectivity } from "./Connectivity.ts";
import { INBOX_TRIAGE_RPC_HANDLERS } from "./inboxTriageRpcHandlers.ts";
import { MAIL_RPC_HANDLERS, reportStaged } from "./mailRpcHandlers.ts";
import type { MailTriageWriteback } from "./MailTriageWriteback.ts";
import { NOTE_RPC_HANDLERS } from "./noteRpcHandlers.ts";
import { OPEN_ITEM_RPC_HANDLERS } from "./openItemRpcHandlers.ts";
import { REMINDER_RPC_HANDLERS } from "./reminderRpcHandlers.ts";
import { optStr, resolveMailAccount, str } from "./rpcHelpers.ts";

/** Context passed into the daemon RPC method dispatcher. */
export interface DaemonRpcContext {
  readonly store: StoreDb;
  readonly dataDir: string;
  readonly searchLane: SearchLane;
  readonly snapshotParts: SnapshotParts;
  readonly daemonVersion: string;
  readonly mode: "live" | "local-fixtures";
  readonly nowMs: () => number;
  readonly liveSyncState?: (() => LiveSyncState | undefined) | undefined;
  /** Whether Apple Calendar was asked about these days. Without a live calendar they are known. */
  readonly isCalendarRead?: ((window: CalendarWindow) => boolean | undefined) | undefined;
  readonly onCalendarViewed?: ((window: CalendarWindow) => void) | undefined;
  readonly onSourcesChanged?: ((mailStartModeChanged: boolean) => void) | undefined;
  readonly onRecheckPermissions?: (() => Promise<void>) | undefined;
  readonly onConnectChat?:
    | ((source: "teams" | "slack") => Promise<ChatConnectResult> | undefined)
    | undefined;
  readonly connectivity: Connectivity;
  readonly mailTriage?: MailTriageWriteback | undefined;
  readonly calendarWriteback?: CalendarWriteback | undefined;
  readonly reminderWriteback?: ReminderWriteback | undefined;
  readonly onOutboxStaged?: (() => void) | undefined;
  readonly onSendNow?: (() => void) | undefined;
  readonly onKeptDataChanged?: (() => void) | undefined;
  readonly onMutate: () => void;
}

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

function mutate(ctx: DaemonRpcContext, result: unknown = { ok: true }): unknown {
  ctx.onMutate();
  return result;
}

const RPC_TABLE: Record<string, RpcHandler> = {
  "workspace.snapshot": (ctx, { heldTags }) => {
    const now = ctx.nowMs();
    wakeDueSnoozedItems(ctx.store, now);
    const snapshot = queryWorkspaceSnapshot(ctx.store, {
      daemonVersion: ctx.daemonVersion,
      mode: ctx.mode,
      nowMs: now,
      liveSync: ctx.liveSyncState?.(),
      network: ctx.connectivity.view(),
      parts: ctx.snapshotParts,
    });
    if (typeof heldTags !== "object" || heldTags === null) return snapshot;
    return ctx.snapshotParts.leaveOutHeld(snapshot, { ...heldTags });
  },
  ...INBOX_TRIAGE_RPC_HANDLERS,
  "inbox.hoverPeek": (ctx, p) =>
    queryHoverPeek(ctx.store.db, str(p, "id"), {
      nowMs: ctx.nowMs(),
      useUtc: ctx.mode === "local-fixtures",
    }) ?? null,
  "mail.getDetail": (ctx, p) =>
    queryMailThreadWithReplyTargets(ctx.store, str(p, "inboxId"), ctx.nowMs()) ?? null,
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
    const inboxId = str(p, "inboxId");
    const shownText = optStr(p, "shownText");
    if (shownText !== undefined && hasDraftChanged(ctx.store, inboxId, shownText)) {
      return { state: "changed" };
    }
    const res = stageApproveAgentDraft(ctx.store, inboxId);
    return res === undefined ? mutate(ctx, null) : reportStaged(ctx, res);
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
  ...REMINDER_RPC_HANDLERS,
  ...NOTE_RPC_HANDLERS,
  ...OPEN_ITEM_RPC_HANDLERS,
  ...MAIL_RPC_HANDLERS,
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
  if (method === "search.answer") {
    return ctx.searchLane.answerAsync({
      query: str(params, "query"),
      accountId: optStr(params, "accountId"),
      clock: { nowMs: ctx.nowMs(), useUtc: ctx.mode === "local-fixtures" },
    });
  }
  const handler = Object.hasOwn(RPC_TABLE, method) ? RPC_TABLE[method] : undefined;
  if (handler === undefined) {
    throw new Error(`Unknown RPC method: ${method}`);
  }
  return handler(ctx, params);
}
