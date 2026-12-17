// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import {
  type EventKitWritePayload,
  type EventKitWriteResult,
  writeEventKitEventAsync,
} from "./eventKitBridge.ts";

/** Injectable writer used to test Calendar writeback gating without running EventKit. */
export type EventKitWriteExecutor = (
  op: "create" | "update" | "delete",
  payload: EventKitWritePayload,
) => Promise<EventKitWriteResult>;

function resolveCalendarHelperPath(): string {
  const envPath = process.env["AIRDUST_CALENDAR_HELPER"];
  if (envPath !== undefined && envPath.length > 0) return envPath;
  const moduleDir = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
  return NodePath.resolve(
    moduleDir,
    "..",
    "..",
    "..",
    "..",
    "calendar-helper",
    ".build",
    "release",
    "airdust-calendar-helper",
  );
}

function defaultExecutor(
  op: "create" | "update" | "delete",
  payload: EventKitWritePayload,
): Promise<EventKitWriteResult> {
  return writeEventKitEventAsync(resolveCalendarHelperPath(), op, payload);
}

function extractNativeCalendarId(accountId: string): string | undefined {
  if (!accountId.startsWith("calendar:")) return undefined;
  const raw = accountId.slice("calendar:".length);
  if (raw === "work" || raw === "personal" || raw === "teams") return undefined;
  return raw;
}

function reconcileCalendarInboxLinks(store: StoreDb, eventId: string, nextId: string): void {
  if (nextId === eventId) return;
  const oldInviteId = `invite-${eventId}`;
  const nextInviteId = `invite-${nextId}`;
  store.db.prepare(`DELETE FROM inbox_items WHERE id = ?`).run(nextInviteId);
  store.db
    .prepare(
      `UPDATE inbox_items
       SET id = ?, target_id = ?, thread_id = CASE WHEN thread_id = ? THEN ? ELSE thread_id END
       WHERE id = ?`,
    )
    .run(nextInviteId, nextId, eventId, nextId, oldInviteId);
  store.db.prepare(`UPDATE inbox_items SET target_id = ? WHERE target_id = ?`).run(nextId, eventId);
}

function reconcileNativeCalendarEvent(
  store: StoreDb,
  args: {
    readonly eventId: string;
    readonly fallbackAccountId: string;
    readonly isLocalOnly: boolean;
    readonly res: EventKitWriteResult;
  },
): void {
  const providerEventId = args.res.providerEventId;
  if (!args.res.ok || providerEventId === undefined) {
    return;
  }
  const nextAccountId =
    args.res.calendarId !== undefined ? `calendar:${args.res.calendarId}` : args.fallbackAccountId;
  const nextId =
    args.res.occurrenceKey !== undefined
      ? `ek-${providerEventId}-${args.res.occurrenceKey}`
      : args.eventId;
  const oldInviteId = `invite-${args.eventId}`;
  const nextInviteId = `invite-${nextId}`;
  store.transaction(() => {
    store.db
      .prepare(
        `UPDATE calendar_events
         SET id = ?, account_id = ?, provider_event_id = ?, ical_uid = COALESCE(?, ical_uid),
             occurrence_key = COALESCE(?, occurrence_key),
             calendar_label = COALESCE(?, calendar_label),
             invite_id = CASE WHEN invite_id = ? THEN ? ELSE invite_id END
         WHERE id = ?`,
      )
      .run(
        nextId,
        nextAccountId,
        providerEventId,
        args.res.icalUid ?? null,
        args.res.occurrenceKey ?? null,
        args.res.calendarTitle ?? null,
        oldInviteId,
        nextInviteId,
        args.eventId,
      );
    reconcileCalendarInboxLinks(store, args.eventId, nextId);
    store.db.prepare(`DELETE FROM local_calendar_overrides WHERE event_id = ?`).run(args.eventId);
    if (nextId !== args.eventId) {
      store.db.prepare(`DELETE FROM local_calendar_overrides WHERE event_id = ?`).run(nextId);
    }
  });
  store.bumpRevision();
}

/**
 * Mirrors a local calendar event create/update to macOS EventKit when `mode === "live"` and
 * `store.allowWriteback === true`. Reconciles the native `provider_event_id` on creation.
 */
export async function syncCalendarUpsertWriteback(
  store: StoreDb,
  options: {
    readonly mode: "live" | "local-fixtures";
    readonly eventId: string;
    readonly isNew: boolean;
    readonly executor?: EventKitWriteExecutor | undefined;
  },
): Promise<EventKitWriteResult> {
  if (options.mode !== "live" || !store.allowWriteback) {
    return { ok: false, error: "writeback_disabled" };
  }
  const row = sqlGet<{
    readonly account_id: string;
    readonly provider_event_id: string;
    readonly title: string;
    readonly description: string;
    readonly start_at: number;
    readonly end_at: number;
    readonly is_all_day: number;
    readonly location_name: string | null;
    readonly reminder_minutes: number | null;
  }>(
    store.db,
    `SELECT account_id, provider_event_id, title, description, start_at, end_at, is_all_day,
            location_name, reminder_minutes
     FROM calendar_events WHERE id = ?`,
    options.eventId,
  );
  if (row === undefined) {
    return { ok: false, error: "event_not_found" };
  }
  const isLocalOnly = row.provider_event_id === options.eventId || options.isNew;
  const exec = options.executor ?? defaultExecutor;
  const res = await exec(isLocalOnly ? "create" : "update", {
    providerEventId: isLocalOnly ? undefined : row.provider_event_id,
    calendarId: isLocalOnly ? extractNativeCalendarId(row.account_id) : undefined,
    title: row.title,
    notes: row.description,
    location: row.location_name ?? "",
    startMs: row.start_at,
    endMs: row.end_at,
    isAllDay: row.is_all_day === 1,
    reminderMinutes: isLocalOnly ? (row.reminder_minutes ?? undefined) : undefined,
  });
  reconcileNativeCalendarEvent(store, {
    eventId: options.eventId,
    fallbackAccountId: row.account_id,
    isLocalOnly,
    res,
  });
  return res;
}

/**
 * Mirrors a local calendar event deletion to macOS EventKit when `mode === "live"` and
 * `store.allowWriteback === true`.
 */
export async function syncCalendarDeleteWriteback(
  store: StoreDb,
  options: {
    readonly mode: "live" | "local-fixtures";
    readonly providerEventId: string | undefined;
    readonly executor?: EventKitWriteExecutor | undefined;
  },
): Promise<EventKitWriteResult> {
  if (options.mode !== "live" || !store.allowWriteback) {
    return { ok: false, error: "writeback_disabled" };
  }
  if (options.providerEventId === undefined || options.providerEventId.startsWith("ev-local-")) {
    return { ok: false, error: "local_only_event" };
  }
  const exec = options.executor ?? defaultExecutor;
  return exec("delete", { providerEventId: options.providerEventId });
}
