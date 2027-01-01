import type { ChatSourceId } from "@airdust/contracts";

import { findAppRpcHandler } from "../adapters/appModules.ts";
import type { CalendarWriteback } from "../adapters/calendar/calendarWriteback.ts";
import type { CalendarWindow } from "../adapters/calendar/eventKitSync.ts";
import type { ChatConnectResult } from "../adapters/chatSyncCoordinator.ts";
import { REMINDER_RPC_HANDLERS } from "../adapters/reminders/reminderRpcHandlers.ts";
import type { ReminderWriteback } from "../adapters/reminders/reminderWriteback.ts";
import type { FeedbackDesk } from "../feedback/FeedbackDesk.ts";
import { recordRun } from "../feedback/traceRecorder.ts";
import { wakeDueSnoozedItems } from "../store/InboxMutations.ts";
import { sqlAll } from "../store/queryRows.ts";
import type { SearchLane } from "../store/SearchLane.ts";
import type { SnapshotParts } from "../store/SnapshotParts.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { type LiveSyncState, queryWorkspaceSnapshot } from "../store/WorkspaceSnapshotQuery.ts";
import { type AccessRequests, listAccessRequests } from "./AccessRequests.ts";
import { ADMIN_RPC_HANDLERS } from "./adminRpcHandlers.ts";
import { CALENDAR_RPC_HANDLERS } from "./calendarRpcHandlers.ts";
import type { CallNotifier } from "./CallNotifier.ts";
import { CHAT_RPC_HANDLERS } from "./chatRpcHandlers.ts";
import type { Connectivity } from "./Connectivity.ts";
import { DRAFT_RPC_HANDLERS } from "./draftRpcHandlers.ts";
import type { InboxNotifier } from "./InboxNotifier.ts";
import { INBOX_TRIAGE_RPC_HANDLERS } from "./inboxTriageRpcHandlers.ts";
import { MAIL_RPC_HANDLERS } from "./mailRpcHandlers.ts";
import type { MailTriageWriteback } from "./MailTriageWriteback.ts";
import { OPEN_ITEM_RPC_HANDLERS } from "./openItemRpcHandlers.ts";
import type { QuietMail } from "./QuietMail.ts";
import type { ReplyNotifier } from "./ReplyNotifier.ts";
import { optStr, str } from "./rpcHelpers.ts";
import type { VoiceWriter } from "./VoiceWriter.ts";

export { finishRunningReads } from "./chatReadRpcHandlers.ts";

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
  readonly mailTriage?: MailTriageWriteback | undefined;
  readonly quietMail?: QuietMail | undefined;
  readonly notifier?: InboxNotifier | undefined;
  readonly replies?: ReplyNotifier | undefined;
  readonly calls?: CallNotifier | undefined;
  readonly voice?: VoiceWriter | undefined;
  readonly calendarWriteback?: CalendarWriteback | undefined;
  readonly reminderWriteback?: ReminderWriteback | undefined;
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
  ...DRAFT_RPC_HANDLERS,
  ...ADMIN_RPC_HANDLERS,
  ...CHAT_RPC_HANDLERS,
  ...CALENDAR_RPC_HANDLERS,
  ...REMINDER_RPC_HANDLERS,
  ...OPEN_ITEM_RPC_HANDLERS,
  ...MAIL_RPC_HANDLERS,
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
