import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

// @effect-diagnostics globalDate:off -- Live Teams adapter translating REST & long-poll sync into CacheDb + Effect streams.
import {
  ConversationNotFoundError,
  InvalidInputError,
  MessageNotFoundError,
  ReadOnlyModeError,
  TeamsApiError,
  TeamsAuthUnavailableError,
  TenantMismatchError,
  type Account,
  type CalendarEvent,
  type Conversation,
  type EngineStatus,
  type IncomingMessageNotice,
  type Message,
  type PresenceInfo,
  type TeamsChange,
} from "@teamdust/contracts";
import { canonicalUserMri, displayNameFromUpn } from "@teamdust/shared/avatarMri";
import {
  buildForwardedMessageHtml,
  escapeHtml,
  htmlToPlainText,
  injectTeamsMentionMarkup,
  MAX_ATTACHMENT_BYTES,
  normalizePreviewText,
  parseConsumptionHorizonMs,
} from "@teamdust/shared/messageFormat";

import { ServerConfig } from "../config.ts";
import {
  CacheDb,
  type CachedMessagesPage,
  type ConversationHistoryState,
} from "../store/CacheDb.ts";
import { applyRealtimeEvent } from "./realtimeEventApplier.ts";
import {
  getSharedTeamsApiClient,
  normalizeAvailability,
  type ConversationsAndTeamsResult,
  type TeamsApiClient,
} from "./TeamsApi.ts";
import { parseTeamsEventPayload, type TrouterDomainEvent } from "./teamsMessageParser.ts";
import { TeamsService, type TeamsServiceError } from "./TeamsService.ts";
import {
  findConversationForWrite,
  requireCalendarEventInTenant,
  requireConversationInTenant,
  resolveWriteTenantFromAccounts,
} from "./tenantGuards.ts";
import { discoverTeamsAccounts, scanLocalTeamsPresence } from "./tokenStore.ts";
import { TrouterClient } from "./TrouterClient.ts";

const SWR_COOLDOWN_MS = 10_000;
const PRESENCE_BATCH_DM_LIMIT = 30;
const PRESENCE_BATCH_COOLDOWN_MS = 60_000;
const PRESENCE_CACHE_FRESH_MS = 30_000;
const PREWARM_CONVERSATION_LIMIT = 6;
const PREWARM_CONCURRENCY = 2;

function toApiError(operation: string, cause: unknown): TeamsApiError {
  const reason = cause instanceof Error ? cause.message : String(cause);
  const status =
    typeof cause === "object" &&
    cause !== null &&
    "status" in cause &&
    typeof cause.status === "number"
      ? cause.status
      : undefined;
  return new TeamsApiError({ operation, reason, ...(status !== undefined ? { status } : {}) });
}

function conversationRefreshKey(tenantId: string, conversationId: string): string {
  return `${tenantId}\x1f${conversationId}`;
}

function newestCreatedAt(items: ReadonlyArray<Message>): string | null {
  let newest: string | null = null;
  for (const item of items) {
    if (newest === null || item.createdAt > newest) newest = item.createdAt;
  }
  return newest;
}

function oldestCreatedAt(items: ReadonlyArray<Message>): string | null {
  let oldest: string | null = null;
  for (const item of items) {
    if (oldest === null || item.createdAt < oldest) oldest = item.createdAt;
  }
  return oldest;
}

function presenceCacheKey(tenantId: string, mri: string): string {
  return `${tenantId}\x1f${mri}`;
}

export const layer = Layer.effect(
  TeamsService,
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const db = yield* CacheDb;
    const layerScope = yield* Effect.scope;
    const isReadOnly = config.mode === "readonly";

    const statusRef = yield* Ref.make<EngineStatus>({
      mode: config.mode,
      state: "syncing",
      activeTenantId: null,
      realtimeConnected: false,
      lastSyncAt: null,
      detail: null,
    });
    const statusHub = yield* PubSub.unbounded<EngineStatus>();
    const changesHub = yield* PubSub.unbounded<TeamsChange>();
    const updateStatus = Effect.fn("LiveTeamsService.updateStatus")(function* (
      patch: Partial<EngineStatus>,
    ) {
      const next = yield* Ref.updateAndGet(statusRef, (prev) => ({ ...prev, ...patch }));
      yield* PubSub.publish(statusHub, next);
      return next;
    });

    const getClient = (tenantId: string): TeamsApiClient => getSharedTeamsApiClient(tenantId);

    const listAccountsEffect = Effect.tryPromise({
      try: () => discoverTeamsAccounts(),
      catch: (cause) =>
        new TeamsAuthUnavailableError({
          reason: cause instanceof Error ? cause.message : String(cause),
        }),
    }).pipe(
      Effect.flatMap((discovered) =>
        Ref.get(statusRef).pipe(
          Effect.map((status) =>
            discovered.map((acc, index): Account => ({
              tenantId: acc.tenantId,
              upn: acc.upn,
              displayName: acc.displayName ?? displayNameFromUpn(acc.upn),
              skypeId: acc.skypeId,
              tenantName: null,
              avatarUrl: null,
              active:
                status.activeTenantId !== null
                  ? acc.tenantId === status.activeTenantId
                  : index === 0,
            })),
          ),
        ),
      ),
    );

    const resolveTenant = Effect.fn("LiveTeamsService.resolveTenant")(function* (
      requested?: string,
    ) {
      if (requested !== undefined) return requested;
      const status = yield* Ref.get(statusRef);
      if (status.activeTenantId !== null) return status.activeTenantId;
      const accounts = yield* listAccountsEffect;
      const first = accounts[0];
      if (first === undefined) {
        return yield* new TeamsAuthUnavailableError({
          reason: "No signed-in Microsoft Teams 2 accounts were found.",
        });
      }
      yield* updateStatus({ activeTenantId: first.tenantId });
      return first.tenantId;
    });

    const resolveWriteTenant = Effect.fn("LiveTeamsService.resolveWriteTenant")(function* (
      requested?: string,
    ) {
      const accounts = yield* listAccountsEffect;
      return yield* resolveWriteTenantFromAccounts(accounts, requested);
    });

    const requireWritable = (operation: string) =>
      isReadOnly ? Effect.fail(new ReadOnlyModeError({ operation })) : Effect.void;

    const resolveConversationForSend = Effect.fn("LiveTeamsService.resolveConversationForSend")(
      function* (tenantId: string, conversationId: string) {
        return yield* findConversationForWrite(db, tenantId, conversationId);
      },
    );

    const syncedTenants = new Set<string>();
    const trouterConnectedTenants = new Set<string>();
    const trouterVerifiedTenants = new Set<string>();
    const trouterNeedsCatchupTenants = new Set<string>();
    const preWarmedTenants = new Set<string>();
    const fallbackPollTicks = new Map<string, number>();
    type TrouterSignal =
      | {
          readonly _tag: "Events";
          readonly tenantId: string;
          readonly events: ReadonlyArray<TrouterDomainEvent>;
        }
      | {
          readonly _tag: "Connection";
          readonly tenantId: string;
          readonly connected: boolean;
        }
      | {
          readonly _tag: "Verified";
          readonly tenantId: string;
        }
      | {
          readonly _tag: "MessageLoss";
          readonly tenantId: string;
        };

    const trouterQueue = yield* Queue.unbounded<TrouterSignal>();
    let activeTrouter: { readonly tenantId: string; readonly client: TrouterClient } | null = null;
    let backgroundTicks = 0;
    const inFlightSyncs = new Map<string, Deferred.Deferred<EngineStatus, TeamsServiceError>>();
    const lastSwrRefreshAt = new Map<string, number>();
    const inFlightMessageRefreshes = new Set<string>();
    const presenceBatchFetchedAt = new Map<string, number>();
    const presenceBatchCachedAt = new Map<string, number>();
    const presenceMriCachedAt = new Map<string, number>();

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        activeTrouter?.client.stop();
        activeTrouter = null;
      }).pipe(Effect.andThen(Queue.shutdown(trouterQueue))),
    );

    const compareIsoTimestamps = (a: string, b: string): number => {
      const aMs = Date.parse(a);
      const bMs = Date.parse(b);
      if (Number.isFinite(aMs) && Number.isFinite(bMs)) {
        return aMs - bMs;
      }
      if (a > b) return 1;
      if (a < b) return -1;
      return 0;
    };

    const hasNewerLastMessage = (prev: Conversation | undefined, next: Conversation): boolean => {
      if (next.lastMessageAt === null) return false;
      if (prev === undefined || prev.lastMessageAt === null) return true;
      const cmp = compareIsoTimestamps(next.lastMessageAt, prev.lastMessageAt);
      if (cmp > 0) return true;
      if (cmp < 0) return false;
      return next.lastMessageText !== prev.lastMessageText;
    };

    const mergeSyncedConversation = (
      prev: Conversation | undefined,
      incoming: Conversation,
    ): Conversation => {
      if (prev === undefined) return incoming;
      const keepPrevMessage =
        prev.lastMessageAt !== null &&
        (incoming.lastMessageAt === null ||
          compareIsoTimestamps(prev.lastMessageAt, incoming.lastMessageAt) > 0);
      const prevHorizonMs = parseConsumptionHorizonMs(prev.consumptionHorizon);
      const incomingHorizonMs = parseConsumptionHorizonMs(incoming.consumptionHorizon);
      const keepPrevHorizon = prevHorizonMs > incomingHorizonMs;
      if (!keepPrevMessage && !keepPrevHorizon) return incoming;

      let keepPrevUnread = false;
      if (keepPrevMessage && prev.lastMessageAt !== null) {
        const prevLastMs = Date.parse(prev.lastMessageAt);
        const incomingHorizonCoversPrevMessage =
          incomingHorizonMs > prevHorizonMs &&
          Number.isFinite(prevLastMs) &&
          incomingHorizonMs >= prevLastMs;
        keepPrevUnread = !incomingHorizonCoversPrevMessage;
      } else if (keepPrevHorizon) {
        const incomingLastMs =
          incoming.lastMessageAt !== null ? Date.parse(incoming.lastMessageAt) : 0;
        const incomingMessageCoveredByPrevHorizon =
          !Number.isFinite(incomingLastMs) || incomingLastMs <= prevHorizonMs;
        keepPrevUnread = incomingMessageCoveredByPrevHorizon;
      }

      return {
        ...incoming,
        lastMessageText: keepPrevMessage ? prev.lastMessageText : incoming.lastMessageText,
        lastMessageAt: keepPrevMessage ? prev.lastMessageAt : incoming.lastMessageAt,
        lastMessageFrom: keepPrevMessage ? prev.lastMessageFrom : incoming.lastMessageFrom,
        consumptionHorizon: keepPrevHorizon ? prev.consumptionHorizon : incoming.consumptionHorizon,
        unreadCount: keepPrevUnread ? prev.unreadCount : incoming.unreadCount,
        isUnread: keepPrevUnread ? prev.isUnread : incoming.isUnread,
      };
    };

    const applyConversationsAndTeams = Effect.fn("LiveTeamsService.applyConversationsAndTeams")(
      function* (tenantId: string, convSync: ConversationsAndTeamsResult) {
        const previousById = new Map(
          db.listConversations({ tenantId, limit: 200 }).map((conv) => [conv.id, conv] as const),
        );
        const isInitialSync = previousById.size === 0;
        const mergedConversations: Array<Conversation> = [];
        const refreshedConversationIds = new Set<string>();
        for (const incoming of convSync.conversations) {
          const prev = isInitialSync
            ? undefined
            : (previousById.get(incoming.id) ??
              db.getConversation(tenantId, incoming.id) ??
              undefined);
          const merged = mergeSyncedConversation(prev, incoming);
          mergedConversations.push(merged);
          if (!isInitialSync && hasNewerLastMessage(prev, merged)) {
            refreshedConversationIds.add(merged.id);
          }
        }
        db.upsertConversations(mergedConversations);
        for (const [conversationId, receipts] of convSync.readReceiptsByConversation) {
          const receiptsChanged = db.upsertReadReceipts(tenantId, conversationId, receipts);
          if (receiptsChanged) {
            refreshedConversationIds.add(conversationId);
          }
        }
        for (const conversationId of refreshedConversationIds) {
          yield* PubSub.publish(changesHub, {
            _tag: "MessagesUpdated",
            tenantId,
            conversationId,
          });
        }
        yield* PubSub.publish(changesHub, {
          _tag: "ConversationsUpdated",
          tenantId,
          conversationIds: convSync.conversations.map((c) => c.id),
        });
        if (convSync.teams.length > 0) {
          db.upsertTeams(convSync.teams);
          yield* PubSub.publish(changesHub, { _tag: "TeamsUpdated", tenantId });
        }
      },
    );

    const syncConversationsAndTeams = Effect.fn("LiveTeamsService.syncConversationsAndTeams")(
      function* (tenantId: string) {
        const client = getClient(tenantId);
        const convSync = yield* Effect.tryPromise({
          try: () => client.syncConversationsAndTeams(80),
          catch: (cause) => toApiError("conversations.list", cause),
        });
        yield* applyConversationsAndTeams(tenantId, convSync);
        return convSync.conversations;
      },
    );

    const refreshConversationsAndTeams = Effect.fn("LiveTeamsService.refreshConversationsAndTeams")(
      function* (tenantId: string) {
        yield* syncConversationsAndTeams(tenantId);
        const nowIso = DateTime.formatIso(yield* DateTime.now);
        return yield* updateStatus({
          lastSyncAt: nowIso,
        });
      },
    );

    const fetchPresenceBatch = Effect.fn("LiveTeamsService.fetchPresenceBatch")(function* (
      tenantId: string,
      conversations: ReadonlyArray<Conversation>,
    ) {
      const startedAt = yield* Clock.currentTimeMillis;
      const lastFetchedAt = presenceBatchFetchedAt.get(tenantId);
      if (lastFetchedAt !== undefined && startedAt - lastFetchedAt < PRESENCE_BATCH_COOLDOWN_MS) {
        return;
      }
      presenceBatchFetchedAt.set(tenantId, startedAt);
      const client = getClient(tenantId);
      const dmMris: Array<string> = [];
      const seen = new Set<string>();
      for (const conv of conversations) {
        if (conv.kind === "dm" && conv.otherMri !== null && !seen.has(conv.otherMri)) {
          seen.add(conv.otherMri);
          dmMris.push(conv.otherMri);
          if (dmMris.length >= PRESENCE_BATCH_DM_LIMIT) break;
        }
      }
      const session = yield* Effect.tryPromise({
        try: () => client.ensureSession(),
        catch: (cause) => toApiError("auth.session", cause),
      }).pipe(Effect.orElseSucceed(() => null));
      if (session !== null && session.selfMri.length > 0 && !seen.has(session.selfMri)) {
        dmMris.push(session.selfMri);
      }
      if (dmMris.length === 0) {
        if (presenceBatchFetchedAt.get(tenantId) === startedAt) {
          if (lastFetchedAt === undefined) presenceBatchFetchedAt.delete(tenantId);
          else presenceBatchFetchedAt.set(tenantId, lastFetchedAt);
        }
        return;
      }
      const entries = yield* Effect.tryPromise({
        try: () => client.getPresence(dmMris),
        catch: (cause) => toApiError("presence.get", cause),
      }).pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<PresenceInfo>));
      if (entries.length > 0) {
        db.upsertPresence(tenantId, entries);
        const cachedAt = yield* Clock.currentTimeMillis;
        presenceBatchFetchedAt.set(tenantId, cachedAt);
        presenceBatchCachedAt.set(tenantId, cachedAt);
        for (const entry of entries) {
          presenceMriCachedAt.set(presenceCacheKey(tenantId, entry.mri), cachedAt);
        }
        yield* PubSub.publish(changesHub, {
          _tag: "PresenceUpdated",
          tenantId,
          mris: entries.map((entry) => entry.mri),
        });
      }
    });

    const preWarmRecentConversations = Effect.fn("LiveTeamsService.preWarmRecentConversations")(
      function* (tenantId: string, conversations: ReadonlyArray<Conversation>) {
        const sorted = [...conversations].sort((a, b) =>
          (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""),
        );
        const targets: Array<Conversation> = [];
        for (const conv of sorted) {
          if (db.getConversationMessagesSyncedAt(tenantId, conv.id) !== null) continue;
          targets.push(conv);
          if (targets.length >= PREWARM_CONVERSATION_LIMIT) break;
        }
        if (targets.length === 0) return;

        const client = getClient(tenantId);
        yield* Effect.forEach(
          targets,
          (conv) => {
            const key = conversationRefreshKey(tenantId, conv.id);
            if (
              inFlightMessageRefreshes.has(key) ||
              db.getConversationMessagesSyncedAt(tenantId, conv.id) !== null
            ) {
              return Effect.void;
            }
            inFlightMessageRefreshes.add(key);
            return Effect.gen(function* () {
              const fetchedResult = yield* Effect.tryPromise({
                try: () => client.listMessagesPage(conv.id, { pageSize: 60 }),
                catch: (cause) => toApiError("messages.list", cause),
              }).pipe(Effect.result);
              if (fetchedResult._tag === "Failure") return;
              db.upsertMessages(fetchedResult.success.messages);
              if (db.getConversationHistory(tenantId, conv.id) === null) {
                db.setConversationHistory(tenantId, conv.id, {
                  backwardLink: fetchedResult.success.backwardLink,
                  exhausted: fetchedResult.success.backwardLink === null,
                  syncedUpToAt: newestCreatedAt(fetchedResult.success.messages),
                  gapBackwardLink: null,
                  gapStopAt: null,
                  gapCursorAt: null,
                });
              }
              const syncedAt = DateTime.formatIso(yield* DateTime.now);
              db.markConversationMessagesSynced(tenantId, conv.id, syncedAt);
              lastSwrRefreshAt.set(key, yield* Clock.currentTimeMillis);
            }).pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  inFlightMessageRefreshes.delete(key);
                }),
              ),
              Effect.ignore,
            );
          },
          { concurrency: PREWARM_CONCURRENCY },
        );
      },
    );

    const runSyncTenant = Effect.fn("LiveTeamsService.runSyncTenant")(function* (tenantId: string) {
      if (!db.hasTenantData(tenantId)) {
        yield* updateStatus({ state: "syncing", detail: null });
      }
      const client = getClient(tenantId);
      const now = yield* DateTime.now;
      const startIso = DateTime.formatIso(DateTime.subtract(now, { days: 1 }));
      const endIso = DateTime.formatIso(DateTime.add(now, { days: 7 }));

      const [convSync, events, activityFeed] = yield* Effect.all(
        [
          Effect.tryPromise({
            try: () => client.syncConversationsAndTeams(80),
            catch: (cause) => toApiError("conversations.list", cause),
          }),
          Effect.tryPromise({
            try: () => client.listCalendarEvents(startIso, endIso),
            catch: (cause) => toApiError("calendar.list", cause),
          }).pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<CalendarEvent>)),
          Effect.tryPromise({
            try: () =>
              client.listActivityFeed(
                50,
                (conversationId) => db.getConversation(tenantId, conversationId)?.title ?? null,
              ),
            catch: (cause) => toApiError("activity.list", cause),
          }).pipe(Effect.orElseSucceed(() => ({ items: [], notificationsHorizonMs: 0 }))),
        ],
        { concurrency: "unbounded" },
      );

      yield* applyConversationsAndTeams(tenantId, convSync);
      yield* fetchPresenceBatch(tenantId, convSync.conversations).pipe(
        Effect.ignore,
        Effect.forkIn(layerScope),
      );

      if (events.length > 0) {
        db.upsertCalendarEvents(events);
        yield* PubSub.publish(changesHub, { _tag: "CalendarUpdated", tenantId });
      }

      if (activityFeed.items.length > 0) {
        const titleByConversationId = new Map<string, string>();
        for (const conv of convSync.conversations) {
          const trimmedTitle = conv.title.trim();
          if (trimmedTitle.length > 0) {
            titleByConversationId.set(conv.id, trimmedTitle);
          }
        }
        const enrichedActivity = activityFeed.items.map((item) => {
          const currentTitle = item.conversationTitle.trim();
          if (currentTitle.length > 0 && currentTitle !== "Conversation") {
            return item;
          }
          const resolvedTitle =
            titleByConversationId.get(item.conversationId) ??
            db.getConversation(tenantId, item.conversationId)?.title.trim() ??
            "";
          return resolvedTitle.length > 0 ? { ...item, conversationTitle: resolvedTitle } : item;
        });
        db.upsertActivity(enrichedActivity);
      }
      if (activityFeed.notificationsHorizonMs > 0) {
        db.markActivityReadBefore(tenantId, activityFeed.notificationsHorizonMs);
      }
      if (activityFeed.items.length > 0 || activityFeed.notificationsHorizonMs > 0) {
        yield* PubSub.publish(changesHub, { _tag: "ActivityUpdated", tenantId });
      }

      syncedTenants.add(tenantId);
      if (!preWarmedTenants.has(tenantId)) {
        preWarmedTenants.add(tenantId);
        yield* preWarmRecentConversations(tenantId, convSync.conversations).pipe(
          Effect.ignore,
          Effect.forkIn(layerScope),
        );
      }

      const nowIso = DateTime.formatIso(yield* DateTime.now);
      return yield* updateStatus({
        state: "ready",
        lastSyncAt: nowIso,
        detail: null,
      });
    });

    const syncTenant = Effect.fn("LiveTeamsService.syncTenant")(function* (tenantId: string) {
      const deferred = yield* Effect.uninterruptible(
        Effect.gen(function* () {
          const existing = inFlightSyncs.get(tenantId);
          if (existing !== undefined) {
            return existing;
          }
          const created = yield* Deferred.make<EngineStatus, TeamsServiceError>();
          inFlightSyncs.set(tenantId, created);
          yield* runSyncTenant(tenantId).pipe(
            Effect.onExit((exit) =>
              Effect.sync(() => {
                if (inFlightSyncs.get(tenantId) === created) {
                  inFlightSyncs.delete(tenantId);
                }
              }).pipe(Effect.andThen(Deferred.done(created, exit)), Effect.asVoid),
            ),
            Effect.forkIn(layerScope),
          );
          return created;
        }),
      );
      return yield* Deferred.await(deferred);
    });

    const processRealtimeEvents = Effect.fn("LiveTeamsService.processRealtimeEvents")(function* (
      tenantId: string,
      events: ReadonlyArray<TrouterDomainEvent>,
    ) {
      if (events.length === 0) return;
      const client = getClient(tenantId);
      const sessionResult = yield* Effect.tryPromise({
        try: () => client.ensureSession(),
        catch: (cause) => toApiError("auth.session", cause),
      }).pipe(Effect.result);
      const selfMri = sessionResult._tag === "Success" ? sessionResult.success.selfMri : "";
      const nowMs = yield* Clock.currentTimeMillis;

      let needsConversationRefresh = false;
      for (const event of events) {
        const applied = applyRealtimeEvent({
          db,
          event,
          tenantId,
          selfMri,
          nowMs,
        });
        if (applied.needsConversationRefresh) {
          needsConversationRefresh = true;
        }
        for (const change of applied.changes) {
          yield* PubSub.publish(changesHub, change);
        }
      }

      if (needsConversationRefresh) {
        yield* syncConversationsAndTeams(tenantId).pipe(Effect.ignore);
      }
    });

    const pollSecondaryTenants = Effect.fn("LiveTeamsService.pollSecondaryTenants")(function* (
      activeTenantId: string,
    ) {
      const accountsResult = yield* listAccountsEffect.pipe(Effect.result);
      if (accountsResult._tag === "Failure") return;
      for (const account of accountsResult.success) {
        if (account.tenantId === activeTenantId) continue;
        const previousById = new Map(
          db
            .listConversations({ tenantId: account.tenantId, limit: 200 })
            .map((conv) => [conv.id, conv] as const),
        );
        const pollResult = yield* syncConversationsAndTeams(account.tenantId).pipe(Effect.result);
        const client = getClient(account.tenantId);
        const activityFeed = yield* Effect.tryPromise({
          try: () =>
            client.listActivityFeed(
              20,
              (conversationId) =>
                db.getConversation(account.tenantId, conversationId)?.title ?? null,
            ),
          catch: (cause) => toApiError("activity.list", cause),
        }).pipe(Effect.orElseSucceed(() => ({ items: [], notificationsHorizonMs: 0 })));
        if (activityFeed.items.length > 0) {
          db.upsertActivity(activityFeed.items);
        }
        if (activityFeed.notificationsHorizonMs > 0) {
          db.markActivityReadBefore(account.tenantId, activityFeed.notificationsHorizonMs);
        }
        if (activityFeed.items.length > 0 || activityFeed.notificationsHorizonMs > 0) {
          yield* PubSub.publish(changesHub, {
            _tag: "ActivityUpdated",
            tenantId: account.tenantId,
          });
        }
        if (pollResult._tag === "Failure" || previousById.size === 0) continue;
        const sessionResult = yield* Effect.tryPromise({
          try: () => client.ensureSession(),
          catch: (cause) => toApiError("auth.session", cause),
        }).pipe(Effect.result);
        const selfMri =
          sessionResult._tag === "Success"
            ? sessionResult.success.selfMri
            : canonicalUserMri(account.skypeId);
        const updatedConversations = db.listConversations({
          tenantId: account.tenantId,
          limit: 200,
        });
        let detailFetches = 0;
        for (const conv of updatedConversations) {
          if (!conv.isUnread || conv.muted || conv.lastMessageAt === null) continue;
          const prev = previousById.get(conv.id);
          if (
            prev !== undefined &&
            prev.lastMessageAt !== null &&
            conv.lastMessageAt <= prev.lastMessageAt
          ) {
            continue;
          }
          let resolvedMessage: Message | null = null;
          if (detailFetches < 5) {
            detailFetches += 1;
            const latestPage = yield* Effect.tryPromise({
              try: () => client.listMessagesPage(conv.id, { pageSize: 10 }),
              catch: (cause) => toApiError("messages.list", cause),
            }).pipe(Effect.result);
            if (latestPage._tag === "Success") {
              db.upsertMessages(latestPage.success.messages);
              for (const msg of latestPage.success.messages) {
                if (msg.isSelf || msg.deleted) continue;
                if (prev?.lastMessageAt && msg.createdAt <= prev.lastMessageAt) continue;
                if (resolvedMessage === null || msg.createdAt > resolvedMessage.createdAt) {
                  resolvedMessage = msg;
                }
              }
            }
          }
          const matchingMention = activityFeed.items.find(
            (item) =>
              item.conversationId === conv.id &&
              item.kind === "mention" &&
              item.isUnread &&
              (prev?.lastMessageAt === null ||
                prev?.lastMessageAt === undefined ||
                item.createdAt > prev.lastMessageAt),
          );
          const conversationTitle = conv.teamName ? `${conv.teamName} / ${conv.title}` : conv.title;
          let incoming: IncomingMessageNotice;
          if (resolvedMessage !== null) {
            incoming = {
              messageId: resolvedMessage.id,
              rootMessageId: resolvedMessage.rootMessageId,
              fromDisplayName: resolvedMessage.fromDisplayName,
              preview: normalizePreviewText(
                resolvedMessage.plainText || conv.lastMessageText || "New message",
              ),
              isSelf: false,
              mentionsSelf:
                resolvedMessage.mentions.some((m) => m.mri === selfMri) ||
                matchingMention !== undefined,
              conversationTitle,
            };
          } else if (matchingMention !== undefined) {
            incoming = {
              messageId: matchingMention.messageId,
              rootMessageId: matchingMention.rootMessageId ?? null,
              fromDisplayName: matchingMention.actorName || (conv.lastMessageFrom ?? conv.title),
              preview: matchingMention.preview || conv.lastMessageText || "New message",
              isSelf: false,
              mentionsSelf: true,
              conversationTitle,
            };
          } else {
            incoming = {
              messageId: `${conv.id}:${conv.lastMessageAt}`,
              fromDisplayName: conv.lastMessageFrom ?? conv.title,
              preview: conv.lastMessageText || "New message",
              isSelf: false,
              mentionsSelf: false,
              syntheticMessageId: true,
              conversationTitle,
            };
          }
          yield* PubSub.publish(changesHub, {
            _tag: "MessagesUpdated",
            tenantId: account.tenantId,
            conversationId: conv.id,
            incoming,
          });
        }
      }
    });

    const wakeSnoozesForTenant = Effect.fn("LiveTeamsService.wakeSnoozes")(function* (
      tenantId: string,
    ) {
      const nowIso = DateTime.formatIso(yield* DateTime.now);
      const woken = db.wakeExpiredSnoozes(tenantId, nowIso);
      if (woken.length === 0) return;
      for (const conv of woken) {
        yield* PubSub.publish(changesHub, {
          _tag: "SnoozeExpired",
          tenantId,
          conversationId: conv.id,
          title: conv.title,
        });
      }
      yield* PubSub.publish(changesHub, {
        _tag: "ConversationsUpdated",
        tenantId,
        conversationIds: woken.map((c) => c.id),
      });
    });

    const ensureTrouterForTenant = (tenantId: string) => {
      if (activeTrouter?.tenantId === tenantId) return;
      if (activeTrouter !== null) {
        trouterConnectedTenants.delete(activeTrouter.tenantId);
        trouterVerifiedTenants.delete(activeTrouter.tenantId);
        activeTrouter.client.stop();
        activeTrouter = null;
      }
      const apiClient = getClient(tenantId);
      const trouter = new TrouterClient({
        apiClient,
        conversationTitleLookup: (conversationId) =>
          db.getConversation(tenantId, conversationId)?.title ?? null,
        onEvents: (events) => {
          Queue.offerUnsafe(trouterQueue, { _tag: "Events", tenantId, events });
        },
        onConnectionChange: (connected) => {
          Queue.offerUnsafe(trouterQueue, { _tag: "Connection", tenantId, connected });
        },
        onVerified: () => {
          Queue.offerUnsafe(trouterQueue, { _tag: "Verified", tenantId });
        },
        onMessageLoss: () => {
          Queue.offerUnsafe(trouterQueue, { _tag: "MessageLoss", tenantId });
        },
      });
      activeTrouter = { tenantId, client: trouter };
      trouter.start();
    };

    const trouterConsumerLoop = Effect.gen(function* () {
      const signal = yield* Queue.take(trouterQueue);
      if (signal._tag === "Connection") {
        if (signal.connected) {
          trouterConnectedTenants.add(signal.tenantId);
          if (trouterNeedsCatchupTenants.delete(signal.tenantId)) {
            yield* Effect.forkIn(syncTenant(signal.tenantId).pipe(Effect.ignore), layerScope);
          }
        } else {
          trouterConnectedTenants.delete(signal.tenantId);
          trouterVerifiedTenants.delete(signal.tenantId);
          if (syncedTenants.has(signal.tenantId)) {
            trouterNeedsCatchupTenants.add(signal.tenantId);
          }
        }
        const status = yield* Ref.get(statusRef);
        if (status.activeTenantId === signal.tenantId) {
          yield* updateStatus({ realtimeConnected: signal.connected });
        }
      } else if (signal._tag === "Verified") {
        trouterVerifiedTenants.add(signal.tenantId);
      } else if (signal._tag === "MessageLoss") {
        yield* Effect.forkIn(syncTenant(signal.tenantId).pipe(Effect.ignore), layerScope);
      } else {
        yield* processRealtimeEvents(signal.tenantId, signal.events).pipe(Effect.ignore);
      }
    });

    yield* Effect.forkScoped(Effect.forever(trouterConsumerLoop).pipe(Effect.ignore));
    const backgroundLoop = Effect.gen(function* () {
      backgroundTicks += 1;
      const tenantResult = yield* resolveTenant().pipe(Effect.result);
      if (tenantResult._tag === "Failure") {
        yield* updateStatus({
          state: "needsTeams",
          realtimeConnected: false,
          detail: tenantResult.failure.message,
        });
        return;
      }
      const tenantId = tenantResult.success;

      if (!syncedTenants.has(tenantId)) {
        if (db.hasTenantData(tenantId)) {
          yield* updateStatus({ state: "ready", detail: null });
        }
        const syncResult = yield* syncTenant(tenantId).pipe(Effect.result);
        if (syncResult._tag === "Failure") {
          yield* updateStatus({
            state: "error",
            realtimeConnected: false,
            detail: syncResult.failure.message,
          });
          return;
        }
      }

      ensureTrouterForTenant(tenantId);

      if (trouterConnectedTenants.has(tenantId) && trouterVerifiedTenants.has(tenantId)) {
        if (backgroundTicks % 20 === 0) {
          yield* syncTenant(tenantId).pipe(Effect.ignore);
        }
        return;
      }

      const client = getClient(tenantId);
      const eventsResult = yield* Effect.tryPromise({
        try: () => client.pollEvents(),
        catch: (cause) => toApiError("realtime.poll", cause),
      }).pipe(Effect.result);
      if (eventsResult._tag === "Success") {
        if (!eventsResult.success.supported) {
          const previousTicks = fallbackPollTicks.get(tenantId);
          if (previousTicks === undefined) {
            fallbackPollTicks.set(tenantId, 0);
            if (!trouterConnectedTenants.has(tenantId)) {
              yield* updateStatus({ realtimeConnected: false });
            }
            return;
          }
          const ticks = previousTicks + 1;
          if (ticks >= 2) {
            fallbackPollTicks.set(tenantId, 0);
            yield* refreshConversationsAndTeams(tenantId).pipe(Effect.ignore);
          } else {
            fallbackPollTicks.set(tenantId, ticks);
          }
          return;
        }
        yield* updateStatus({ realtimeConnected: true });
        if (eventsResult.success.events.length > 0) {
          const sessionResult = yield* Effect.tryPromise({
            try: () => client.ensureSession(),
            catch: (cause) => toApiError("auth.session", cause),
          }).pipe(Effect.result);
          const selfMri = sessionResult._tag === "Success" ? sessionResult.success.selfMri : "";
          const parsed = parseTeamsEventPayload({
            payload: eventsResult.success.events,
            tenantId,
            selfMri,
            conversationTitleLookup: (conversationId) =>
              db.getConversation(tenantId, conversationId)?.title ?? null,
          });
          if (parsed.length > 0) {
            yield* processRealtimeEvents(tenantId, parsed);
          } else {
            yield* syncTenant(tenantId).pipe(Effect.ignore);
          }
        }
      } else {
        client.resetPollEndpoint();
        syncedTenants.delete(tenantId);
        if (!trouterConnectedTenants.has(tenantId)) {
          yield* updateStatus({ realtimeConnected: false });
        }
      }
    });

    const snoozeWakeLoop = Effect.gen(function* () {
      const accountsResult = yield* listAccountsEffect.pipe(Effect.result);
      if (accountsResult._tag === "Success" && accountsResult.success.length > 0) {
        for (const account of accountsResult.success) {
          yield* wakeSnoozesForTenant(account.tenantId);
        }
        return;
      }
      const tenantResult = yield* resolveTenant().pipe(Effect.result);
      if (tenantResult._tag === "Success") {
        yield* wakeSnoozesForTenant(tenantResult.success);
      }
    });

    const secondaryPollLoop = Effect.gen(function* () {
      const status = yield* Ref.get(statusRef);
      if (status.activeTenantId === null) return;
      yield* pollSecondaryTenants(status.activeTenantId);
    });

    yield* Effect.forkScoped(
      backgroundLoop.pipe(Effect.repeat(Schedule.spaced("15 seconds")), Effect.ignore),
    );
    yield* Effect.forkScoped(
      Effect.sleep("60 seconds").pipe(
        Effect.andThen(secondaryPollLoop.pipe(Effect.repeat(Schedule.spaced("60 seconds")))),
        Effect.ignore,
      ),
    );
    yield* Effect.forkScoped(
      snoozeWakeLoop.pipe(Effect.repeat(Schedule.spaced("15 seconds")), Effect.ignore),
    );

    return TeamsService.of({
      getStatus: Ref.get(statusRef),
      statusChanges: Stream.fromEffect(Ref.get(statusRef)).pipe(
        Stream.concat(Stream.fromPubSub(statusHub)),
      ),
      syncNow: resolveTenant().pipe(Effect.flatMap(syncTenant)),
      reconnectRealtime: resolveTenant().pipe(
        Effect.flatMap((tenantId) =>
          Effect.gen(function* () {
            getClient(tenantId).resetPollEndpoint();
            if (activeTrouter?.tenantId === tenantId) {
              activeTrouter.client.reconnectNow();
            } else {
              ensureTrouterForTenant(tenantId);
            }
            return yield* syncTenant(tenantId);
          }),
        ),
      ),
      listAccounts: listAccountsEffect,

      switchAccount: Effect.fn("TeamsService.switchAccount")(function* (input) {
        const accounts = yield* listAccountsEffect;
        if (!accounts.some((account) => account.tenantId === input.tenantId)) {
          return yield* new TenantMismatchError({
            expectedTenantId: input.tenantId,
            reason: `Tenant "${input.tenantId}" is not a signed-in Teams account.`,
          });
        }
        const hasCachedData = db.hasTenantData(input.tenantId);
        const nextStatus = yield* updateStatus({
          activeTenantId: input.tenantId,
          realtimeConnected: false,
          ...(hasCachedData ? { state: "ready" as const, detail: null } : {}),
        });
        yield* PubSub.publish(changesHub, { _tag: "AccountsUpdated" });
        ensureTrouterForTenant(input.tenantId);
        if (hasCachedData) {
          yield* syncTenant(input.tenantId).pipe(Effect.ignore, Effect.forkIn(layerScope));
          return nextStatus;
        }
        return yield* syncTenant(input.tenantId);
      }),

      getCounts: Effect.fn("TeamsService.getCounts")(function* (input) {
        const tenantId = yield* resolveTenant(input?.tenantId);
        const now = yield* DateTime.now;
        return db.getCounts(
          tenantId,
          DateTime.formatIso(now),
          DateTime.formatIso(DateTime.startOf(now, "day")),
          DateTime.formatIso(DateTime.endOf(now, "day")),
        );
      }),

      listConversations: Effect.fn("TeamsService.listConversations")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        const nowIso = DateTime.formatIso(yield* DateTime.now);
        return db.listConversations({
          tenantId,
          filter: input.filter,
          kinds: input.kinds,
          query: input.query,
          limit: input.limit,
          nowIso,
        });
      }),

      getConversation: Effect.fn("TeamsService.getConversation")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        const found = db.getConversation(tenantId, input.conversationId);
        if (found === null) {
          return yield* new ConversationNotFoundError({ conversationId: input.conversationId });
        }
        return found;
      }),

      createChat: Effect.fn("TeamsService.createChat")(function* (input) {
        yield* requireWritable("conversations.create");
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const client = getClient(tenantId);
        const threadId = yield* Effect.tryPromise({
          try: () => client.createChat({ memberMris: input.memberMris, topic: input.topic }),
          catch: (cause) => toApiError("conversations.create", cause),
        });
        yield* syncTenant(tenantId);
        const created = db.getConversation(tenantId, threadId);
        if (created !== null) return created;
        const nowIso = DateTime.formatIso(yield* DateTime.now);
        const fallback: Conversation = {
          id: threadId,
          tenantId,
          kind: input.memberMris.length === 1 && !input.topic ? "dm" : "group",
          title: input.topic?.trim() || "New Chat",
          teamId: null,
          teamName: null,
          channelName: null,
          lastMessageText: "",
          lastMessageAt: nowIso,
          lastMessageFrom: null,
          unreadCount: 0,
          isUnread: false,
          favorite: false,
          muted: false,
          saved: false,
          snoozedUntil: null,
          memberCount: input.memberMris.length + 1,
          members: [],
          otherMri: input.memberMris.length === 1 ? (input.memberMris[0] ?? null) : null,
          consumptionHorizon: null,
        };
        db.upsertConversations([fallback]);
        return fallback;
      }),

      markConversationRead: Effect.fn("TeamsService.markConversationRead")(function* (input) {
        yield* requireWritable("conversations.markRead");
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const existing = yield* requireConversationInTenant(db, tenantId, input.conversationId);
        const client = getClient(tenantId);
        const nowMs = yield* Clock.currentTimeMillis;
        const lastMs = existing.lastMessageAt ? Date.parse(existing.lastMessageAt) : nowMs;
        yield* Effect.tryPromise({
          try: () => client.markConversationRead(input.conversationId, input.read, lastMs),
          catch: (cause) => toApiError("conversations.markRead", cause),
        });
        const updated: Conversation = {
          ...existing,
          isUnread: !input.read,
          unreadCount: input.read ? 0 : Math.max(1, existing.unreadCount),
        };
        if (input.read) {
          db.clearConversationSnoozeWoken(tenantId, input.conversationId);
        }
        db.upsertConversations([updated]);
        if (input.read) {
          const clearedActivity = db.markActivityReadForConversation(
            tenantId,
            input.conversationId,
          );
          if (clearedActivity > 0) {
            yield* PubSub.publish(changesHub, { _tag: "ActivityUpdated", tenantId });
          }
        }
        yield* PubSub.publish(changesHub, {
          _tag: "ConversationsUpdated",
          tenantId,
          conversationIds: [existing.id],
        });
        return updated;
      }),

      setFavorite: Effect.fn("TeamsService.setFavorite")(function* (input) {
        yield* requireWritable("conversations.setFavorite");
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const existing = yield* requireConversationInTenant(db, tenantId, input.conversationId);
        const client = getClient(tenantId);
        yield* Effect.tryPromise({
          try: () => client.setFavorite(input.conversationId, input.favorite),
          catch: (cause) => toApiError("conversations.setFavorite", cause),
        });
        const updated: Conversation = { ...existing, favorite: input.favorite };
        db.upsertConversations([updated]);
        yield* PubSub.publish(changesHub, {
          _tag: "ConversationsUpdated",
          tenantId,
          conversationIds: [existing.id],
        });
        return updated;
      }),

      setMuted: Effect.fn("TeamsService.setMuted")(function* (input) {
        yield* requireWritable("conversations.setMuted");
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const existing = yield* requireConversationInTenant(db, tenantId, input.conversationId);
        const client = getClient(tenantId);
        yield* Effect.tryPromise({
          try: () => client.setMuted(input.conversationId, input.muted),
          catch: (cause) => toApiError("conversations.setMuted", cause),
        });
        const updated: Conversation = { ...existing, muted: input.muted };
        db.upsertConversations([updated]);
        yield* PubSub.publish(changesHub, {
          _tag: "ConversationsUpdated",
          tenantId,
          conversationIds: [existing.id],
        });
        return updated;
      }),

      setSaved: Effect.fn("TeamsService.setSaved")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const existing = yield* requireConversationInTenant(db, tenantId, input.conversationId);
        db.setConversationSaved(tenantId, input.conversationId, input.saved);
        const updated: Conversation = { ...existing, saved: input.saved };
        yield* PubSub.publish(changesHub, {
          _tag: "ConversationsUpdated",
          tenantId,
          conversationIds: [existing.id],
        });
        return updated;
      }),

      snoozeConversation: Effect.fn("TeamsService.snoozeConversation")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const existing = yield* requireConversationInTenant(db, tenantId, input.conversationId);
        db.setConversationSnoozed(tenantId, input.conversationId, input.until);
        const updated = db.getConversation(tenantId, input.conversationId) ?? {
          ...existing,
          snoozedUntil: input.until,
        };
        yield* PubSub.publish(changesHub, {
          _tag: "ConversationsUpdated",
          tenantId,
          conversationIds: [existing.id],
        });
        return updated;
      }),

      listMessages: Effect.fn("TeamsService.listMessages")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        const limit = Math.max(1, Math.min(input.limit ?? 50, 200));
        const client = getClient(tenantId);
        const key = conversationRefreshKey(tenantId, input.conversationId);
        let history = db.getConversationHistory(tenantId, input.conversationId);

        const openGap = () => {
          if (input.rootMessageId !== undefined || history === null) return null;
          const { gapBackwardLink, gapStopAt, gapCursorAt } = history;
          if (gapBackwardLink === null || gapStopAt === null || gapCursorAt === null) return null;
          return { backwardLink: gapBackwardLink, stopAt: gapStopAt, cursorAt: gapCursorAt };
        };

        const readCachedPage = (options?: { readonly ignoreGap?: boolean }) =>
          db.listMessagesPage({
            tenantId,
            conversationId: input.conversationId,
            rootMessageId: input.rootMessageId,
            before: input.before,
            minCreatedAt: options?.ignoreGap ? undefined : openGap()?.cursorAt,
            limit,
          });

        const buildPageResult = (
          currentPage: CachedMessagesPage,
          currentHistory: ConversationHistoryState | null,
        ) => {
          const hasOpenGap =
            input.rootMessageId === undefined &&
            currentHistory !== null &&
            currentHistory.gapBackwardLink !== null &&
            currentHistory.gapStopAt !== null &&
            currentHistory.gapCursorAt !== null;
          const hasMore =
            input.rootMessageId !== undefined
              ? currentPage.hasMoreInCache
              : currentPage.hasMoreInCache ||
                hasOpenGap ||
                (currentHistory !== null &&
                  !currentHistory.exhausted &&
                  currentHistory.backwardLink !== null);
          return {
            messages: currentPage.messages,
            nextBefore: hasMore ? (currentPage.nextBefore ?? input.before ?? null) : null,
            hasMore,
            ...(input.rootMessageId === undefined
              ? { readReceipts: db.listReadReceipts(tenantId, input.conversationId) }
              : {}),
          };
        };

        const headHistoryAfterFetch = (
          existingHistory: ConversationHistoryState | null,
          messages: ReadonlyArray<Message>,
          nextBackward: string | null,
        ): ConversationHistoryState | null => {
          const fetchedNewestAt = newestCreatedAt(messages);
          if (existingHistory === null) {
            return {
              backwardLink: nextBackward,
              exhausted: nextBackward === null,
              syncedUpToAt: fetchedNewestAt,
              gapBackwardLink: null,
              gapStopAt: null,
              gapCursorAt: null,
            };
          }
          if (
            fetchedNewestAt !== null &&
            (existingHistory.syncedUpToAt === null ||
              fetchedNewestAt > existingHistory.syncedUpToAt)
          ) {
            return { ...existingHistory, syncedUpToAt: fetchedNewestAt };
          }
          return null;
        };

        const fetchRemote = Effect.fn("LiveTeamsService.listMessages.fetchRemote")(
          function* (options?: {
            readonly backwardLink?: string;
            readonly persistHistory?: boolean;
          }) {
            const backwardLink = options?.backwardLink;
            const persistHistory = options?.persistHistory ?? true;
            const remote = yield* Effect.tryPromise({
              try: () =>
                client.listMessagesPage(input.conversationId, {
                  pageSize: Math.max(limit, 60),
                  ...(backwardLink ? { backwardLink } : {}),
                }),
              catch: (cause) => toApiError("messages.list", cause),
            }).pipe(Effect.result);
            if (remote._tag === "Failure") return null;
            const upsertResult = db.upsertMessages(remote.success.messages);
            const nextBackward = remote.success.backwardLink;
            const existingHistory = db.getConversationHistory(tenantId, input.conversationId);
            let nextHistory = existingHistory;
            if (backwardLink !== undefined) {
              if (persistHistory) {
                const exhausted =
                  nextBackward === null ||
                  nextBackward === backwardLink ||
                  remote.success.messages.length === 0;
                const updated: ConversationHistoryState = {
                  backwardLink: exhausted ? null : nextBackward,
                  exhausted,
                  syncedUpToAt: existingHistory?.syncedUpToAt ?? null,
                  gapBackwardLink: null,
                  gapStopAt: null,
                  gapCursorAt: null,
                };
                nextHistory = updated;
                db.setConversationHistory(tenantId, input.conversationId, updated);
              }
              return {
                history: nextHistory,
                messages: remote.success.messages,
                backwardLink: nextBackward,
                changed: upsertResult.changed,
              };
            }
            const syncedNow = DateTime.formatIso(yield* DateTime.now);
            db.markConversationMessagesSynced(tenantId, input.conversationId, syncedNow);
            lastSwrRefreshAt.set(key, yield* Clock.currentTimeMillis);
            if (persistHistory) {
              const updated = headHistoryAfterFetch(
                existingHistory,
                remote.success.messages,
                nextBackward,
              );
              if (updated !== null) {
                nextHistory = updated;
                db.setConversationHistory(tenantId, input.conversationId, updated);
              }
            }
            return {
              history: nextHistory,
              messages: remote.success.messages,
              backwardLink: nextBackward,
              changed: upsertResult.changed,
            };
          },
        );

        const bridgeOfflineGap = Effect.fn("LiveTeamsService.bridgeOfflineGap")(function* (
          stopAt: string,
          initialOldestAt: string | null,
          initialBackwardLink: string | null,
        ) {
          let bridgeLink = initialBackwardLink;
          let oldestFetchedAt = initialOldestAt;
          let bridgeFetches = 0;
          let changed = false;
          while (
            oldestFetchedAt !== null &&
            oldestFetchedAt > stopAt &&
            bridgeLink !== null &&
            bridgeFetches < 2
          ) {
            bridgeFetches += 1;
            const gapPage = yield* fetchRemote({
              backwardLink: bridgeLink,
              persistHistory: false,
            });
            if (gapPage === null) break;
            if (gapPage.changed) changed = true;
            const pageOldest = oldestCreatedAt(gapPage.messages);
            if (pageOldest !== null && pageOldest < oldestFetchedAt) {
              oldestFetchedAt = pageOldest;
            }
            bridgeLink =
              gapPage.backwardLink === null || gapPage.backwardLink === bridgeLink
                ? null
                : gapPage.backwardLink;
          }

          const hasRemainingGap =
            oldestFetchedAt !== null && oldestFetchedAt > stopAt && bridgeLink !== null;
          const currentHistory = db.getConversationHistory(tenantId, input.conversationId);
          const nextHistory: ConversationHistoryState = {
            backwardLink: currentHistory?.backwardLink ?? null,
            exhausted: currentHistory?.exhausted ?? false,
            syncedUpToAt: currentHistory?.syncedUpToAt ?? null,
            gapBackwardLink: hasRemainingGap ? bridgeLink : null,
            gapStopAt: hasRemainingGap ? stopAt : null,
            gapCursorAt: hasRemainingGap ? oldestFetchedAt : null,
          };
          db.setConversationHistory(tenantId, input.conversationId, nextHistory);
          return { history: nextHistory, changed };
        });

        let page: CachedMessagesPage;

        if (input.before === undefined) {
          const syncedAt = db.getConversationMessagesSyncedAt(tenantId, input.conversationId);
          if (syncedAt !== null) {
            page = readCachedPage();
            const nowMs = yield* Clock.currentTimeMillis;
            const lastRefresh = lastSwrRefreshAt.get(key) ?? 0;
            if (!inFlightMessageRefreshes.has(key) && nowMs - lastRefresh >= SWR_COOLDOWN_MS) {
              inFlightMessageRefreshes.add(key);
              const previousSyncedAt =
                input.rootMessageId === undefined
                  ? (history?.syncedUpToAt ??
                    readCachedPage({ ignoreGap: true }).messages.at(-1)?.createdAt ??
                    null)
                  : null;
              const refresh = Effect.gen(function* () {
                const outcome = yield* fetchRemote({
                  persistHistory: input.rootMessageId === undefined,
                });
                if (outcome === null) return;
                let changed = outcome.changed;
                const initialOldestAt = oldestCreatedAt(outcome.messages);
                if (
                  input.rootMessageId === undefined &&
                  previousSyncedAt !== null &&
                  initialOldestAt !== null &&
                  initialOldestAt > previousSyncedAt
                ) {
                  const existingGapStop =
                    outcome.history !== null ? outcome.history.gapStopAt : null;
                  const stopAt =
                    existingGapStop !== null && existingGapStop < previousSyncedAt
                      ? existingGapStop
                      : previousSyncedAt;
                  const bridged = yield* bridgeOfflineGap(
                    stopAt,
                    initialOldestAt,
                    outcome.backwardLink,
                  );
                  if (bridged.changed) changed = true;
                }
                if (changed) {
                  yield* PubSub.publish(changesHub, {
                    _tag: "MessagesUpdated",
                    tenantId,
                    conversationId: input.conversationId,
                  });
                }
              }).pipe(
                Effect.ensuring(
                  Effect.sync(() => {
                    inFlightMessageRefreshes.delete(key);
                  }),
                ),
                Effect.ignore,
              );
              yield* Effect.forkIn(refresh, layerScope);
            }
            return buildPageResult(page, history);
          }

          const previousSyncedAt =
            input.rootMessageId === undefined
              ? (history?.syncedUpToAt ??
                readCachedPage({ ignoreGap: true }).messages.at(-1)?.createdAt ??
                null)
              : null;
          const initial = yield* fetchRemote({
            persistHistory: input.rootMessageId === undefined,
          });
          if (initial !== null) {
            history = initial.history;
            const initialOldestAt = oldestCreatedAt(initial.messages);
            if (
              input.rootMessageId === undefined &&
              previousSyncedAt !== null &&
              initialOldestAt !== null &&
              initialOldestAt > previousSyncedAt
            ) {
              const existingGapStop = history !== null ? history.gapStopAt : null;
              const stopAt =
                existingGapStop !== null && existingGapStop < previousSyncedAt
                  ? existingGapStop
                  : previousSyncedAt;
              const bridged = yield* bridgeOfflineGap(
                stopAt,
                initialOldestAt,
                initial.backwardLink,
              );
              history = bridged.history;
            }
          }
          page = readCachedPage();
          return buildPageResult(page, history);
        }

        page = readCachedPage();
        if (input.rootMessageId === undefined) {
          const gap = openGap();
          if (page.messages.length < limit && gap !== null) {
            const bridged = yield* bridgeOfflineGap(gap.stopAt, gap.cursorAt, gap.backwardLink);
            history = bridged.history;
            page = readCachedPage();
          }
          if (
            openGap() === null &&
            page.messages.length < limit &&
            !(history?.exhausted ?? false)
          ) {
            if (history === null) {
              const outcome = yield* fetchRemote();
              if (outcome !== null) history = outcome.history;
              page = readCachedPage();
            }
            let fetches = 0;
            while (
              fetches < 2 &&
              page.messages.length < limit &&
              history !== null &&
              !history.exhausted &&
              history.backwardLink !== null
            ) {
              fetches += 1;
              const outcome = yield* fetchRemote({ backwardLink: history.backwardLink });
              if (outcome === null) break;
              history = outcome.history;
              page = readCachedPage();
            }
          }
        }

        return buildPageResult(page, history);
      }),

      sendTyping: Effect.fn("TeamsService.sendTyping")(function* (input) {
        if (isReadOnly) return { sent: false };
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        yield* resolveConversationForSend(tenantId, input.conversationId);
        const client = getClient(tenantId);
        const outcome = yield* Effect.tryPromise({
          try: () => client.sendTyping(input.conversationId),
          catch: (cause) => toApiError("messages.sendTyping", cause),
        }).pipe(Effect.result);
        return { sent: outcome._tag === "Success" };
      }),

      sendMessage: Effect.fn("TeamsService.sendMessage")(function* (input) {
        yield* requireWritable("messages.send");
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        yield* resolveConversationForSend(tenantId, input.conversationId);
        const client = getClient(tenantId);
        const session = yield* Effect.tryPromise({
          try: () => client.ensureSession(),
          catch: (cause) => toApiError("auth.session", cause),
        });
        const quotedSource =
          input.replyToMessageId !== undefined
            ? db.getMessage(tenantId, input.conversationId, input.replyToMessageId)
            : null;
        const sent = yield* Effect.tryPromise({
          try: () =>
            client.sendMessage({
              conversationId: input.conversationId,
              content: input.content,
              format: input.format ?? "text",
              displayName: displayNameFromUpn(session.upn),
              subject: input.subject,
              rootMessageId: input.rootMessageId,
              quote:
                quotedSource === null
                  ? undefined
                  : {
                      messageId: quotedSource.id,
                      authorName: quotedSource.fromDisplayName,
                      text: quotedSource.plainText,
                    },
              mentions: input.mentions,
              clientMessageId: input.clientMessageId,
            }),
          catch: (cause) => toApiError("messages.send", cause),
        });
        const plainText =
          (input.format ?? "text") === "html" ? htmlToPlainText(input.content) : input.content;
        const baseHtml =
          (input.format ?? "text") === "html" ? input.content : `<p>${escapeHtml(plainText)}</p>`;
        const mentionResult = injectTeamsMentionMarkup(baseHtml, input.mentions ?? []);
        const normalizedSubject = input.subject?.trim() || null;
        const normalizedClientMessageId = input.clientMessageId?.trim() || null;
        const message: Message = {
          id: sent.id,
          conversationId: input.conversationId,
          tenantId,
          rootMessageId: input.rootMessageId ?? null,
          subject: normalizedSubject,
          fromMri: session.selfMri,
          fromDisplayName: displayNameFromUpn(session.upn),
          contentHtml: mentionResult.html,
          plainText,
          messageType: "RichText/Html",
          createdAt: sent.createdAt,
          editedAt: null,
          deleted: false,
          isSelf: true,
          pinned: false,
          bookmarked: false,
          reactions: [],
          attachments: [],
          cards: [],
          quote:
            quotedSource === null
              ? null
              : {
                  messageId: quotedSource.id,
                  authorName: quotedSource.fromDisplayName,
                  content: normalizePreviewText(quotedSource.plainText, 240),
                  timestamp: quotedSource.createdAt,
                },
          mentions: mentionResult.activeMentions,
          replyCount: 0,
          readByCount: 1,
          clientMessageId: normalizedClientMessageId,
        };
        db.upsertMessages([message]);
        db.clearConversationSnoozeWoken(tenantId, input.conversationId);
        yield* PubSub.publish(changesHub, {
          _tag: "MessagesUpdated",
          tenantId,
          conversationId: input.conversationId,
        });
        return message;
      }),

      sendAttachment: Effect.fn("TeamsService.sendAttachment")(function* (input) {
        yield* requireWritable("messages.sendAttachment");
        const bytes = Buffer.from(input.dataBase64, "base64");
        if (bytes.byteLength > MAX_ATTACHMENT_BYTES) {
          return yield* new InvalidInputError({
            reason: "Attachment exceeds the 25 MB upload limit.",
          });
        }
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const conversation = yield* resolveConversationForSend(tenantId, input.conversationId);
        const client = getClient(tenantId);
        const session = yield* Effect.tryPromise({
          try: () => client.ensureSession(),
          catch: (cause) => toApiError("auth.session", cause),
        });
        const participants =
          conversation && conversation.members.length > 0
            ? conversation.members.map((m) => m.mri)
            : [session.selfMri];
        const sent = yield* Effect.tryPromise({
          try: () =>
            client.sendAttachment({
              conversationId: input.conversationId,
              fileName: input.fileName,
              mimeType: input.mimeType,
              bytes,
              displayName: displayNameFromUpn(session.upn),
              participantIds: participants,
              caption: input.caption,
              rootMessageId: input.rootMessageId,
            }),
          catch: (cause) => toApiError("messages.sendAttachment", cause),
        });
        const caption = input.caption?.trim() || "";
        const message: Message = {
          id: sent.id,
          conversationId: input.conversationId,
          tenantId,
          rootMessageId: input.rootMessageId ?? null,
          subject: null,
          fromMri: session.selfMri,
          fromDisplayName: displayNameFromUpn(session.upn),
          contentHtml: caption.length > 0 ? `<p>${escapeHtml(caption)}</p>` : "",
          plainText: caption || input.fileName,
          messageType: "RichText/Html",
          createdAt: sent.createdAt,
          editedAt: null,
          deleted: false,
          isSelf: true,
          pinned: false,
          bookmarked: false,
          reactions: [],
          attachments: [
            {
              id: sent.id,
              name: input.fileName,
              contentType: input.mimeType,
              url: sent.url,
              isImage: input.mimeType.startsWith("image/"),
              sizeBytes: bytes.byteLength,
            },
          ],
          cards: [],
          quote: null,
          mentions: [],
          replyCount: 0,
          readByCount: 1,
        };
        db.upsertMessages([message]);
        db.clearConversationSnoozeWoken(tenantId, input.conversationId);
        yield* PubSub.publish(changesHub, {
          _tag: "MessagesUpdated",
          tenantId,
          conversationId: input.conversationId,
        });
        return message;
      }),

      forwardMessage: Effect.fn("TeamsService.forwardMessage")(function* (input) {
        yield* requireWritable("messages.forward");
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const sourceConversation = yield* findConversationForWrite(
          db,
          tenantId,
          input.sourceConversationId,
        );
        yield* resolveConversationForSend(tenantId, input.targetConversationId);
        const sourceMessage = db.getMessage(tenantId, input.sourceConversationId, input.messageId);
        if (sourceMessage === null) {
          return yield* new MessageNotFoundError({
            conversationId: input.sourceConversationId,
            messageId: input.messageId,
          });
        }
        const client = getClient(tenantId);
        const session = yield* Effect.tryPromise({
          try: () => client.ensureSession(),
          catch: (cause) => toApiError("auth.session", cause),
        });
        const forwardedHtml = buildForwardedMessageHtml({
          originalAuthor: sourceMessage.fromDisplayName,
          sourceTitle: sourceConversation?.title ?? "Teams",
          originalText: sourceMessage.plainText,
          originalSubject: sourceMessage.subject,
          attachments: sourceMessage.attachments,
          cards: sourceMessage.cards,
          comment: input.comment,
        });
        const sent = yield* Effect.tryPromise({
          try: () =>
            client.sendMessage({
              conversationId: input.targetConversationId,
              content: forwardedHtml,
              format: "html",
              displayName: displayNameFromUpn(session.upn),
            }),
          catch: (cause) => toApiError("messages.forward", cause),
        });
        const message: Message = {
          id: sent.id,
          conversationId: input.targetConversationId,
          tenantId,
          rootMessageId: null,
          subject: null,
          fromMri: session.selfMri,
          fromDisplayName: displayNameFromUpn(session.upn),
          contentHtml: forwardedHtml,
          plainText: htmlToPlainText(forwardedHtml),
          messageType: "RichText/Html",
          createdAt: sent.createdAt,
          editedAt: null,
          deleted: false,
          isSelf: true,
          pinned: false,
          bookmarked: false,
          reactions: [],
          attachments: [],
          cards: [],
          quote: null,
          mentions: [],
          replyCount: 0,
          readByCount: 1,
        };
        db.upsertMessages([message]);
        yield* PubSub.publish(changesHub, {
          _tag: "MessagesUpdated",
          tenantId,
          conversationId: input.targetConversationId,
        });
        return message;
      }),

      editMessage: Effect.fn("TeamsService.editMessage")(function* (input) {
        yield* requireWritable("messages.edit");
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        yield* findConversationForWrite(db, tenantId, input.conversationId);
        const existing = db.getMessage(tenantId, input.conversationId, input.messageId);
        if (existing === null) {
          return yield* new MessageNotFoundError({
            conversationId: input.conversationId,
            messageId: input.messageId,
          });
        }
        const client = getClient(tenantId);
        yield* Effect.tryPromise({
          try: () =>
            client.editMessage({
              conversationId: input.conversationId,
              messageId: input.messageId,
              content: input.content,
              format: input.format ?? "text",
            }),
          catch: (cause) => toApiError("messages.edit", cause),
        });
        const nowIso = DateTime.formatIso(yield* DateTime.now);
        const plainText =
          (input.format ?? "text") === "html" ? htmlToPlainText(input.content) : input.content;
        const updated: Message = {
          ...existing,
          contentHtml:
            (input.format ?? "text") === "html" ? input.content : `<p>${escapeHtml(plainText)}</p>`,
          plainText,
          editedAt: nowIso,
        };
        db.upsertMessages([updated]);
        yield* PubSub.publish(changesHub, {
          _tag: "MessagesUpdated",
          tenantId,
          conversationId: input.conversationId,
        });
        return updated;
      }),

      deleteMessage: Effect.fn("TeamsService.deleteMessage")(function* (input) {
        yield* requireWritable("messages.delete");
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        yield* findConversationForWrite(db, tenantId, input.conversationId);
        const client = getClient(tenantId);
        yield* Effect.tryPromise({
          try: () => client.deleteMessage(input.conversationId, input.messageId),
          catch: (cause) => toApiError("messages.delete", cause),
        });
        db.markMessageDeleted(tenantId, input.conversationId, input.messageId);
        yield* PubSub.publish(changesHub, {
          _tag: "MessagesUpdated",
          tenantId,
          conversationId: input.conversationId,
        });
        return { deleted: true } as const;
      }),

      reactMessage: Effect.fn("TeamsService.reactMessage")(function* (input) {
        yield* requireWritable("messages.react");
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        yield* findConversationForWrite(db, tenantId, input.conversationId);
        const existing = db.getMessage(tenantId, input.conversationId, input.messageId);
        if (existing === null) {
          return yield* new MessageNotFoundError({
            conversationId: input.conversationId,
            messageId: input.messageId,
          });
        }
        const client = getClient(tenantId);
        const session = yield* Effect.tryPromise({
          try: () => client.ensureSession(),
          catch: (cause) => toApiError("auth.session", cause),
        });
        yield* Effect.tryPromise({
          try: () =>
            client.setReaction({
              conversationId: input.conversationId,
              messageId: input.messageId,
              reactionKey: input.reactionKey,
              action: input.action,
            }),
          catch: (cause) => toApiError("messages.react", cause),
        });
        const remaining = existing.reactions.filter((r) => r.key !== input.reactionKey);
        const current = existing.reactions.find((r) => r.key === input.reactionKey);
        const users = new Set(current?.userMris ?? []);
        if (input.action === "add") users.add(session.selfMri);
        else users.delete(session.selfMri);
        const updated: Message = {
          ...existing,
          reactions:
            users.size > 0
              ? [
                  ...remaining,
                  {
                    key: input.reactionKey,
                    count: users.size,
                    userMris: [...users],
                    selfReacted: users.has(session.selfMri),
                  },
                ]
              : remaining,
        };
        db.upsertMessages([updated]);
        yield* PubSub.publish(changesHub, {
          _tag: "MessagesUpdated",
          tenantId,
          conversationId: input.conversationId,
        });
        return updated;
      }),

      pinMessage: Effect.fn("TeamsService.pinMessage")(function* (input) {
        yield* requireWritable("messages.pin");
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        yield* findConversationForWrite(db, tenantId, input.conversationId);
        const existing = db.getMessage(tenantId, input.conversationId, input.messageId);
        if (existing === null) {
          return yield* new MessageNotFoundError({
            conversationId: input.conversationId,
            messageId: input.messageId,
          });
        }
        const client = getClient(tenantId);
        yield* Effect.tryPromise({
          try: () => client.setPinnedMessage(input.conversationId, input.messageId, input.pinned),
          catch: (cause) => toApiError("messages.pin", cause),
        });
        db.setMessagePinned(tenantId, input.conversationId, input.messageId, input.pinned);
        const updated: Message = { ...existing, pinned: input.pinned };
        yield* PubSub.publish(changesHub, {
          _tag: "MessagesUpdated",
          tenantId,
          conversationId: input.conversationId,
        });
        return updated;
      }),

      bookmarkMessage: Effect.fn("TeamsService.bookmarkMessage")(function* (input) {
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        yield* findConversationForWrite(db, tenantId, input.conversationId);
        const existing = db.getMessage(tenantId, input.conversationId, input.messageId);
        if (existing === null) {
          return yield* new MessageNotFoundError({
            conversationId: input.conversationId,
            messageId: input.messageId,
          });
        }
        db.setMessageBookmarked(tenantId, input.conversationId, input.messageId, input.bookmarked);
        const updated: Message = { ...existing, bookmarked: input.bookmarked };
        yield* PubSub.publish(changesHub, {
          _tag: "MessagesUpdated",
          tenantId,
          conversationId: input.conversationId,
        });
        return updated;
      }),

      listBookmarkedMessages: Effect.fn("TeamsService.listBookmarkedMessages")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        return db.listBookmarkedMessages(tenantId, input.limit);
      }),

      searchMessages: Effect.fn("TeamsService.searchMessages")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        return db.searchMessages({
          tenantId,
          query: input.query,
          conversationId: input.conversationId,
          limit: input.limit,
        });
      }),

      listTeams: Effect.fn("TeamsService.listTeams")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        return db.listTeams(tenantId);
      }),

      listCalendar: Effect.fn("TeamsService.listCalendar")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        return db.listCalendarEvents({
          tenantId,
          startAt: input.startAt,
          endAt: input.endAt,
        });
      }),

      rsvpMeeting: Effect.fn("TeamsService.rsvpMeeting")(function* (input) {
        yield* requireWritable("calendar.rsvp");
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const existing = yield* requireCalendarEventInTenant(db, tenantId, input.eventId);
        const client = getClient(tenantId);
        yield* Effect.tryPromise({
          try: () => client.rsvpCalendarEvent(input.eventId, input.action, input.comment),
          catch: (cause) => toApiError("calendar.rsvp", cause),
        });
        let responseStatus: CalendarEvent["responseStatus"] = "declined";
        if (input.action === "accept") {
          responseStatus = "accepted";
        } else if (input.action === "tentative") {
          responseStatus = "tentative";
        }
        const updated: CalendarEvent = { ...existing, responseStatus };
        db.upsertCalendarEvents([updated]);
        yield* PubSub.publish(changesHub, { _tag: "CalendarUpdated", tenantId });
        return updated;
      }),

      listActivity: Effect.fn("TeamsService.listActivity")(function* (input) {
        if (input.allTenants) {
          return db.listActivity({
            allTenants: true,
            unreadOnly: input.unreadOnly,
            limit: input.limit,
          });
        }
        const tenantId = yield* resolveTenant(input.tenantId);
        return db.listActivity({
          tenantId,
          unreadOnly: input.unreadOnly,
          limit: input.limit,
        });
      }),

      markActivityRead: Effect.fn("TeamsService.markActivityRead")(function* (input) {
        if (input.all) {
          const nowMs = yield* Clock.currentTimeMillis;
          if (input.allTenants) {
            const updated = db.markAllActivityRead();
            const accountsResult = yield* listAccountsEffect.pipe(Effect.result);
            const tenantIds =
              accountsResult._tag === "Success"
                ? accountsResult.success.map((account) => account.tenantId)
                : [];
            if (!isReadOnly) {
              for (const tid of tenantIds) {
                yield* Effect.tryPromise({
                  try: () => getClient(tid).markConversationRead("48:notifications", true, nowMs),
                  catch: (cause) => toApiError("activity.markRead", cause),
                }).pipe(Effect.ignore);
              }
            }
            if (updated > 0) {
              const activeTenantId = yield* resolveTenant(input.tenantId).pipe(
                Effect.orElseSucceed(() => tenantIds[0] ?? ""),
              );
              if (activeTenantId.length > 0) {
                yield* PubSub.publish(changesHub, {
                  _tag: "ActivityUpdated",
                  tenantId: activeTenantId,
                });
              }
            }
            return { updated };
          }
          const tenantId = yield* resolveTenant(input.tenantId);
          const updated = db.markAllActivityRead(tenantId);
          if (!isReadOnly) {
            yield* Effect.tryPromise({
              try: () => getClient(tenantId).markConversationRead("48:notifications", true, nowMs),
              catch: (cause) => toApiError("activity.markRead", cause),
            }).pipe(Effect.ignore);
          }
          if (updated > 0) {
            yield* PubSub.publish(changesHub, { _tag: "ActivityUpdated", tenantId });
          }
          return { updated };
        }

        const tenantId = yield* resolveTenant(input.tenantId);
        const itemIds = input.itemIds ?? [];
        const updated = db.markActivityItemsRead(tenantId, itemIds);
        if (updated > 0) {
          yield* PubSub.publish(changesHub, { _tag: "ActivityUpdated", tenantId });
        }
        return { updated };
      }),

      searchPeople: Effect.fn("TeamsService.searchPeople")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        const client = getClient(tenantId);
        const remote = yield* Effect.tryPromise({
          try: () => client.searchPeople(input.query),
          catch: (cause) => toApiError("people.search", cause),
        }).pipe(Effect.orElseSucceed(() => []));
        if (remote.length > 0) {
          db.upsertProfiles(tenantId, remote);
          return remote.slice(0, input.limit ?? 25);
        }
        return db.searchPeople(tenantId, input.query, input.limit);
      }),

      getPresence: Effect.fn("TeamsService.getPresence")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        const nowMs = yield* Clock.currentTimeMillis;
        if (input.mris.length === 0) {
          const lastBatchAt = presenceBatchCachedAt.get(tenantId);
          if (lastBatchAt !== undefined && nowMs - lastBatchAt < PRESENCE_CACHE_FRESH_MS) {
            const cached = db.getPresence(tenantId, []);
            if (cached.length > 0) {
              return cached;
            }
          }
        } else {
          const allFresh = input.mris.every((mri) => {
            const cachedAt = presenceMriCachedAt.get(presenceCacheKey(tenantId, mri));
            return cachedAt !== undefined && nowMs - cachedAt < PRESENCE_CACHE_FRESH_MS;
          });
          if (allFresh) {
            return db.getPresence(tenantId, input.mris);
          }
        }
        const client = getClient(tenantId);
        const remote = yield* Effect.tryPromise({
          try: () => client.getPresence(input.mris),
          catch: (cause) => toApiError("presence.get", cause),
        }).pipe(Effect.orElseSucceed(() => []));
        if (remote.length > 0) {
          db.upsertPresence(tenantId, remote);
          const cachedAt = yield* Clock.currentTimeMillis;
          for (const entry of remote) {
            presenceMriCachedAt.set(presenceCacheKey(tenantId, entry.mri), cachedAt);
          }
          return remote;
        }
        const localCdl = scanLocalTeamsPresence(input.mris).map((entry): PresenceInfo => ({
          mri: entry.mri,
          availability: normalizeAvailability(entry.availability),
          activity: entry.activity,
          statusMessage: null,
        }));
        if (localCdl.length > 0) {
          db.upsertPresence(tenantId, localCdl);
          return localCdl;
        }
        return db.getPresence(tenantId, input.mris);
      }),

      setAvailability: Effect.fn("TeamsService.setAvailability")(function* (input) {
        yield* requireWritable("presence.set");
        const tenantId = yield* resolveWriteTenant(input.tenantId);
        const client = getClient(tenantId);
        const session = yield* Effect.tryPromise({
          try: () => client.ensureSession(),
          catch: (cause) => toApiError("auth.session", cause),
        });
        yield* Effect.tryPromise({
          try: () => client.setAvailability(input.availability),
          catch: (cause) => toApiError("presence.set", cause),
        });
        const updated: PresenceInfo = {
          mri: session.selfMri,
          availability: input.availability,
          activity: input.availability,
          statusMessage: input.statusMessage ?? null,
        };
        db.upsertPresence(tenantId, [updated]);
        presenceMriCachedAt.set(
          presenceCacheKey(tenantId, session.selfMri),
          yield* Clock.currentTimeMillis,
        );
        yield* PubSub.publish(changesHub, {
          _tag: "PresenceUpdated",
          tenantId,
          mris: [session.selfMri],
        });
        return updated;
      }),

      changes: Stream.fromPubSub(changesHub),
    });
  }),
);
