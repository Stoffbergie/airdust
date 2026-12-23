import type {
  CalendarEventMutationInput,
  InboxItemView,
  InboxPlace,
  MailFolderKind,
} from "@airdust/contracts";

import { readMailFolderItems } from "../adapters/mail/mailFolders.ts";
import { reopenUnsentDraft } from "../store/DraftMutations.ts";
import { setAbsentInboxItemState, type setInboxItemState } from "../store/InboxMutations.ts";
import { queryInboxItemsByStates } from "../store/InboxQueries.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";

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

export function optStr(p: Record<string, unknown>, key: string): string | undefined {
  return typeof p[key] === "string" ? p[key] : undefined;
}

export function resolveMailAccount(
  store: StoreDb,
  p: Record<string, unknown>,
  inboxId?: string,
): { readonly accountId: string; readonly accountAddress: string } {
  const explicitId = optStr(p, "accountId");
  const explicitAddress = optStr(p, "accountAddress");
  if (explicitId !== undefined) {
    const stored = sqlGet<{ readonly id: string; readonly address: string }>(
      store.db,
      `SELECT id, address FROM accounts WHERE id = ?`,
      explicitId,
    );
    if (stored !== undefined && stored.address.length > 0) {
      return { accountId: stored.id, accountAddress: stored.address };
    }
    if (explicitAddress !== undefined) {
      return { accountId: explicitId, accountAddress: explicitAddress };
    }
  }
  if (inboxId !== undefined && inboxId.length > 0) {
    const row = sqlGet<{ readonly account_id: string; readonly address: string }>(
      store.db,
      `SELECT i.account_id, COALESCE(a.address, i.account_label) AS address
       FROM inbox_items i LEFT JOIN accounts a ON a.id = i.account_id
       WHERE i.id = ?`,
      inboxId,
    );
    if (row !== undefined) {
      return { accountId: row.account_id, accountAddress: row.address };
    }
  }
  const named = sqlGet<{ readonly id: string; readonly address: string }>(
    store.db,
    `SELECT id, address FROM accounts
     WHERE source = 'mail' AND lower(address) = lower(?) ORDER BY enabled DESC, seq ASC LIMIT 1`,
    explicitAddress ?? "",
  );
  if (named !== undefined) return { accountId: named.id, accountAddress: named.address };
  const fallback = sqlGet<{ readonly id: string; readonly address: string }>(
    store.db,
    `SELECT id, address FROM accounts WHERE source = 'mail' AND enabled = 1 ORDER BY seq ASC LIMIT 1`,
  );
  if (fallback === undefined) {
    throw new Error("No mail account available for staging");
  }
  return { accountId: fallback.id, accountAddress: explicitAddress ?? fallback.address };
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
    reminderMinutes: optNum(p, "reminderMinutes"),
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

function readRestorePlace(value: unknown): InboxPlace {
  const place = typeof value === "object" && value !== null ? value : {};
  const requested = "state" in place ? place.state : undefined;
  const state = RESTORABLE_STATES.find((known) => known === requested) ?? "open";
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
 * Puts an item back where a move took it from, and returns the state it has again. The mail of an
 * approval is stopped when its `outboxId` is given, and a draft whose mail is not sent waits again.
 * With no place or mail to go back to, the item counts as new, like one that woke from a snooze.
 */
export function applyInboxUndo(
  store: StoreDb,
  p: Record<string, unknown>,
  nowMs: number,
  setState: typeof setInboxItemState,
): InboxPlace["state"] {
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
  return place.state;
}
