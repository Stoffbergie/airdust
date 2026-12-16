import type { CalendarEventMutationInput } from "@airdust/contracts";

import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";

export const ALLOWED_SOURCE_IDS = new Set<string>([
  "mail",
  "teams",
  "calendar",
  "notes",
  "reminders",
  "slack",
]);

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
  if (explicitId !== undefined && explicitAddress !== undefined) {
    return { accountId: explicitId, accountAddress: explicitAddress };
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
  const fallback = sqlGet<{ readonly id: string; readonly address: string }>(
    store.db,
    `SELECT id, address FROM accounts WHERE source = 'mail' AND enabled = 1 ORDER BY seq ASC LIMIT 1`,
  );
  if (fallback === undefined) {
    throw new Error("No mail account available for staging");
  }
  return { accountId: fallback.id, accountAddress: explicitAddress ?? fallback.address };
}

export function buildCalendarMutation(p: Record<string, unknown>): CalendarEventMutationInput {
  const cal = p["calendarId"];
  return {
    id: optStr(p, "id"),
    title: str(p, "title", "Untitled event"),
    calendarId: cal === "personal" || cal === "teams" ? cal : "work",
    dayOfMonth: Number(p["dayOfMonth"] ?? 8),
    dateKey: optStr(p, "dateKey"),
    startHour: Number(p["startHour"] ?? 10),
    durationMinutes: Number(p["durationMinutes"] ?? 30),
    locationName: optStr(p, "locationName"),
    reminderMinutes: typeof p["reminderMinutes"] === "number" ? p["reminderMinutes"] : undefined,
    description: optStr(p, "description"),
  };
}
