import type { ConfiguredSourceId, RsvpStatus, SourceConfigMap } from "@airdust/contracts";

import {
  approvePendingAgentScope,
  connectNewAgent,
  saveSourceConfig,
  setAgentRevoked,
  toggleAgentScope,
} from "../store/AgentSourceMutations.ts";
import { queryRsvpHorizon } from "../store/CalendarHorizonQuery.ts";
import {
  deleteLocalCalendarEvent,
  setCalendarRsvp,
  stageChatMessage,
  toggleChatReaction,
  upsertLocalCalendarEvent,
} from "../store/ChatCalendarMutations.ts";
import { queryChannelDetails, queryChatMessages } from "../store/ChatQueries.ts";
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
import { sqlAll } from "../store/queryRows.ts";
import type { SearchLane } from "../store/SearchLane.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { queryWorkspaceSnapshot } from "../store/WorkspaceSnapshotQuery.ts";
import {
  ALLOWED_SOURCE_IDS,
  buildCalendarMutation,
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
  readonly onSourcesChanged?: (() => void) | undefined;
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
    return queryWorkspaceSnapshot(ctx.store.db, {
      daemonVersion: ctx.daemonVersion,
      mode: ctx.mode,
      allowSend: ctx.store.allowSend,
      nowMs: now,
    });
  },
  "inbox.settle": (ctx, p) => {
    setInboxItemState(ctx.store, { id: str(p, "id"), state: "settled" });
    return mutate(ctx);
  },
  "inbox.archive": (ctx, p) => {
    setInboxItemState(ctx.store, { id: str(p, "id"), state: "archived" });
    return mutate(ctx);
  },
  "inbox.delete": (ctx, p) => {
    setInboxItemState(ctx.store, { id: str(p, "id"), state: "deleted" });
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
    setInboxItemState(ctx.store, { id, state: "open" });
    const outboxId = optStr(p, "outboxId");
    if (outboxId !== undefined) {
      ctx.store.cancelOutboxEntry(outboxId);
    }
    ctx.store.db
      .prepare(`UPDATE drafts SET state = 'pending_review', updated_at = ? WHERE inbox_id = ?`)
      .run(ctx.nowMs(), id);
    return mutate(ctx);
  },
  "inbox.markRead": (ctx, p) => {
    markInboxItemRead(ctx.store, str(p, "id"));
    return mutate(ctx);
  },
  "inbox.flag": (ctx, p) => {
    toggleInboxItemFlag(ctx.store, str(p, "id"));
    return mutate(ctx);
  },
  "inbox.hoverPeek": (ctx, p) => queryHoverPeek(ctx.store.db, str(p, "id"), ctx.nowMs()) ?? null,
  "inbox.snoozeContext": (ctx) => querySnoozeContext(ctx.store.db, ctx.nowMs()),
  "mail.getDetail": (ctx, p) => queryMailThreadDetail(ctx.store.db, str(p, "inboxId")) ?? null,
  "mail.stageReply": (ctx, p) => {
    const inboxId = str(p, "inboxId");
    const acc = resolveMailAccount(ctx.store, p, inboxId);
    return mutate(
      ctx,
      stageMailReply(ctx.store, {
        inboxId,
        accountId: acc.accountId,
        accountAddress: acc.accountAddress,
        body: str(p, "body"),
        recipients: optStr(p, "recipients"),
      }),
    );
  },
  "mail.stageNew": (ctx, p) => {
    const acc = resolveMailAccount(ctx.store, p);
    return mutate(
      ctx,
      stageNewMail(ctx.store, {
        accountId: acc.accountId,
        accountAddress: acc.accountAddress,
        to: str(p, "to"),
        subject: str(p, "subject"),
        body: str(p, "body"),
        attachmentNames: Array.isArray(p["attachmentNames"])
          ? (p["attachmentNames"] as Array<string>)
          : undefined,
      }),
    );
  },
  "chat.getStream": (ctx, p) =>
    queryChatMessages(ctx.store.db, { channelId: str(p, "channelId"), nowMs: ctx.nowMs() }),
  "chat.getThread": (ctx, p) =>
    queryChatMessages(ctx.store.db, {
      channelId: str(p, "channelId"),
      parentId: str(p, "parentId"),
      nowMs: ctx.nowMs(),
    }),
  "chat.getDetails": (ctx, p) => queryChannelDetails(ctx.store.db, str(p, "channelId")) ?? null,
  "chat.stageMessage": (ctx, p) =>
    mutate(
      ctx,
      stageChatMessage(ctx.store, {
        channelId: str(p, "channelId"),
        parentId: optStr(p, "parentId"),
        body: str(p, "body"),
        attachmentNames: Array.isArray(p["attachmentNames"])
          ? (p["attachmentNames"] as Array<string>)
          : undefined,
      }),
    ),
  "chat.toggleReaction": (ctx, p) => {
    toggleChatReaction(ctx.store, { itemId: str(p, "itemId"), emoji: str(p, "emoji", "👍") });
    return mutate(ctx);
  },
  "calendar.getHorizon": (ctx, p) =>
    queryRsvpHorizon(
      ctx.store.db,
      str(p, "inviteId"),
      ctx.nowMs(),
      ctx.mode === "local-fixtures",
    ) ?? null,
  "calendar.setRsvp": (ctx, p) => {
    setCalendarRsvp(ctx.store, {
      inviteId: str(p, "inviteId"),
      status: str(p, "status", "pending") as RsvpStatus,
      proposedSlotLabel: optStr(p, "proposedSlotLabel"),
      nowMs: ctx.nowMs(),
      useUtc: ctx.mode === "local-fixtures",
    });
    return mutate(ctx);
  },
  "calendar.upsertEvent": (ctx, p) =>
    mutate(ctx, {
      eventId: upsertLocalCalendarEvent(
        ctx.store,
        buildCalendarMutation(p),
        ctx.nowMs(),
        ctx.mode === "local-fixtures",
      ),
    }),
  "calendar.deleteEvent": (ctx, p) => {
    deleteLocalCalendarEvent(ctx.store, str(p, "eventId"));
    return mutate(ctx);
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
  "drafts.stageApprove": (ctx, p) =>
    mutate(ctx, stageApproveAgentDraft(ctx.store, str(p, "inboxId")) ?? null),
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
  "agents.toggleScope": (ctx, p) => {
    toggleAgentScope(ctx.store, { agentId: str(p, "agentId"), scopeId: str(p, "scopeId") });
    return mutate(ctx);
  },
  "agents.setRevoked": (ctx, p) => {
    setAgentRevoked(ctx.store, { agentId: str(p, "agentId"), revoked: p["revoked"] === true });
    return mutate(ctx);
  },
  "agents.approvePending": (ctx, p) => {
    approvePendingAgentScope(ctx.store, str(p, "agentId"));
    return mutate(ctx);
  },
  "agents.connect": (ctx, p) => {
    const accountIds = Array.isArray(p["accountIds"])
      ? p["accountIds"].filter((v): v is string => typeof v === "string")
      : [];
    return mutate(
      ctx,
      connectNewAgent(ctx.store, {
        clientLabel: str(p, "clientLabel", "Claude Desktop"),
        accountIds,
      }),
    );
  },
  "sources.saveConfig": (ctx, p) => {
    const sourceId = str(p, "sourceId");
    if (!ALLOWED_SOURCE_IDS.has(sourceId)) {
      throw new Error(`Invalid sourceId: ${sourceId}`);
    }
    const patch = p["patch"];
    if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
      throw new Error("Invalid source config patch");
    }
    saveSourceConfig(
      ctx.store,
      sourceId as ConfiguredSourceId,
      patch as SourceConfigMap[ConfiguredSourceId],
    );
    ctx.onSourcesChanged?.();
    return mutate(ctx);
  },
  "outbox.cancel": (ctx, p) =>
    mutate(ctx, { cancelled: ctx.store.cancelOutboxEntry(str(p, "outboxId")) }),
};

/** Dispatches a UI RPC method against `StoreDb` and `SearchLane`. */
export async function dispatchDaemonRpc(
  ctx: DaemonRpcContext,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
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
