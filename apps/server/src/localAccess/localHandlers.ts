import {
  LocalAccessError,
  type Account,
  type ConversationKind,
  type LocalConnection,
  type MeetingRsvpAction,
  type ScopeCounts,
  type SettableAvailability,
} from "@teamdust/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { ServerConfig } from "../config.ts";
import { TeamsService, type TeamsServiceError } from "../teams/TeamsService.ts";
import { LocalUndos } from "./LocalUndos.ts";

function mapTeamsError(error: TeamsServiceError): LocalAccessError {
  switch (error._tag) {
    case "ConversationNotFoundError":
    case "MessageNotFoundError":
    case "EventNotFoundError":
      return new LocalAccessError({
        code: "notFound",
        detail: error.message,
        next: "Check the id from conversations, messages, or calendar first.",
      });
    case "ReadOnlyModeError":
      return new LocalAccessError({
        code: "notPermitted",
        detail: error.message,
        next: "Restart Teamdust without --readonly to allow writes.",
      });
    case "TenantMismatchError":
      return new LocalAccessError({
        code: "notPermitted",
        detail: error.message,
        next: "Specify the matching --tenant / tenantId for the target account.",
      });
    case "TeamsAuthUnavailableError":
      return new LocalAccessError({
        code: "unavailable",
        detail: error.message,
        next: "Open Microsoft Teams 2 and sign in, or run Teamdust in fake mode.",
      });
    case "InvalidInputError":
      return new LocalAccessError({
        code: "invalid",
        detail: error.message,
        next: "Check the arguments and try again.",
      });
    case "TeamsApiError":
      return new LocalAccessError({
        code: "failed",
        detail: error.message,
        next: "Retry or run `teamdust doctor` to inspect connectivity.",
      });
  }
}

function asObject(payload: unknown): Record<string, unknown> {
  return typeof payload === "object" && payload !== null
    ? (payload as Record<string, unknown>)
    : {};
}

function requireString(
  obj: Record<string, unknown>,
  field: string,
): Effect.Effect<string, LocalAccessError> {
  const value = obj[field];
  if (typeof value !== "string" || value.trim().length === 0) {
    return Effect.fail(
      new LocalAccessError({
        code: "invalid",
        detail: `Missing required string field "${field}".`,
        next: `Provide a non-empty "${field}" value.`,
      }),
    );
  }
  return Effect.succeed(value.trim());
}

function optionalString(obj: Record<string, unknown>, field: string): string | undefined {
  const value = obj[field];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function optionalNumber(obj: Record<string, unknown>, field: string): number | undefined {
  const value = obj[field];
  return typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : undefined;
}

function optionalBoolean(obj: Record<string, unknown>, field: string): boolean | undefined {
  const value = obj[field];
  return typeof value === "boolean" ? value : undefined;
}

function optionalStringArray(
  obj: Record<string, unknown>,
  field: string,
): ReadonlyArray<string> | undefined {
  const value = obj[field];
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

/** Dispatches one validated local operation against TeamsService, LocalUndos, and ServerConfig. */
export const runLocalOperation = Effect.fn("LocalHandlers.run")(function* (
  operationName: string,
  rawPayload: unknown,
  connection: LocalConnection,
) {
  const teams = yield* TeamsService;
  const undos = yield* LocalUndos;
  const config = yield* ServerConfig;
  const payload = asObject(rawPayload);
  const dryRun = optionalBoolean(payload, "dryRun") === true;
  const tenantId = optionalString(payload, "tenantId");

  const allowedTenants =
    connection.allowedTenants !== undefined && connection.allowedTenants.length > 0
      ? connection.allowedTenants
      : null;

  const isTenantAllowed = (id: string): boolean =>
    allowedTenants === null || allowedTenants.includes(id);

  const filterAccounts = (accounts: ReadonlyArray<Account>): ReadonlyArray<Account> =>
    allowedTenants === null
      ? accounts
      : accounts.filter((account) => allowedTenants.includes(account.tenantId));

  const assertTenantAllowed = (id: string): Effect.Effect<void, LocalAccessError> =>
    isTenantAllowed(id)
      ? Effect.void
      : Effect.fail(
          new LocalAccessError({
            code: "notPermitted",
            detail: `Connection "${connection.name}" is not permitted to access tenant "${id}".`,
            next: "Use one of this connection's allowed tenants or update its allowedTenants.",
          }),
        );

  const runTeams = <A>(effect: Effect.Effect<A, TeamsServiceError>) =>
    effect.pipe(Effect.mapError(mapTeamsError));

  const resolveReadTenant = Effect.fn("LocalHandlers.resolveReadTenant")(function* (
    requested?: string,
  ) {
    if (requested !== undefined) {
      yield* assertTenantAllowed(requested);
      return requested;
    }
    if (allowedTenants === null) {
      return undefined;
    }
    const status = yield* teams.getStatus;
    if (status.activeTenantId !== null && isTenantAllowed(status.activeTenantId)) {
      return status.activeTenantId;
    }
    const allowedAccounts = filterAccounts(yield* runTeams(teams.listAccounts));
    const firstAllowed = allowedAccounts[0];
    if (firstAllowed !== undefined) {
      return firstAllowed.tenantId;
    }
    return yield* new LocalAccessError({
      code: "notPermitted",
      detail: "None of this connection's allowed tenants are currently signed in.",
      next: "Sign in to an allowed Teams account or update this connection's allowedTenants.",
    });
  });

  const resolveWriteAccount = Effect.fn("LocalHandlers.resolveWriteAccount")(function* (
    requested?: string,
  ) {
    const allAccounts = yield* runTeams(teams.listAccounts);
    const permittedAccounts = filterAccounts(allAccounts);
    if (requested !== undefined) {
      yield* assertTenantAllowed(requested);
      const matched = allAccounts.find((account) => account.tenantId === requested);
      if (matched === undefined) {
        return yield* new LocalAccessError({
          code: "notPermitted",
          detail: `Tenant "${requested}" is not a signed-in Teams account.`,
          next: "Specify the matching --tenant / tenantId for the target account.",
        });
      }
      return matched;
    }
    if (permittedAccounts.length === 1) {
      return permittedAccounts[0]!;
    }
    if (permittedAccounts.length === 0) {
      return yield* new LocalAccessError({
        code: "notPermitted",
        detail:
          allowedTenants !== null
            ? "None of this connection's allowed tenants are currently signed in."
            : "No signed-in Teams accounts are available.",
        next: "Open Microsoft Teams 2 and sign in, or update this connection's allowedTenants.",
      });
    }
    return yield* new LocalAccessError({
      code: "notPermitted",
      detail:
        "Multiple Teams accounts are signed in. Provide tenantId explicitly for write operations.",
      next: "Specify the matching --tenant / tenantId for the target account.",
    });
  });

  const computeTenantCounts = Effect.fn("LocalHandlers.computeTenantCounts")(function* (
    targetTenantId: string,
    now: DateTime.Utc,
  ): Effect.fn.Return<ScopeCounts, LocalAccessError> {
    const nowIso = DateTime.formatIso(now);
    const todayStartIso = DateTime.formatIso(DateTime.startOf(now, "day"));
    const todayEndIso = DateTime.formatIso(DateTime.endOf(now, "day"));
    const [conversations, unreadActivity, meetings] = yield* Effect.all([
      runTeams(teams.listConversations({ tenantId: targetTenantId, limit: 500 })),
      runTeams(teams.listActivity({ tenantId: targetTenantId, unreadOnly: true, limit: 200 })),
      runTeams(
        teams.listCalendar({
          tenantId: targetTenantId,
          startAt: todayStartIso,
          endAt: todayEndIso,
        }),
      ),
    ]);
    let unreadChats = 0;
    let unreadChannels = 0;
    let savedCount = 0;
    let snoozedCount = 0;
    for (const conv of conversations) {
      const unread = conv.isUnread || conv.unreadCount > 0;
      if (unread) {
        if (conv.kind === "channel") unreadChannels += 1;
        else unreadChats += 1;
      }
      if (conv.saved) savedCount += 1;
      if (conv.snoozedUntil !== null && conv.snoozedUntil > nowIso) snoozedCount += 1;
    }
    return {
      unreadChats,
      unreadChannels,
      unreadActivity: unreadActivity.length,
      savedCount,
      snoozedCount,
      upcomingMeetingsToday: meetings.length,
    };
  });

  switch (operationName) {
    case "overview": {
      const status = yield* teams.getStatus;
      const allAccounts = yield* runTeams(teams.listAccounts);
      const accounts = filterAccounts(allAccounts);
      const now = yield* DateTime.now;
      const nowIso = DateTime.formatIso(now);
      const effectiveActiveTenantId =
        status.activeTenantId !== null && isTenantAllowed(status.activeTenantId)
          ? status.activeTenantId
          : (accounts[0]?.tenantId ?? null);
      let counts: ScopeCounts;
      if (effectiveActiveTenantId === null) {
        counts = {
          unreadChats: 0,
          unreadChannels: 0,
          unreadActivity: 0,
          savedCount: 0,
          snoozedCount: 0,
          upcomingMeetingsToday: 0,
        };
      } else if (effectiveActiveTenantId === status.activeTenantId) {
        counts = yield* runTeams(teams.getCounts);
      } else {
        counts = yield* computeTenantCounts(effectiveActiveTenantId, now);
      }
      return {
        connection: connection.name,
        groups: connection.groups,
        ...(allowedTenants !== null ? { allowedTenants } : {}),
        owner: config.owner,
        mode: status.mode,
        state: status.state,
        realtimeConnected: status.realtimeConnected,
        activeTenantId: effectiveActiveTenantId,
        accounts,
        counts,
        now: nowIso,
      };
    }

    case "accounts": {
      const switchTenant = optionalString(payload, "switchTenant");
      if (switchTenant !== undefined) {
        if (!connection.groups.includes("organise")) {
          return yield* new LocalAccessError({
            code: "notPermitted",
            detail: `Connection "${connection.name}" is not allowed to switch the active Teams account (missing "organise" group).`,
            next: 'Grant the "organise" group or pass --tenant / tenantId on individual operations.',
          });
        }
        yield* assertTenantAllowed(switchTenant);
        const status = yield* runTeams(teams.switchAccount({ tenantId: switchTenant }));
        const accounts = filterAccounts(yield* runTeams(teams.listAccounts));
        return { switchedTo: switchTenant, status, accounts };
      }
      return { accounts: filterAccounts(yield* runTeams(teams.listAccounts)) };
    }

    case "conversations": {
      const resolvedTenantId = yield* resolveReadTenant(tenantId);
      const filter = optionalString(payload, "filter") as
        | "all"
        | "unread"
        | "favorites"
        | "saved"
        | "snoozed"
        | undefined;
      const kind = optionalString(payload, "kind") as ConversationKind | undefined;
      const query = optionalString(payload, "query");
      const limit = optionalNumber(payload, "limit") ?? 40;
      const conversations = yield* runTeams(
        teams.listConversations({
          ...(resolvedTenantId ? { tenantId: resolvedTenantId } : {}),
          ...(filter ? { filter } : {}),
          ...(kind ? { kinds: [kind] } : {}),
          ...(query ? { query } : {}),
          limit,
        }),
      );
      return { conversations };
    }

    case "messages": {
      const resolvedTenantId = yield* resolveReadTenant(tenantId);
      const conversationId = yield* requireString(payload, "conversationId");
      const rootMessageId = optionalString(payload, "rootMessageId");
      const before = optionalString(payload, "before");
      const limit = optionalNumber(payload, "limit") ?? 40;
      const page = yield* runTeams(
        teams.listMessages({
          conversationId,
          ...(resolvedTenantId ? { tenantId: resolvedTenantId } : {}),
          ...(rootMessageId ? { rootMessageId } : {}),
          ...(before ? { before } : {}),
          limit,
        }),
      );
      return {
        conversationId,
        messages: page.messages,
        nextBefore: page.nextBefore,
        hasMore: page.hasMore,
      };
    }

    case "search": {
      const resolvedTenantId = yield* resolveReadTenant(tenantId);
      const query = yield* requireString(payload, "query");
      const conversationId = optionalString(payload, "conversationId");
      const limit = optionalNumber(payload, "limit") ?? 30;
      const results = yield* runTeams(
        teams.searchMessages({
          query,
          ...(resolvedTenantId ? { tenantId: resolvedTenantId } : {}),
          ...(conversationId ? { conversationId } : {}),
          limit,
        }),
      );
      return { query, results };
    }

    case "teams": {
      const resolvedTenantId = yield* resolveReadTenant(tenantId);
      const list = yield* runTeams(
        teams.listTeams(resolvedTenantId ? { tenantId: resolvedTenantId } : {}),
      );
      return { teams: list };
    }

    case "activity": {
      const resolvedTenantId = yield* resolveReadTenant(tenantId);
      const unreadOnly = optionalBoolean(payload, "unreadOnly");
      const limit = optionalNumber(payload, "limit") ?? 30;
      const items = yield* runTeams(
        teams.listActivity({
          ...(resolvedTenantId ? { tenantId: resolvedTenantId } : {}),
          ...(unreadOnly !== undefined ? { unreadOnly } : {}),
          limit,
        }),
      );
      return { activity: items };
    }

    case "people": {
      const resolvedTenantId = yield* resolveReadTenant(tenantId);
      const query = yield* requireString(payload, "query");
      const limit = optionalNumber(payload, "limit") ?? 20;
      const people = yield* runTeams(
        teams.searchPeople({
          query,
          ...(resolvedTenantId ? { tenantId: resolvedTenantId } : {}),
          limit,
        }),
      );
      return { people };
    }

    case "presence": {
      const resolvedTenantId = yield* resolveReadTenant(tenantId);
      const mris = optionalStringArray(payload, "mris") ?? [];
      const entries = yield* runTeams(
        teams.getPresence({ mris, ...(resolvedTenantId ? { tenantId: resolvedTenantId } : {}) }),
      );
      return { presence: entries };
    }

    case "calendar": {
      const resolvedTenantId = yield* resolveReadTenant(tenantId);
      const startAt = optionalString(payload, "startAt");
      const endAt = optionalString(payload, "endAt");
      const events = yield* runTeams(
        teams.listCalendar({
          ...(resolvedTenantId ? { tenantId: resolvedTenantId } : {}),
          ...(startAt ? { startAt } : {}),
          ...(endAt ? { endAt } : {}),
        }),
      );
      return { events };
    }

    case "triage": {
      const account = yield* resolveWriteAccount(tenantId);
      const targetTenantId = account.tenantId;
      const conversationId = yield* requireString(payload, "conversationId");
      const action = yield* requireString(payload, "action");
      const validActions = [
        "read",
        "unread",
        "favorite",
        "unfavorite",
        "save",
        "unsave",
        "snooze",
        "unsnooze",
      ];
      if (!validActions.includes(action)) {
        return yield* new LocalAccessError({
          code: "invalid",
          detail: `Unsupported triage action: ${action}.`,
          next: "Use read, unread, favorite, unfavorite, save, unsave, snooze, or unsnooze.",
        });
      }
      const until = optionalString(payload, "until");
      if (action === "snooze" && until === undefined) {
        return yield* new LocalAccessError({
          code: "invalid",
          detail: "Snooze requires an ISO timestamp in `until`.",
          next: "Pass `until` (for example 2026-12-16T09:00:00Z).",
        });
      }
      const before = yield* runTeams(
        teams.getConversation({ conversationId, tenantId: targetTenantId }),
      );
      if (dryRun) {
        return {
          dryRun: true,
          action,
          conversationId,
          title: before.title,
          wouldApply: true,
        };
      }
      if (action === "read" || action === "unread") {
        const read = action === "read";
        const updated = yield* runTeams(
          teams.markConversationRead({ conversationId, read, tenantId: targetTenantId }),
        );
        const undoId = yield* undos.register(
          connection.id,
          `Revert ${action} on ${before.title}`,
          runTeams(
            teams.markConversationRead({
              conversationId,
              read: !before.isUnread,
              tenantId: targetTenantId,
            }),
          ),
        );
        return { conversation: updated, undoId };
      }
      if (action === "favorite" || action === "unfavorite") {
        const favorite = action === "favorite";
        const updated = yield* runTeams(
          teams.setFavorite({ conversationId, favorite, tenantId: targetTenantId }),
        );
        const undoId = yield* undos.register(
          connection.id,
          `Revert ${action} on ${before.title}`,
          runTeams(
            teams.setFavorite({
              conversationId,
              favorite: before.favorite,
              tenantId: targetTenantId,
            }),
          ),
        );
        return { conversation: updated, undoId };
      }
      if (action === "save" || action === "unsave") {
        const saved = action === "save";
        const updated = yield* runTeams(
          teams.setSaved({ conversationId, saved, tenantId: targetTenantId }),
        );
        const undoId = yield* undos.register(
          connection.id,
          `Revert ${action} on ${before.title}`,
          runTeams(
            teams.setSaved({
              conversationId,
              saved: before.saved,
              tenantId: targetTenantId,
            }),
          ),
        );
        return { conversation: updated, undoId };
      }
      const nextUntil = action === "snooze" ? (until ?? null) : null;
      const updated = yield* runTeams(
        teams.snoozeConversation({
          conversationId,
          until: nextUntil,
          tenantId: targetTenantId,
        }),
      );
      const undoId = yield* undos.register(
        connection.id,
        `Revert ${action} on ${before.title}`,
        runTeams(
          teams.snoozeConversation({
            conversationId,
            until: before.snoozedUntil,
            tenantId: targetTenantId,
          }),
        ),
      );
      return { conversation: updated, undoId };
    }

    case "undo": {
      const undoId = yield* requireString(payload, "undoId");
      return yield* undos.run(connection.id, undoId);
    }

    case "send": {
      const account = yield* resolveWriteAccount(tenantId);
      const targetTenantId = account.tenantId;
      const sentAs = { tenantId: account.tenantId, upn: account.upn };
      const conversationId = yield* requireString(payload, "conversationId");
      const content = yield* requireString(payload, "content");
      const format = optionalString(payload, "format") === "html" ? "html" : "text";
      const rootMessageId = optionalString(payload, "rootMessageId");
      const replyToMessageId = optionalString(payload, "replyToMessageId");
      if (dryRun) {
        const conversation = yield* runTeams(
          teams.getConversation({ conversationId, tenantId: targetTenantId }),
        );
        return {
          dryRun: true,
          sentAs,
          conversationId,
          title: conversation.title,
          format,
          preview: content.slice(0, 200),
          rootMessageId: rootMessageId ?? null,
          replyToMessageId: replyToMessageId ?? null,
        };
      }
      const message = yield* runTeams(
        teams.sendMessage({
          conversationId,
          content,
          format,
          tenantId: targetTenantId,
          ...(rootMessageId ? { rootMessageId } : {}),
          ...(replyToMessageId ? { replyToMessageId } : {}),
        }),
      );
      return { message, sentAs };
    }

    case "edit": {
      const account = yield* resolveWriteAccount(tenantId);
      const targetTenantId = account.tenantId;
      const conversationId = yield* requireString(payload, "conversationId");
      const messageId = yield* requireString(payload, "messageId");
      const content = yield* requireString(payload, "content");
      const format = optionalString(payload, "format") === "html" ? "html" : "text";
      if (dryRun) {
        return { dryRun: true, conversationId, messageId, preview: content.slice(0, 200) };
      }
      const message = yield* runTeams(
        teams.editMessage({
          conversationId,
          messageId,
          content,
          format,
          tenantId: targetTenantId,
        }),
      );
      return { message };
    }

    case "delete": {
      const account = yield* resolveWriteAccount(tenantId);
      const targetTenantId = account.tenantId;
      const conversationId = yield* requireString(payload, "conversationId");
      const messageId = yield* requireString(payload, "messageId");
      if (dryRun) {
        return { dryRun: true, conversationId, messageId, wouldDelete: true };
      }
      const result = yield* runTeams(
        teams.deleteMessage({
          conversationId,
          messageId,
          tenantId: targetTenantId,
        }),
      );
      return result;
    }

    case "react": {
      const account = yield* resolveWriteAccount(tenantId);
      const targetTenantId = account.tenantId;
      const conversationId = yield* requireString(payload, "conversationId");
      const messageId = yield* requireString(payload, "messageId");
      const reactionKey = yield* requireString(payload, "reaction");
      const action = optionalString(payload, "action") === "remove" ? "remove" : "add";
      if (dryRun) {
        return { dryRun: true, conversationId, messageId, reaction: reactionKey, action };
      }
      const message = yield* runTeams(
        teams.reactMessage({
          conversationId,
          messageId,
          reactionKey,
          action,
          tenantId: targetTenantId,
        }),
      );
      const reverseAction = action === "add" ? "remove" : "add";
      const undoId = yield* undos.register(
        connection.id,
        `Revert ${action} ${reactionKey} reaction on ${messageId}`,
        runTeams(
          teams.reactMessage({
            conversationId,
            messageId,
            reactionKey,
            action: reverseAction,
            tenantId: targetTenantId,
          }),
        ),
      );
      return { message, undoId };
    }

    case "createChat": {
      const account = yield* resolveWriteAccount(tenantId);
      const targetTenantId = account.tenantId;
      const sentAs = { tenantId: account.tenantId, upn: account.upn };
      const memberMris = optionalStringArray(payload, "memberMris") ?? [];
      if (memberMris.length === 0) {
        return yield* new LocalAccessError({
          code: "invalid",
          detail: "createChat requires at least one user MRI in `memberMris`.",
          next: "Look up MRIs with `people` first.",
        });
      }
      const topic = optionalString(payload, "topic");
      const initialMessage = optionalString(payload, "initialMessage");
      if (dryRun) {
        return {
          dryRun: true,
          sentAs,
          memberMris,
          topic: topic ?? null,
          initialMessage: initialMessage ?? null,
        };
      }
      const conversation = yield* runTeams(
        teams.createChat({
          memberMris,
          tenantId: targetTenantId,
          ...(topic ? { topic } : {}),
          ...(initialMessage ? { initialMessage } : {}),
        }),
      );
      return { conversation, sentAs };
    }

    case "rsvp": {
      const account = yield* resolveWriteAccount(tenantId);
      const targetTenantId = account.tenantId;
      const eventId = yield* requireString(payload, "eventId");
      const rawAction = yield* requireString(payload, "action");
      if (rawAction !== "accept" && rawAction !== "tentative" && rawAction !== "decline") {
        return yield* new LocalAccessError({
          code: "invalid",
          detail: `Unsupported RSVP action: ${rawAction}.`,
          next: "Use accept, tentative, or decline.",
        });
      }
      const action: MeetingRsvpAction = rawAction;
      const comment = optionalString(payload, "comment");
      if (dryRun) {
        return { dryRun: true, eventId, action, comment: comment ?? null };
      }
      const event = yield* runTeams(
        teams.rsvpMeeting({
          eventId,
          action,
          tenantId: targetTenantId,
          ...(comment ? { comment } : {}),
        }),
      );
      return { event };
    }

    case "setPresence": {
      const account = yield* resolveWriteAccount(tenantId);
      const targetTenantId = account.tenantId;
      const rawAvailability = yield* requireString(payload, "availability");
      const allowed: ReadonlyArray<SettableAvailability> = [
        "Available",
        "Busy",
        "DoNotDisturb",
        "BeRightBack",
        "Away",
        "Offline",
      ];
      if (!allowed.includes(rawAvailability as SettableAvailability)) {
        return yield* new LocalAccessError({
          code: "invalid",
          detail: `Unsupported availability: ${rawAvailability}.`,
          next: `Use one of: ${allowed.join(", ")}.`,
        });
      }
      const availability = rawAvailability as SettableAvailability;
      const statusMessage = optionalString(payload, "statusMessage");
      if (dryRun) {
        return { dryRun: true, availability, statusMessage: statusMessage ?? null };
      }
      const presence = yield* runTeams(
        teams.setAvailability({
          availability,
          tenantId: targetTenantId,
          ...(statusMessage !== undefined ? { statusMessage } : {}),
        }),
      );
      return { presence };
    }

    default:
      return yield* new LocalAccessError({
        code: "notFound",
        detail: `Unknown operation "${operationName}".`,
        next: "Run `teamdust overview` or `teamdust --help` to see available operations.",
      });
  }
});
