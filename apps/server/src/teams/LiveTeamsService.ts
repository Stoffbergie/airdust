// @effect-diagnostics globalDate:off -- Live Teams adapter translating REST & long-poll sync into CacheDb + Effect streams.
import {
  ConversationNotFoundError,
  EventNotFoundError,
  MessageNotFoundError,
  ReadOnlyModeError,
  TeamsApiError,
  TeamsAuthUnavailableError,
  type Account,
  type CalendarEvent,
  type Conversation,
  type EngineStatus,
  type Message,
  type PresenceInfo,
  type TeamsChange,
} from "@teamdust/contracts";
import { displayNameFromUpn } from "@teamdust/shared/avatarMri";
import { escapeHtml, htmlToPlainText, normalizePreviewText } from "@teamdust/shared/messageFormat";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import { ServerConfig } from "../config.ts";
import { CacheDb } from "../store/CacheDb.ts";
import { normalizeAvailability, TeamsApiClient } from "./TeamsApi.ts";
import { TeamsService } from "./TeamsService.ts";
import { discoverTeamsAccounts, scanLocalTeamsPresence } from "./tokenStore.ts";

function toApiError(operation: string, cause: unknown): TeamsApiError {
  const reason = cause instanceof Error ? cause.message : String(cause);
  return new TeamsApiError({ operation, reason });
}

export const layer = Layer.effect(
  TeamsService,
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const db = yield* CacheDb;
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
    const clients = new Map<string, TeamsApiClient>();

    const updateStatus = Effect.fn("LiveTeamsService.updateStatus")(function* (
      patch: Partial<EngineStatus>,
    ) {
      const next = yield* Ref.updateAndGet(statusRef, (prev) => ({ ...prev, ...patch }));
      yield* PubSub.publish(statusHub, next);
      return next;
    });

    const getClient = (tenantId: string): TeamsApiClient => {
      const existing = clients.get(tenantId);
      if (existing !== undefined) return existing;
      const created = new TeamsApiClient(tenantId);
      clients.set(tenantId, created);
      return created;
    };

    const listAccountsEffect = Effect.try({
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
              displayName: displayNameFromUpn(acc.upn),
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

    const requireWritable = (operation: string) =>
      isReadOnly ? Effect.fail(new ReadOnlyModeError({ operation })) : Effect.void;

    const syncedTenants = new Set<string>();

    const syncTenant = Effect.fn("LiveTeamsService.syncTenant")(function* (tenantId: string) {
      yield* updateStatus({ state: "syncing", activeTenantId: tenantId, detail: null });
      const client = getClient(tenantId);
      const conversations = yield* Effect.tryPromise({
        try: () => client.listConversations(80),
        catch: (cause) => toApiError("conversations.list", cause),
      });
      db.upsertConversations(conversations);
      yield* PubSub.publish(changesHub, {
        _tag: "ConversationsUpdated",
        tenantId,
        conversationIds: conversations.map((c) => c.id),
      });

      const teams = yield* Effect.tryPromise({
        try: () => client.listTeamsAndChannels(),
        catch: (cause) => toApiError("teams.list", cause),
      }).pipe(Effect.orElseSucceed(() => []));
      if (teams.length > 0) {
        db.upsertTeams(teams);
        yield* PubSub.publish(changesHub, { _tag: "TeamsUpdated", tenantId });
      }

      const now = yield* DateTime.now;
      const startIso = DateTime.formatIso(DateTime.subtract(now, { days: 1 }));
      const endIso = DateTime.formatIso(DateTime.add(now, { days: 7 }));
      const events = yield* Effect.tryPromise({
        try: () => client.listCalendarEvents(startIso, endIso),
        catch: (cause) => toApiError("calendar.list", cause),
      }).pipe(Effect.orElseSucceed(() => []));
      if (events.length > 0) {
        db.upsertCalendarEvents(events);
        yield* PubSub.publish(changesHub, { _tag: "CalendarUpdated", tenantId });
      }

      syncedTenants.add(tenantId);
      const nowIso = DateTime.formatIso(yield* DateTime.now);
      return yield* updateStatus({
        state: "ready",
        activeTenantId: tenantId,
        lastSyncAt: nowIso,
        detail: null,
      });
    });

    const backgroundLoop = Effect.gen(function* () {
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
      const client = getClient(tenantId);
      const eventsResult = yield* Effect.tryPromise({
        try: () => client.pollEvents(),
        catch: (cause) => toApiError("realtime.poll", cause),
      }).pipe(Effect.result);
      if (eventsResult._tag === "Success") {
        yield* updateStatus({ realtimeConnected: true });
        if (eventsResult.success.length > 0) {
          yield* syncTenant(tenantId).pipe(Effect.ignore);
        }
      } else {
        client.resetPollEndpoint();
        syncedTenants.delete(tenantId);
        yield* updateStatus({ realtimeConnected: false });
      }
    });

    yield* Effect.forkScoped(
      backgroundLoop.pipe(Effect.repeat(Schedule.spaced("15 seconds")), Effect.ignore),
    );

    return TeamsService.of({
      getStatus: Ref.get(statusRef),
      statusChanges: Stream.fromEffect(Ref.get(statusRef)).pipe(
        Stream.concat(Stream.fromPubSub(statusHub)),
      ),
      syncNow: resolveTenant().pipe(Effect.flatMap(syncTenant)),
      listAccounts: listAccountsEffect,

      switchAccount: Effect.fn("TeamsService.switchAccount")(function* (input) {
        yield* updateStatus({ activeTenantId: input.tenantId });
        yield* PubSub.publish(changesHub, { _tag: "AccountsUpdated" });
        return yield* syncTenant(input.tenantId);
      }),

      getCounts: Effect.gen(function* () {
        const tenantId = yield* resolveTenant();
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
        const tenantId = yield* resolveTenant(input.tenantId);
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
        const tenantId = yield* resolveTenant(input.tenantId);
        const existing = db.getConversation(tenantId, input.conversationId);
        if (existing === null) {
          return yield* new ConversationNotFoundError({ conversationId: input.conversationId });
        }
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
        db.upsertConversations([updated]);
        yield* PubSub.publish(changesHub, {
          _tag: "ConversationsUpdated",
          tenantId,
          conversationIds: [existing.id],
        });
        return updated;
      }),

      setFavorite: Effect.fn("TeamsService.setFavorite")(function* (input) {
        yield* requireWritable("conversations.setFavorite");
        const tenantId = yield* resolveTenant(input.tenantId);
        const existing = db.getConversation(tenantId, input.conversationId);
        if (existing === null) {
          return yield* new ConversationNotFoundError({ conversationId: input.conversationId });
        }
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

      setSaved: Effect.fn("TeamsService.setSaved")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        const existing = db.getConversation(tenantId, input.conversationId);
        if (existing === null) {
          return yield* new ConversationNotFoundError({ conversationId: input.conversationId });
        }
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
        const tenantId = yield* resolveTenant(input.tenantId);
        const existing = db.getConversation(tenantId, input.conversationId);
        if (existing === null) {
          return yield* new ConversationNotFoundError({ conversationId: input.conversationId });
        }
        db.setConversationSnoozed(tenantId, input.conversationId, input.until);
        const updated: Conversation = { ...existing, snoozedUntil: input.until };
        yield* PubSub.publish(changesHub, {
          _tag: "ConversationsUpdated",
          tenantId,
          conversationIds: [existing.id],
        });
        return updated;
      }),

      listMessages: Effect.fn("TeamsService.listMessages")(function* (input) {
        const tenantId = yield* resolveTenant(input.tenantId);
        const cached = db.listMessages({
          tenantId,
          conversationId: input.conversationId,
          rootMessageId: input.rootMessageId,
          before: input.before,
          limit: input.limit,
        });
        const client = getClient(tenantId);
        const fetched = yield* Effect.tryPromise({
          try: () => client.listMessages(input.conversationId, input.limit ?? 60),
          catch: (cause) => toApiError("messages.list", cause),
        }).pipe(Effect.orElseSucceed(() => []));
        if (fetched.length > 0) {
          db.upsertMessages(fetched);
          return db.listMessages({
            tenantId,
            conversationId: input.conversationId,
            rootMessageId: input.rootMessageId,
            before: input.before,
            limit: input.limit,
          });
        }
        return cached;
      }),

      sendMessage: Effect.fn("TeamsService.sendMessage")(function* (input) {
        yield* requireWritable("messages.send");
        const tenantId = yield* resolveTenant(input.tenantId);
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
            }),
          catch: (cause) => toApiError("messages.send", cause),
        });
        const plainText =
          (input.format ?? "text") === "html" ? htmlToPlainText(input.content) : input.content;
        const message: Message = {
          id: sent.id,
          conversationId: input.conversationId,
          tenantId,
          rootMessageId: input.rootMessageId ?? null,
          fromMri: session.selfMri,
          fromDisplayName: displayNameFromUpn(session.upn),
          contentHtml:
            (input.format ?? "text") === "html" ? input.content : `<p>${escapeHtml(plainText)}</p>`,
          plainText,
          messageType: "RichText/Html",
          createdAt: sent.createdAt,
          editedAt: null,
          deleted: false,
          isSelf: true,
          reactions: [],
          attachments: [],
          quote:
            quotedSource === null
              ? null
              : {
                  messageId: quotedSource.id,
                  authorName: quotedSource.fromDisplayName,
                  content: normalizePreviewText(quotedSource.plainText, 240),
                  timestamp: quotedSource.createdAt,
                },
          mentions: input.mentions ?? [],
          replyCount: 0,
          readByCount: 1,
        };
        db.upsertMessages([message]);
        yield* PubSub.publish(changesHub, {
          _tag: "MessagesUpdated",
          tenantId,
          conversationId: input.conversationId,
        });
        return message;
      }),

      sendAttachment: Effect.fn("TeamsService.sendAttachment")(function* (input) {
        yield* requireWritable("messages.sendAttachment");
        const tenantId = yield* resolveTenant(input.tenantId);
        const client = getClient(tenantId);
        const session = yield* Effect.tryPromise({
          try: () => client.ensureSession(),
          catch: (cause) => toApiError("auth.session", cause),
        });
        const conversation = db.getConversation(tenantId, input.conversationId);
        const participants =
          conversation && conversation.members.length > 0
            ? conversation.members.map((m) => m.mri)
            : [session.selfMri];
        const bytes = Buffer.from(input.dataBase64, "base64");
        const sent = yield* Effect.tryPromise({
          try: () =>
            client.sendAttachment({
              conversationId: input.conversationId,
              fileName: input.fileName,
              mimeType: input.mimeType,
              bytes,
              displayName: displayNameFromUpn(session.upn),
              participantIds: participants,
            }),
          catch: (cause) => toApiError("messages.sendAttachment", cause),
        });
        const message: Message = {
          id: sent.id,
          conversationId: input.conversationId,
          tenantId,
          rootMessageId: null,
          fromMri: session.selfMri,
          fromDisplayName: displayNameFromUpn(session.upn),
          contentHtml: `<p>${escapeHtml(input.fileName)}</p>`,
          plainText: input.caption?.trim() || input.fileName,
          messageType: "RichText/Html",
          createdAt: sent.createdAt,
          editedAt: null,
          deleted: false,
          isSelf: true,
          reactions: [],
          attachments: [
            {
              id: sent.id,
              name: input.fileName,
              contentType: input.mimeType,
              url: "",
              isImage: input.mimeType.startsWith("image/"),
              sizeBytes: bytes.byteLength,
            },
          ],
          quote: null,
          mentions: [],
          replyCount: 0,
          readByCount: 1,
        };
        db.upsertMessages([message]);
        yield* PubSub.publish(changesHub, {
          _tag: "MessagesUpdated",
          tenantId,
          conversationId: input.conversationId,
        });
        return message;
      }),

      editMessage: Effect.fn("TeamsService.editMessage")(function* (input) {
        yield* requireWritable("messages.edit");
        const tenantId = yield* resolveTenant(input.tenantId);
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
        const tenantId = yield* resolveTenant(input.tenantId);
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
        const tenantId = yield* resolveTenant(input.tenantId);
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
        const tenantId = yield* resolveTenant(input.tenantId);
        const existing = db.getCalendarEvent(tenantId, input.eventId);
        if (existing === null) {
          return yield* new EventNotFoundError({ eventId: input.eventId });
        }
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
        const tenantId = yield* resolveTenant(input.tenantId);
        return db.listActivity({
          tenantId,
          unreadOnly: input.unreadOnly,
          limit: input.limit,
        });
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
        const client = getClient(tenantId);
        const remote = yield* Effect.tryPromise({
          try: () => client.getPresence(input.mris),
          catch: (cause) => toApiError("presence.get", cause),
        }).pipe(Effect.orElseSucceed(() => []));
        if (remote.length > 0) {
          db.upsertPresence(tenantId, remote);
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
        const tenantId = yield* resolveTenant(input.tenantId);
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
