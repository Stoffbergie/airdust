// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { type EventKitExportedEvent, readEventKitEventsAsync } from "./calendar/eventKitBridge.ts";
import { detectSlackInstallFlavor } from "./slack/slackSessionReader.ts";
import { hasTeamsLocalProfile } from "./teams/tokenStore.ts";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const EVENTKIT_UPSERT_SQL = `INSERT INTO calendar_events(
  id, account_id, source, calendar_id, calendar_label, provider_event_id, occurrence_key, ical_uid,
  title, description, start_at, end_at, day_of_month, start_hour, duration_minutes, is_all_day, is_long,
  organizer_name, organizer_email, rsvp_status, proposed_slot_label, rsvp_capability, invite_id,
  location_name, join_url, attendees_json
) VALUES (?, ?, 'calendar', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'calendar_handoff', ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  account_id = excluded.account_id, calendar_id = excluded.calendar_id, calendar_label = excluded.calendar_label,
  title = excluded.title, description = excluded.description, start_at = excluded.start_at,
  end_at = excluded.end_at, day_of_month = excluded.day_of_month, start_hour = excluded.start_hour,
  duration_minutes = excluded.duration_minutes, rsvp_status = excluded.rsvp_status,
  proposed_slot_label = excluded.proposed_slot_label,
  invite_id = excluded.invite_id, location_name = excluded.location_name,
  join_url = excluded.join_url, attendees_json = excluded.attendees_json`;

interface LocalCalendarOverrideRow {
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

function resolveDefaultCalendarHelperPath(): string {
  const envPath = process.env["AIRDUST_CALENDAR_HELPER"];
  if (envPath !== undefined && envPath.length > 0) {
    return envPath;
  }
  const moduleDir = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
  return NodePath.resolve(
    moduleDir,
    "..",
    "..",
    "..",
    "calendar-helper",
    ".build",
    "release",
    "airdust-calendar-helper",
  );
}

function syncLiveChatPresence(store: StoreDb): void {
  if (hasTeamsLocalProfile()) {
    store.upsertAccount({
      id: "teams:local:detected",
      source: "teams",
      displayName: "Microsoft Teams (local session detected)",
      label: "Teams",
      address: "Local Teams 2 cache",
      isPersonal: false,
      freshness: "stale",
      enabled: true,
      signatureText: "",
    });
  }
  const slackFlavor = detectSlackInstallFlavor();
  if (slackFlavor !== undefined) {
    store.upsertAccount({
      id: `slack:${slackFlavor}:detected`,
      source: "slack",
      displayName: `Slack Desktop (${slackFlavor})`,
      label: "Slack",
      address: "Local Slack Desktop cache",
      isPersonal: false,
      freshness: "stale",
      enabled: true,
      signatureText: "",
    });
  }
}

function isTeamsMeetingUrl(rawUrl: string | undefined): boolean {
  if (rawUrl === undefined || rawUrl.length === 0) {
    return false;
  }
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === "teams.microsoft.com" || host.endsWith(".teams.microsoft.com");
  } catch {
    return false;
  }
}

function classifyEventTone(ev: EventKitExportedEvent): "personal" | "work" | "teams" {
  const hay =
    `${ev.sourceTitle ?? ""} ${ev.accountId} ${ev.calendarId} ${ev.calendarTitle}`.toLowerCase();
  if (hay.includes("teams") || isTeamsMeetingUrl(ev.url)) {
    return "teams";
  }
  if (
    ev.sourceType === "local" ||
    ev.sourceType === "birthdays" ||
    ev.sourceType === "mobileme" ||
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

function syncEventKitInviteProjection(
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

function ensureEventKitAccount(
  store: StoreDb,
  ev: EventKitExportedEvent,
  tone: "personal" | "work" | "teams",
): void {
  if (store.getAccountSeq(ev.accountId) !== undefined) {
    return;
  }
  store.upsertAccount({
    id: ev.accountId,
    source: "calendar",
    displayName: ev.calendarTitle,
    label: ev.calendarTitle,
    address: ev.calendarId,
    isPersonal: tone === "personal",
    freshness: "live",
    enabled: true,
    signatureText: "",
  });
}

function resolveEventKitFields(
  ev: EventKitExportedEvent,
  override: LocalCalendarOverrideRow | undefined,
) {
  const startMs = override?.start_at ?? ev.startMs;
  const endMs = override?.end_at ?? ev.endMs;
  const rsvpStatus = override?.rsvp_status ?? ev.rsvpStatus;
  return {
    tone: (override?.calendar_id as "personal" | "work" | "teams" | null) ?? classifyEventTone(ev),
    startMs,
    endMs,
    title: override?.title ?? ev.title,
    notes: override?.description ?? ev.notes,
    rsvpStatus,
    proposedSlotLabel: override?.proposed_slot_label ?? null,
    location: override?.location_name ?? ev.location ?? null,
    start: new Date(startMs),
    durMin: Math.max(15, Math.round((endMs - startMs) / 60_000)),
  };
}

function upsertSingleEventKitEvent(
  store: StoreDb,
  insEv: ReturnType<StoreDb["db"]["prepare"]>,
  ev: EventKitExportedEvent,
  override: LocalCalendarOverrideRow | undefined,
): void {
  const eventRowId = `ek-${ev.providerEventId}-${ev.occurrenceKey}`;
  if (override?.deleted === 1) {
    store.db.prepare(`DELETE FROM calendar_events WHERE id = ?`).run(eventRowId);
    store.db.prepare(`DELETE FROM inbox_items WHERE id = ?`).run(`invite-${eventRowId}`);
    return;
  }
  const fields = resolveEventKitFields(ev, override);
  ensureEventKitAccount(store, ev, fields.tone);
  const inviteId =
    fields.rsvpStatus === "pending" || ev.rsvpStatus === "pending" ? `invite-${eventRowId}` : null;
  insEv.run(
    eventRowId,
    ev.accountId,
    fields.tone,
    ev.calendarTitle,
    ev.providerEventId,
    ev.occurrenceKey,
    ev.icalUid,
    fields.title,
    fields.notes,
    fields.startMs,
    fields.endMs,
    fields.start.getDate(),
    fields.start.getHours() + fields.start.getMinutes() / 60,
    fields.durMin,
    ev.isAllDay ? 1 : 0,
    fields.endMs - fields.startMs > 86_400_000 ? 1 : 0,
    ev.organizerName,
    ev.organizerEmail,
    fields.rsvpStatus,
    fields.proposedSlotLabel,
    inviteId,
    fields.location,
    ev.url ?? null,
    JSON.stringify(ev.attendees),
  );
  if (inviteId !== null && fields.rsvpStatus === "pending") {
    syncEventKitInviteProjection(store, ev, {
      eventRowId,
      inviteId,
      title: fields.title,
      startMs: fields.startMs,
      notes: fields.notes,
    });
  } else {
    store.db.prepare(`DELETE FROM inbox_items WHERE id = ?`).run(`invite-${eventRowId}`);
  }
}

/**
 * Asynchronously reads EventKit events without blocking daemon RPC requests and preserves local
 * edits.
 */
export async function syncLiveEventKitAsync(store: StoreDb, helperPath?: string): Promise<boolean> {
  const resolvedPath = helperPath ?? resolveDefaultCalendarHelperPath();
  const result = await readEventKitEventsAsync(resolvedPath);
  if (!result.ok) {
    return false;
  }
  const overrides = new Map<string, LocalCalendarOverrideRow>();
  for (const ov of sqlAll<LocalCalendarOverrideRow>(
    store.db,
    `SELECT event_id, rsvp_status, proposed_slot_label, deleted, title, description,
            start_at, end_at, calendar_id, location_name
     FROM local_calendar_overrides`,
  )) {
    overrides.set(ov.event_id, ov);
  }
  store.transaction(() => {
    const insEv = store.db.prepare(EVENTKIT_UPSERT_SQL);
    const activeIds = new Set<string>();
    for (const ev of result.events) {
      const eventRowId = `ek-${ev.providerEventId}-${ev.occurrenceKey}`;
      activeIds.add(eventRowId);
      upsertSingleEventKitEvent(store, insEv, ev, overrides.get(eventRowId));
    }
    const existing = sqlAll<{ readonly id: string }>(
      store.db,
      `SELECT id FROM calendar_events WHERE id LIKE 'ek-%'`,
    );
    for (const row of existing) {
      if (!activeIds.has(row.id)) {
        store.db.prepare(`DELETE FROM calendar_events WHERE id = ?`).run(row.id);
        store.db.prepare(`DELETE FROM inbox_items WHERE id = ?`).run(`invite-${row.id}`);
      }
    }
  });
  store.bumpRevision();
  return true;
}

/** Probes local macOS zero-sign-in chat providers (Teams 2, Slack Desktop) read-only. */
export function syncLiveDesktopProviders(store: StoreDb): void {
  syncLiveChatPresence(store);
}
