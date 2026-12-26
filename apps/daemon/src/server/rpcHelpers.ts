import {
  type CalendarEventMutationInput,
  type CalendarEventView,
  type InboxItemView,
  type InboxPlace,
  type MailFolderKind,
  NewCalendarRepeat,
} from "@airdust/contracts";

import { readMailFolderItems } from "../adapters/mail/mailFolders.ts";
import { queryCalendarEvent } from "../store/CalendarQueries.ts";
import type { ChatClock } from "../store/chatTimeLabels.ts";
import { reopenUnsentDraft } from "../store/draftApprovals.ts";
import { setAbsentInboxItemState, type setInboxItemState } from "../store/InboxMutations.ts";
import { queryInboxItemsByStates } from "../store/InboxQueries.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { DaemonRpcContext } from "./DaemonRpcHandlers.ts";

const ALLOWED_SOURCE_IDS = new Set<string>([
  "mail",
  "teams",
  "calendar",
  "notes",
  "reminders",
  "slack",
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

/** Reads which account is meant, for mail or chats, which has to be switched on. */
export function requireActiveAccountId(store: StoreDb, p: Record<string, unknown>): string {
  const accountId = str(p, "accountId");
  const account = sqlGet(
    store.db,
    `SELECT 1 FROM accounts WHERE id = ? AND enabled = 1`,
    accountId,
  );
  if (account === undefined) throw new Error("This account is turned off");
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
  if (account === undefined) throw new Error("Choose an account to send from");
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
  if (event === undefined) throw new Error("This event is no longer in your calendar");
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
      states: ["settled", "archived"],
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
  return readMailFolderItems({
    role,
    accountId,
    folderId,
    enabledAccountIds,
    accountLabels: labels,
    limit: limit ?? 150,
  });
}

const RESTORABLE_STATES = ["open", "settled", "archived", "deleted", "snoozed"] as const;

function readFolder(place: object): InboxPlace["folder"] {
  const folder = "folder" in place ? place.folder : undefined;
  if (typeof folder !== "object" || folder === null) return undefined;
  if (!("path" in folder) || !Array.isArray(folder.path)) return undefined;
  return {
    path: folder.path.filter((name) => typeof name === "string"),
    isNew: "isNew" in folder && folder.isNew === true,
  };
}

function readRestorePlace(value: unknown): InboxPlace {
  const place = typeof value === "object" && value !== null ? value : {};
  const requested = "state" in place ? place.state : undefined;
  const state = RESTORABLE_STATES.find((known) => known === requested) ?? "open";
  if (state === "archived") return { state, folder: readFolder(place) };
  if (state !== "snoozed") return { state };
  const wakeAt = "snoozedUntil" in place ? place.snoozedUntil : undefined;
  const label = "snoozeLabel" in place ? place.snoozeLabel : undefined;
  return {
    state,
    snoozedUntil: typeof wakeAt === "number" ? wakeAt : undefined,
    snoozeLabel: typeof label === "string" ? label : undefined,
  };
}

/**
 * Puts an item back where a move took it from, and returns that place. The mail of an approval is
 * stopped when its `outboxId` is given, and a draft whose mail is not sent waits again. With no
 * place or mail to go back to, the item counts as new, like one that woke from a snooze.
 */
export function applyInboxUndo(
  store: StoreDb,
  p: Record<string, unknown>,
  nowMs: number,
  setState: typeof setInboxItemState,
): InboxPlace {
  const id = str(p, "id");
  const place = readRestorePlace(p["restore"]);
  const outboxId = optStr(p, "outboxId");
  store.transaction(() => {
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
        throw new Error("Message is already being sent or has already been sent");
      }
    }
    const target = { id, ...place };
    if (setState(store, target) === undefined && !setAbsentInboxItemState(store, target)) {
      throw new Error("That item is no longer in Airdust");
    }
    reopenUnsentDraft(store, id);
    if (outboxId === undefined && p["restore"] === undefined) {
      store.db
        .prepare(`UPDATE local_triage_intent SET woke_at = ? WHERE inbox_id = ?`)
        .run(nowMs, id);
    }
  });
  return place;
}
