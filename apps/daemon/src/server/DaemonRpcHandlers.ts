import type { ChatSourceId } from "@airdust/contracts";

import { APP_BUILD } from "../appBuild.ts";
import { type AccessRequests, listAccessRequests } from "../modules/agents/AccessRequests.ts";
import { findAppRpcHandler } from "../modules/appModules.ts";
import type { CalendarWriter, CalendarWindow } from "../modules/calendarApp.ts";
import { CHAT_RPC_HANDLERS } from "../modules/chat/chatRpcHandlers.ts";
import type { ChatConnectResult } from "../modules/chat/sync/chatSyncCoordinator.ts";
import type { FeedbackDesk } from "../modules/feedback/FeedbackDesk.ts";
import { recordRun } from "../modules/feedback/traceRecorder.ts";
import { putInboxItemsBack } from "../modules/inbox/inboxPutBack.ts";
import { INBOX_TRIAGE_RPC_HANDLERS } from "../modules/inbox/inboxTriageRpcHandlers.ts";
import { OPEN_ITEM_RPC_HANDLERS } from "../modules/inbox/openItemRpcHandlers.ts";
import { wakeDueSnoozedItems } from "../modules/inbox/store/InboxMutations.ts";
import type { MailInBackground, MailTriage } from "../modules/mailApp.ts";
import type { CallNotifier } from "../modules/notifications/CallNotifier.ts";
import type { InboxNotifier } from "../modules/notifications/InboxNotifier.ts";
import type { ReplyNotifier } from "../modules/notifications/ReplyNotifier.ts";
import type { SearchLane } from "../modules/search/SearchLane.ts";
import type { VoiceWriter } from "../modules/voice/VoiceWriter.ts";
import { COMPOSER_RPC_HANDLERS } from "../modules/writing/composerRpcHandlers.ts";
import { DRAFT_RPC_HANDLERS } from "../modules/writing/draftRpcHandlers.ts";
import { sqlAll } from "../store/queryRows.ts";
import type { SnapshotParts } from "../store/SnapshotParts.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { type LiveSyncState, queryWorkspaceSnapshot } from "../store/WorkspaceSnapshotQuery.ts";
import type { Connectivity } from "../sync/Connectivity.ts";
import { ADMIN_RPC_HANDLERS } from "./adminRpcHandlers.ts";
import { optStr, str } from "./rpcHelpers.ts";

export { finishRunningReads } from "../modules/chat/chatReadRpcHandlers.ts";

/** Context passed into the daemon RPC method dispatcher. */
export interface DaemonRpcContext {
  readonly store: StoreDb;
  readonly dataDir: string;
  readonly searchLane: SearchLane;
  readonly accessRequests: AccessRequests;
  readonly snapshotParts: SnapshotParts;
  readonly daemonVersion: string;
  readonly mode: "live" | "local-fixtures";
  readonly nowMs: () => number;
  readonly liveSyncState?: (() => LiveSyncState | undefined) | undefined;
  /** Whether Apple Calendar was asked about these days. Without a live calendar they are known. */
  readonly isCalendarRead?: ((window: CalendarWindow) => boolean | undefined) | undefined;
  readonly onCalendarViewed?: ((window: CalendarWindow) => void) | undefined;
  readonly onSourcesChanged?:
    | ((mailStartModeChanged: boolean, disabledChatSource?: ChatSourceId) => void)
    | undefined;
  readonly onRecheckPermissions?: (() => Promise<void>) | undefined;
  readonly onConnectChat?:
    | ((source: ChatSourceId, wantedAccountId?: string) => Promise<ChatConnectResult> | undefined)
    | undefined;
  readonly connectivity: Connectivity;
  readonly feedback: FeedbackDesk;
  readonly mailTriage?: MailTriage | undefined;
  readonly quietMail?: MailInBackground | undefined;
  readonly notifier?: InboxNotifier | undefined;
  readonly replies?: ReplyNotifier | undefined;
  readonly calls?: CallNotifier | undefined;
  readonly voice?: VoiceWriter | undefined;
  readonly calendarWriteback?: CalendarWriter | undefined;
  readonly onOutboxStaged?: (() => void) | undefined;
  readonly onSendNow?: (() => void) | undefined;
  readonly onKeptDataChanged?: (() => void) | undefined;
  readonly onMutate: () => void;
}

type RpcHandler = (ctx: DaemonRpcContext, p: Record<string, unknown>) => unknown;

const RPC_TABLE: Record<string, RpcHandler> = {
  "workspace.snapshot": (ctx, { heldTags, canTakeRows }) => {
    const now = ctx.nowMs();
    if (wakeDueSnoozedItems(ctx.store, now) > 0) ctx.onMutate();
    const snapshot = ctx.store.tableChanges.readTogether(() => ({
      ...queryWorkspaceSnapshot(ctx.store, {
        daemonVersion: ctx.daemonVersion,
        mode: ctx.mode,
        nowMs: now,
        liveSync: ctx.liveSyncState?.(),
        network: ctx.connectivity.view(),
        appleMail: ctx.quietMail?.view(),
        parts: ctx.snapshotParts,
      }),
      daemonBuild: APP_BUILD,
      ownPresence: ctx.connectivity.ownPresence.view(),
      accessRequests: listAccessRequests(ctx.store, ctx.accessRequests),
    }));
    if (typeof heldTags !== "object" || heldTags === null) return snapshot;
    return ctx.snapshotParts.leaveOutHeld(
      snapshot,
      { ...heldTags },
      { canTakeRows: canTakeRows === true },
    );
  },
  ...INBOX_TRIAGE_RPC_HANDLERS,
  "inbox.putBack": putInboxItemsBack,
  ...DRAFT_RPC_HANDLERS,
  ...ADMIN_RPC_HANDLERS,
  ...CHAT_RPC_HANDLERS,
  ...OPEN_ITEM_RPC_HANDLERS,
  ...COMPOSER_RPC_HANDLERS,
};

function findRpcHandler(method: string): RpcHandler | undefined {
  return Object.hasOwn(RPC_TABLE, method) ? RPC_TABLE[method] : findAppRpcHandler(method);
}

const METHODS_WITHOUT_HANDLER = new Set([
  "system.recheckPermissions",
  "search.query",
  "search.answer",
]);

/** Dispatches a UI RPC method against `StoreDb` and `SearchLane`. */
export async function dispatchDaemonRpc(
  ctx: DaemonRpcContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method.startsWith("feedback.") || method === "window.noteUse") {
    return answerRpc(ctx, method, params);
  }
  const isKnown = findRpcHandler(method) !== undefined || METHODS_WITHOUT_HANDLER.has(method);
  return recordRun({ kind: "ask", name: isKnown ? method : "other", params }, () =>
    answerRpc(ctx, method, params),
  );
}

async function answerRpc(
  ctx: DaemonRpcContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  if (method === "system.recheckPermissions") {
    await ctx.onRecheckPermissions?.();
    return { ok: true };
  }
  if (method === "search.query") {
    const rawSources = Array.isArray(params["sources"])
      ? params["sources"].filter((item): item is string => typeof item === "string")
      : [];
    const allowedAccounts =
      rawSources.length > 0
        ? sqlAll<{ readonly id: string; readonly seq: number }>(
            ctx.store.db,
            `SELECT id, seq FROM accounts
             WHERE enabled = 1 AND id NOT LIKE '%:detected' AND source IN (${rawSources.map(() => "?").join(", ")})
             ORDER BY seq ASC`,
            ...rawSources,
          )
        : sqlAll<{ readonly id: string; readonly seq: number }>(
            ctx.store.db,
            `SELECT id, seq FROM accounts
             WHERE enabled = 1 AND id NOT LIKE '%:detected' ORDER BY seq ASC`,
          );
    return ctx.searchLane.searchAsync(
      str(params, "query"),
      allowedAccounts,
      optStr(params, "clientKey") ?? "ui-palette",
      ctx.mode === "local-fixtures",
    );
  }
  if (method === "search.answer") {
    return ctx.searchLane.answerAsync({
      query: str(params, "query"),
      accountId: optStr(params, "accountId"),
      clock: { nowMs: ctx.nowMs(), useUtc: ctx.mode === "local-fixtures" },
    });
  }
  const handler = findRpcHandler(method);
  if (handler === undefined) {
    throw new Error(`Unknown RPC method: ${method}`);
  }
  return handler(ctx, params);
}
