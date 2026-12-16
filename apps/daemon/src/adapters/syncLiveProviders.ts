// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { type EventKitExportedEvent, readEventKitEvents } from "./calendar/eventKitBridge.ts";
import { detectSlackInstallFlavor } from "./slack/slackSessionReader.ts";
import { hasTeamsLocalProfile } from "./teams/tokenStore.ts";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const EVENTKIT_UPSERT_SQL = `INSERT INTO calendar_events(
  id, account_id, source, calendar_id, calendar_label, provider_event_id, occurrence_key, ical_uid,
  title, description, start_at, end_at, day_of_month, start_hour, duration_minutes, is_all_day, is_long,
  organizer_name, organizer_email, rsvp_status, rsvp_capability, invite_id, location_name, join_url, attendees_json
) VALUES (?, ?, 'calendar', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'calendar_handoff', ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  account_id = excluded.account_id, calendar_id = excluded.calendar_id, calendar_label = excluded.calendar_label,
  title = excluded.title, description = excluded.description, start_at = excluded.start_at,
  end_at = excluded.end_at, day_of_month = excluded.day_of_month, start_hour = excluded.start_hour,
  duration_minutes = excluded.duration_minutes, rsvp_status = excluded.rsvp_status,
  invite_id = excluded.invite_id, location_name = excluded.location_name,
  join_url = excluded.join_url, attendees_json = excluded.attendees_json`;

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
  const hay = `${ev.accountId} ${ev.calendarId} ${ev.calendarTitle}`.toLowerCase();
  if (hay.includes("teams") || isTeamsMeetingUrl(ev.url)) {
    return "teams";
  }
  if (hay.includes("icloud") || hay.includes("personal") || hay.includes("home")) {
    return "personal";
  }
  return "work";
}

function syncEventKitInviteProjection(
  store: StoreDb,
  ev: EventKitExportedEvent,
  eventRowId: string,
  inviteId: string,
): void {
  const start = new Date(ev.startMs);
  const hh = String(start.getUTCHours()).padStart(2, "0");
  const mm = String(start.getUTCMinutes()).padStart(2, "0");
  const triage = sqlGet<{
    readonly state: string;
    readonly unread_override: number | null;
    readonly flagged_override: number | null;
  }>(
    store.db,
    `SELECT state, unread_override, flagged_override FROM local_triage_intent WHERE inbox_id = ?`,
    inviteId,
  );
  store.db
    .prepare(
      `INSERT OR REPLACE INTO inbox_items(
         id, account_id, account_label, source, kind, target_id, thread_id, calendar_day, calendar_day_num,
         sender, title, snippet, time_label, group_label, arrived_at, event_start_at, state, unread, flagged
       ) VALUES (?, ?, ?, 'calendar', 'calendar', ?, ?, ?, ?, ?, ?, ?, ?, 'Upcoming', ?, ?, ?, ?, ?)`,
    )
    .run(
      inviteId,
      ev.accountId,
      ev.calendarTitle,
      eventRowId,
      eventRowId,
      DAY_NAMES[start.getUTCDay()] ?? "Tue",
      start.getUTCDate(),
      ev.title,
      `${hh}:${mm} · ${ev.organizerName || ev.calendarTitle}`,
      ev.notes.slice(0, 140),
      `${hh}:${mm}`,
      ev.startMs,
      ev.startMs,
      triage?.state ?? "open",
      triage?.unread_override ?? 1,
      triage?.flagged_override ?? 0,
    );
}

function upsertSingleEventKitEvent(
  store: StoreDb,
  insEv: ReturnType<StoreDb["db"]["prepare"]>,
  ev: EventKitExportedEvent,
): void {
  const tone = classifyEventTone(ev);
  if (store.getAccountSeq(ev.accountId) === undefined) {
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
  const start = new Date(ev.startMs);
  const durMin = Math.max(15, Math.round((ev.endMs - ev.startMs) / 60_000));
  const eventRowId = `ek-${ev.providerEventId}-${ev.occurrenceKey}`;
  const inviteId = ev.rsvpStatus === "pending" ? `invite-${eventRowId}` : null;
  insEv.run(
    eventRowId,
    ev.accountId,
    tone,
    ev.calendarTitle,
    ev.providerEventId,
    ev.occurrenceKey,
    ev.icalUid,
    ev.title,
    ev.notes,
    ev.startMs,
    ev.endMs,
    start.getUTCDate(),
    start.getUTCHours() + start.getUTCMinutes() / 60,
    durMin,
    ev.isAllDay ? 1 : 0,
    ev.endMs - ev.startMs > 86_400_000 ? 1 : 0,
    ev.organizerName,
    ev.organizerEmail,
    ev.rsvpStatus,
    inviteId,
    ev.location ?? null,
    ev.url ?? null,
    JSON.stringify(ev.attendees),
  );
  if (inviteId !== null) {
    syncEventKitInviteProjection(store, ev, eventRowId, inviteId);
  } else {
    store.db.prepare(`DELETE FROM inbox_items WHERE id = ?`).run(`invite-${eventRowId}`);
  }
}

function syncLiveEventKit(store: StoreDb, helperPath?: string): void {
  const resolvedPath = helperPath ?? resolveDefaultCalendarHelperPath();
  const events = readEventKitEvents(resolvedPath);
  if (events.length === 0) {
    return;
  }
  store.transaction(() => {
    const insEv = store.db.prepare(EVENTKIT_UPSERT_SQL);
    const activeIds = new Set<string>();
    for (const ev of events) {
      activeIds.add(`ek-${ev.providerEventId}-${ev.occurrenceKey}`);
      upsertSingleEventKitEvent(store, insEv, ev);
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
}

/** Probes local macOS zero-sign-in providers (Teams 2, Slack Desktop, EventKit) read-only. */
export function syncLiveDesktopProviders(
  store: StoreDb,
  options: { readonly nowMs: number; readonly calendarHelperPath?: string | undefined },
): void {
  syncLiveChatPresence(store);
  syncLiveEventKit(store, options.calendarHelperPath);
}
