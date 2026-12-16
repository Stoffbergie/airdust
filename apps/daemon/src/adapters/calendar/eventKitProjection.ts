// @effect-diagnostics globalDate:off
import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { EventKitExportedCalendar, EventKitExportedEvent } from "./eventKitBridge.ts";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export interface LocalCalendarOverrideRow {
  readonly event_id: string;
  readonly rsvp_status: string | null;
  readonly proposed_slot_label: string | null;
  readonly deleted: number;
  readonly title: string | null;
  readonly description: string | null;
  readonly start_at: number | null;
  readonly end_at: number | null;
  readonly calendar_id: string | null;
  readonly location_name: string | null;
}

function isTeamsMeetingUrl(rawUrl: string | undefined): boolean {
  if (rawUrl === undefined || rawUrl.length === 0) return false;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === "teams.microsoft.com" || host.endsWith(".teams.microsoft.com");
  } catch {
    return false;
  }
}

function formatCalendarDisplayName(calendarTitle: string, sourceTitle: string | undefined): string {
  const title = calendarTitle.trim();
  const src = sourceTitle?.trim() ?? "";
  if (title.toLowerCase() === "calendar" && src.length > 0) return src;
  return title || src || "Calendar";
}

export function classifyCalendarTone(fields: {
  readonly accountId: string;
  readonly calendarId: string;
  readonly calendarTitle: string;
  readonly sourceTitle?: string | undefined;
  readonly sourceType?: string | undefined;
  readonly url?: string | undefined;
}): "personal" | "work" | "teams" {
  const hay =
    `${fields.sourceTitle ?? ""} ${fields.accountId} ${fields.calendarId} ${fields.calendarTitle}`.toLowerCase();
  if (hay.includes("teams") || isTeamsMeetingUrl(fields.url)) return "teams";
  if (
    fields.sourceType === "local" ||
    fields.sourceType === "birthdays" ||
    fields.sourceType === "mobileme" ||
    hay.includes("icloud") ||
    hay.includes("personal") ||
    hay.includes("home") ||
    hay.includes("family") ||
    hay.includes("birthday")
  ) {
    return "personal";
  }
  return "work";
}

export function upsertEventKitCalendarAccount(store: StoreDb, cal: EventKitExportedCalendar): void {
  const tone = classifyCalendarTone(cal);
  const displayName = formatCalendarDisplayName(cal.calendarTitle, cal.sourceTitle);
  store.upsertAccount({
    id: cal.accountId,
    source: "calendar",
    displayName,
    label: cal.sourceTitle || displayName,
    address: cal.calendarId,
    isPersonal: tone === "personal",
    freshness: "live",
    enabled: true,
    signatureText: "",
    metaJson: cal.colorHex.startsWith("#") ? JSON.stringify({ color: cal.colorHex }) : "{}",
  });
}

export function ensureEventKitAccount(
  store: StoreDb,
  ev: EventKitExportedEvent,
  tone: "personal" | "work" | "teams",
): void {
  const displayName = formatCalendarDisplayName(ev.calendarTitle, ev.sourceTitle);
  store.upsertAccount({
    id: ev.accountId,
    source: "calendar",
    displayName,
    label: ev.sourceTitle || displayName,
    address: ev.calendarId,
    isPersonal: tone === "personal",
    freshness: "live",
    enabled: true,
    signatureText: "",
    metaJson:
      ev.colorHex !== undefined && ev.colorHex.startsWith("#")
        ? JSON.stringify({ color: ev.colorHex })
        : "{}",
  });
}

export function syncEventKitInviteProjection(
  store: StoreDb,
  ev: EventKitExportedEvent,
  resolved: {
    readonly eventRowId: string;
    readonly inviteId: string;
    readonly title: string;
    readonly startMs: number;
    readonly notes: string;
  },
): void {
  const start = new Date(resolved.startMs);
  const hh = String(start.getHours()).padStart(2, "0");
  const mm = String(start.getMinutes()).padStart(2, "0");
  const triage = sqlGet<{
    readonly state: string;
    readonly unread_override: number | null;
    readonly flagged_override: number | null;
  }>(
    store.db,
    `SELECT state, unread_override, flagged_override FROM local_triage_intent WHERE inbox_id = ?`,
    resolved.inviteId,
  );
  store.db
    .prepare(
      `INSERT OR REPLACE INTO inbox_items(
         id, account_id, account_label, source, kind, target_id, thread_id, calendar_day, calendar_day_num,
         sender, title, snippet, time_label, group_label, arrived_at, event_start_at, state, unread, flagged
       ) VALUES (?, ?, ?, 'calendar', 'calendar', ?, ?, ?, ?, ?, ?, ?, ?, 'Upcoming', ?, ?, ?, ?, ?)`,
    )
    .run(
      resolved.inviteId,
      ev.accountId,
      ev.calendarTitle,
      resolved.eventRowId,
      resolved.eventRowId,
      DAY_NAMES[start.getDay()] ?? "Tue",
      start.getDate(),
      resolved.title,
      `${hh}:${mm} · ${ev.organizerName || ev.calendarTitle}`,
      resolved.notes.slice(0, 140),
      `${hh}:${mm}`,
      resolved.startMs,
      resolved.startMs,
      triage?.state ?? "open",
      triage?.unread_override ?? 1,
      triage?.flagged_override ?? 0,
    );
}
