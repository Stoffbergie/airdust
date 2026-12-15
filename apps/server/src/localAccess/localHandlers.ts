import {
  LocalAccessError,
  type ConversationKind,
  type LocalConnection,
  type MeetingRsvpAction,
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

  const runTeams = <A>(effect: Effect.Effect<A, TeamsServiceError>) =>
    effect.pipe(Effect.mapError(mapTeamsError));

  switch (operationName) {
    case "overview": {
      const status = yield* teams.getStatus;
      const accounts = yield* runTeams(teams.listAccounts);
      const counts = yield* runTeams(teams.getCounts);
      const nowIso = DateTime.formatIso(yield* DateTime.now);
      return {
        connection: connection.name,
        groups: connection.groups,
        owner: config.owner,
        mode: status.mode,
        state: status.state,
        realtimeConnected: status.realtimeConnected,
        activeTenantId: status.activeTenantId,
        accounts,
        counts,
        now: nowIso,
      };
    }

    case "accounts": {
      const switchTenant = optionalString(payload, "switchTenant");
      if (switchTenant !== undefined) {
        const status = yield* runTeams(teams.switchAccount({ tenantId: switchTenant }));
        const accounts = yield* runTeams(teams.listAccounts);
        return { switchedTo: switchTenant, status, accounts };
      }
      return { accounts: yield* runTeams(teams.listAccounts) };
    }

    case "conversations": {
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
          ...(tenantId ? { tenantId } : {}),
          ...(filter ? { filter } : {}),
          ...(kind ? { kinds: [kind] } : {}),
          ...(query ? { query } : {}),
          limit,
        }),
      );
      return { conversations };
    }

    case "messages": {
      const conversationId = yield* requireString(payload, "conversationId");
      const rootMessageId = optionalString(payload, "rootMessageId");
      const before = optionalString(payload, "before");
      const limit = optionalNumber(payload, "limit") ?? 40;
      const page = yield* runTeams(
        teams.listMessages({
          conversationId,
          ...(tenantId ? { tenantId } : {}),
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
      const query = yield* requireString(payload, "query");
      const conversationId = optionalString(payload, "conversationId");
      const limit = optionalNumber(payload, "limit") ?? 30;
      const results = yield* runTeams(
        teams.searchMessages({
          query,
          ...(tenantId ? { tenantId } : {}),
          ...(conversationId ? { conversationId } : {}),
          limit,
        }),
      );
      return { query, results };
    }

    case "teams": {
      const list = yield* runTeams(teams.listTeams(tenantId ? { tenantId } : {}));
      return { teams: list };
    }

    case "activity": {
      const unreadOnly = optionalBoolean(payload, "unreadOnly");
      const limit = optionalNumber(payload, "limit") ?? 30;
      const items = yield* runTeams(
        teams.listActivity({
          ...(tenantId ? { tenantId } : {}),
          ...(unreadOnly !== undefined ? { unreadOnly } : {}),
          limit,
        }),
      );
      return { activity: items };
    }

    case "people": {
      const query = yield* requireString(payload, "query");
      const limit = optionalNumber(payload, "limit") ?? 20;
      const people = yield* runTeams(
        teams.searchPeople({ query, ...(tenantId ? { tenantId } : {}), limit }),
      );
      return { people };
    }

    case "presence": {
      const mris = optionalStringArray(payload, "mris") ?? [];
      const entries = yield* runTeams(
        teams.getPresence({ mris, ...(tenantId ? { tenantId } : {}) }),
      );
      return { presence: entries };
    }

    case "calendar": {
      const startAt = optionalString(payload, "startAt");
      const endAt = optionalString(payload, "endAt");
      const events = yield* runTeams(
        teams.listCalendar({
          ...(tenantId ? { tenantId } : {}),
          ...(startAt ? { startAt } : {}),
          ...(endAt ? { endAt } : {}),
        }),
      );
      return { events };
    }

    case "triage": {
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
        teams.getConversation({ conversationId, ...(tenantId ? { tenantId } : {}) }),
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
          teams.markConversationRead({ conversationId, read, ...(tenantId ? { tenantId } : {}) }),
        );
        const undoId = yield* undos.register(
          connection.id,
          `Revert ${action} on ${before.title}`,
          runTeams(
            teams.markConversationRead({
              conversationId,
              read: !before.isUnread,
              ...(tenantId ? { tenantId } : {}),
            }),
          ),
        );
        return { conversation: updated, undoId };
      }
      if (action === "favorite" || action === "unfavorite") {
        const favorite = action === "favorite";
        const updated = yield* runTeams(
          teams.setFavorite({ conversationId, favorite, ...(tenantId ? { tenantId } : {}) }),
        );
        const undoId = yield* undos.register(
          connection.id,
          `Revert ${action} on ${before.title}`,
          runTeams(
            teams.setFavorite({
              conversationId,
              favorite: before.favorite,
              ...(tenantId ? { tenantId } : {}),
            }),
          ),
        );
        return { conversation: updated, undoId };
      }
      if (action === "save" || action === "unsave") {
        const saved = action === "save";
        const updated = yield* runTeams(
          teams.setSaved({ conversationId, saved, ...(tenantId ? { tenantId } : {}) }),
        );
        const undoId = yield* undos.register(
          connection.id,
          `Revert ${action} on ${before.title}`,
          runTeams(
            teams.setSaved({
              conversationId,
              saved: before.saved,
              ...(tenantId ? { tenantId } : {}),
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
          ...(tenantId ? { tenantId } : {}),
        }),
      );
      const undoId = yield* undos.register(
        connection.id,
        `Revert ${action} on ${before.title}`,
        runTeams(
          teams.snoozeConversation({
            conversationId,
            until: before.snoozedUntil,
            ...(tenantId ? { tenantId } : {}),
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
      const conversationId = yield* requireString(payload, "conversationId");
      const content = yield* requireString(payload, "content");
      const format = optionalString(payload, "format") === "html" ? "html" : "text";
      const rootMessageId = optionalString(payload, "rootMessageId");
      const replyToMessageId = optionalString(payload, "replyToMessageId");
      const conversation = yield* runTeams(
        teams.getConversation({ conversationId, ...(tenantId ? { tenantId } : {}) }),
      );
      if (dryRun) {
        return {
          dryRun: true,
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
          ...(tenantId ? { tenantId } : {}),
          ...(rootMessageId ? { rootMessageId } : {}),
          ...(replyToMessageId ? { replyToMessageId } : {}),
        }),
      );
      return { message };
    }

    case "edit": {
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
          ...(tenantId ? { tenantId } : {}),
        }),
      );
      return { message };
    }

    case "delete": {
      const conversationId = yield* requireString(payload, "conversationId");
      const messageId = yield* requireString(payload, "messageId");
      if (dryRun) {
        return { dryRun: true, conversationId, messageId, wouldDelete: true };
      }
      const result = yield* runTeams(
        teams.deleteMessage({
          conversationId,
          messageId,
          ...(tenantId ? { tenantId } : {}),
        }),
      );
      return result;
    }

    case "react": {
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
          ...(tenantId ? { tenantId } : {}),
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
            ...(tenantId ? { tenantId } : {}),
          }),
        ),
      );
      return { message, undoId };
    }

    case "createChat": {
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
          memberMris,
          topic: topic ?? null,
          initialMessage: initialMessage ?? null,
        };
      }
      const conversation = yield* runTeams(
        teams.createChat({
          memberMris,
          ...(tenantId ? { tenantId } : {}),
          ...(topic ? { topic } : {}),
          ...(initialMessage ? { initialMessage } : {}),
        }),
      );
      return { conversation };
    }

    case "rsvp": {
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
          ...(tenantId ? { tenantId } : {}),
          ...(comment ? { comment } : {}),
        }),
      );
      return { event };
    }

    case "setPresence": {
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
          ...(tenantId ? { tenantId } : {}),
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
