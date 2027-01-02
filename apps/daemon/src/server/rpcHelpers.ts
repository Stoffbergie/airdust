import * as Schema from "effect/Schema";

import {
  AgentChange,
  type AgentIcon,
  type AgentRights,
  type CalendarEventMutationInput,
  type CalendarEventView,
  type InboxBefore,
  type InboxItemView,
  type MailFolderKind,
  NewCalendarRepeat,
} from "@airdust/contracts";
import { readAgentIcon } from "@airdust/shared/agents/agentIcon";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { reopenUnsentDraft } from "../modules/agents/store/drafts/draftApprovals.ts";
import { getMailReader } from "../modules/appModules.ts";
import { queryCalendarEvent } from "../modules/calendar/store/CalendarQueries.ts";
import { CHAT_INBOX_PREFIX } from "../modules/chat/store/list/chatsWithoutRow.ts";
import type { ChatClock } from "../modules/chat/store/messages/chatTimeLabels.ts";
import {
  setAbsentInboxItemState,
  type setInboxItemState,
} from "../modules/inbox/store/InboxMutations.ts";
import { queryInboxItemsByStates } from "../modules/inbox/store/InboxQueries.ts";
import { waitsForNetwork } from "../modules/outbox/sendTimes.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";

export { refuse } from "@airdust/shared/app/knownFailure";

const ALLOWED_SOURCE_IDS = new Set<string>([
  "mail",
  "teams",
  "calendar",
  "notes",
  "reminders",
  "slack",
  "whatsapp",
]);

export function parseSourceConfigPatch(p: Record<string, unknown>): {
  readonly sourceId: string;
  readonly patch: Record<string, unknown>;
} {
  const sourceId = str(p, "sourceId");
  if (!ALLOWED_SOURCE_IDS.has(sourceId)) throw new Error(`Invalid sourceId: ${sourceId}`);
  const patch = p["patch"];
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
    throw new Error("Invalid source config patch");
  }
  return { sourceId, patch: patch as Record<string, unknown> };
}

export function str(p: Record<string, unknown>, key: string, fallback = ""): string {
  return typeof p[key] === "string" ? p[key] : fallback;
}

/** The time that chat labels are relative to. */
export function chatClock(ctx: DaemonRpcContext): ChatClock {
  return { nowMs: ctx.nowMs(), useUtc: ctx.mode === "local-fixtures" };
}

export function optStr(p: Record<string, unknown>, key: string): string | undefined {
  return typeof p[key] === "string" ? p[key] : undefined;
}

export function readStringList(p: Record<string, unknown>, key: string): Array<string> {
  const value = p[key];
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/** Reads one change to what a connection may do, and refuses anything else. */
export const decodeAgentChange = Schema.decodeUnknownSync(AgentChange);

/** Reads what a new connection should get. Whatever is left out is not given. */
export function readNewRights(p: Record<string, unknown>): AgentRights {
  return {
    read: readStringList(p, "accountIds"),
    draft: readStringList(p, "draftIds"),
    write: readStringList(p, "sendIds"),
  };
}

/** Reads what the owner agreed to for each of several requests, with one answer for each. */
export function readAnswers(p: Record<string, unknown>): ReadonlyArray<Record<string, unknown>> {
  const given = p["answers"];
  if (!Array.isArray(given) || given.length === 0)
    throw new KnownFailure("Choose an account first");
  const answers = given.map((answer) => answer as Record<string, unknown>);
  const requestIds = new Set(answers.map((answer) => str(answer, "requestId")));
  if (requestIds.size < answers.length) throw new KnownFailure("Answer each request once");
  return answers;
}

/** Reads the icon that the owner chose, or nothing for none. */
export function readChosenIcon(p: Record<string, unknown>): AgentIcon | undefined {
  if (p["icon"] === undefined || p["icon"] === null) return undefined;
  const { glyph, path, color } = p["icon"] as Record<string, unknown>;
  const icon = readAgentIcon(glyph ?? path, color);
  if (icon === undefined) throw new KnownFailure("This icon cannot be used");
  return icon;
}

/** Reads which account is meant, for mail or chats, which has to be switched on. */
export function requireActiveAccountId(store: StoreDb, p: Record<string, unknown>): string {
  const accountId = str(p, "accountId");
  const account = sqlGet(
    store.db,
    `SELECT 1 FROM accounts WHERE id = ? AND enabled = 1`,
    accountId,
  );
  if (account === undefined) throw new KnownFailure("This account is turned off");
  return accountId;
}

/** Finds the mailbox a new mail goes out from, which has to be switched on. Never guesses. */
export function resolveMailAccount(
  store: StoreDb,
  p: Record<string, unknown>,
): { readonly accountId: string; readonly accountAddress: string } {
  const account = sqlGet<{ readonly accountId: string; readonly accountAddress: string }>(
    store.db,
    `SELECT id AS accountId, address AS accountAddress FROM accounts
     WHERE id = ? AND source = 'mail' AND enabled = 1 AND address != ''`,
    str(p, "accountId"),
  );
  if (account === undefined) throw new KnownFailure("Choose an account to send from");
  return account;
}

/** Finds the event a request is about, whatever its date. */
export function requireEvent(
  ctx: Pick<DaemonRpcContext, "store" | "mode" | "nowMs">,
  eventId: string,
): CalendarEventView {
  const event = queryCalendarEvent(ctx.store.db, {
    id: eventId,
    nowMs: ctx.nowMs(),
    useUtc: ctx.mode === "local-fixtures",
  });
  if (event === undefined) throw new KnownFailure("This event is no longer in your calendar");
  return event;
}

function optNum(p: Record<string, unknown>, key: string): number | undefined {
  return typeof p[key] === "number" ? p[key] : undefined;
}

export function buildCalendarMutation(p: Record<string, unknown>): CalendarEventMutationInput {
  return {
    id: optStr(p, "id"),
    accountId: optStr(p, "accountId"),
    title: optStr(p, "title"),
    startAt: optNum(p, "startAt"),
    endAt: optNum(p, "endAt"),
    isAllDay: typeof p["isAllDay"] === "boolean" ? p["isAllDay"] : undefined,
    locationName: optStr(p, "locationName"),
    reminderMinutes: p["reminderMinutes"] === null ? null : optNum(p, "reminderMinutes"),
    repeats: NewCalendarRepeat.literals.find((known) => known === p["repeats"]),
    description: optStr(p, "description"),
  };
}

const FOLDER_ROLES = new Set<string>([
  "inbox",
  "snoozed",
  "settled",
  "drafts",
  "sent",
  "archive",
  "junk",
  "trash",
  "mailbox",
]);

export function listMailFolderRpc(
  store: StoreDb,
  liveNowMs: number | undefined,
  p: Record<string, unknown>,
): Array<InboxItemView> {
  const rawRole = str(p, "role", "inbox");
  const role: MailFolderKind = FOLDER_ROLES.has(rawRole) ? (rawRole as MailFolderKind) : "inbox";
  const accountId = optStr(p, "accountId");
  const folderId = optStr(p, "folderId");
  const limit = typeof p["limit"] === "number" ? p["limit"] : undefined;
  if (role === "snoozed") {
    return queryInboxItemsByStates(store.db, { states: ["snoozed"], accountId, liveNowMs, limit });
  }
  if (role === "settled") {
    return queryInboxItemsByStates(store.db, {
      states: ["archived", "settled"],
      accountId,
      liveNowMs,
      limit,
    });
  }
  if (liveNowMs === undefined) {
    return [];
  }
  const accRows = sqlAll<{
    readonly id: string;
    readonly label: string;
    readonly address: string;
    readonly enabled: number;
  }>(store.db, `SELECT id, label, address, enabled FROM accounts WHERE source = 'mail'`);
  const enabledAccountIds = new Set(accRows.filter((a) => a.enabled === 1).map((a) => a.id));
  if (accountId !== undefined && !enabledAccountIds.has(accountId)) {
    return [];
  }
  const labels = new Map(accRows.map((a) => [a.id, a.label || a.address]));
  return getMailReader().folders.readItems({
    role,
    accountId,
    folderId,
    enabledAccountIds,
    accountLabels: labels,
    limit: limit ?? 150,
  });
}

/** Has an item that was put back count as new, while a chat from the settled ones keeps its time. */
function setWakeTime(
  store: StoreDb,
  item: {
    readonly id: string;
    readonly previousState: string | undefined;
    readonly nowMs: number;
  },
): void {
  const { id, previousState, nowMs } = item;
  const isNewAgain = previousState === undefined || previousState === "snoozed";
  if (!id.startsWith(CHAT_INBOX_PREFIX) || isNewAgain) {
    store.db
      .prepare(`UPDATE local_triage_intent SET woke_at = ? WHERE inbox_id = ?`)
      .run(nowMs, id);
    return;
  }
  store.db
    .prepare(
      `UPDATE local_triage_intent SET woke_at = MAX(IFNULL(woke_at, 0),
         (SELECT arrived_at FROM inbox_items WHERE id = inbox_id))
       WHERE inbox_id = ?`,
    )
    .run(id);
}

/**
 * Puts an item back in the inbox. The mail of an approval is stopped when its `outboxId` is given,
 * and a draft whose mail is not sent waits again. Without such mail the item counts as new, like
 * one that woke from a snooze. A chat that was put away keeps its time. Returns how it was.
 */
export function applyInboxUndo(
  store: StoreDb,
  p: Record<string, unknown>,
  nowMs: number,
  setState: typeof setInboxItemState,
): InboxBefore | undefined {
  const id = str(p, "id");
  const outboxId = optStr(p, "outboxId");
  return store.transaction(() => {
    if (outboxId !== undefined) {
      const existing = sqlGet<{ readonly state: string }>(
        store.db,
        `SELECT state FROM outbox WHERE id = ?`,
        outboxId,
      );
      if (
        existing !== undefined &&
        existing.state !== "failed" &&
        existing.state !== "cancelled" &&
        !store.cancelOutboxEntry(outboxId)
      ) {
        throw new KnownFailure("Message is already being sent or has already been sent");
      }
    }
    const target = { id, state: "open" } as const;
    const previous = setState(store, target);
    if (previous === undefined && !setAbsentInboxItemState(store, target)) {
      throw new KnownFailure("That item is no longer in Airdust");
    }
    reopenUnsentDraft(store, id);
    if (outboxId === undefined) setWakeTime(store, { id, previousState: previous?.state, nowMs });
    return previous;
  });
}

/** Has a message that was just queued go out, and says whether it waits for a connection. */
export function reportStaged(
  ctx: DaemonRpcContext,
  staged: { readonly outboxId: string; readonly state: string },
): unknown {
  ctx.onOutboxStaged?.();
  ctx.onMutate();
  return { ...staged, isWaiting: waitsForNetwork(ctx.store, staged.outboxId) };
}
