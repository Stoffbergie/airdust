// @effect-diagnostics globalDate:off
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import { hashBearerToken, type StoreDb } from "../store/StoreDb.ts";
import { AGENT_ACTIVITY_SEED, AGENT_CONNECTIONS_SEED } from "./agentDraftSeeds.ts";
import { CALENDAR_EVENTS_SEED } from "./calendarSeeds.ts";
import { CHAT_DRAFT_SEED_JSON, DRAFT_CITATIONS_SEED, MAIL_DRAFT_SEED_JSON } from "./draftSeeds.ts";

const DAY_MS = 86_400_000;

function triageIntentFor(store: StoreDb, inboxId: string, defaultUnread: number) {
  const row = sqlGet<{
    readonly state: string;
    readonly unread_override: number | null;
    readonly flagged_override: number | null;
  }>(
    store.db,
    `SELECT state, unread_override, flagged_override FROM local_triage_intent WHERE inbox_id = ?`,
    inboxId,
  );
  return {
    state: row?.state ?? "open",
    unread: row?.unread_override ?? defaultUnread,
    flagged: row?.flagged_override ?? 0,
  };
}

/** Adds the owner of the sample data to an invite, with what they said to it. */
function inviteOwner(attendeesJson: string, responseStatus: string): string {
  const others = JSON.parse(attendeesJson) as ReadonlyArray<{
    readonly email?: string;
    readonly role?: string;
  }>;
  const owner = { name: "Dirk Beukes", email: "dirk@tidewell.co", initials: "DB", tint: "d" };
  const isOwner = (entry: { readonly email?: string; readonly role?: string }) =>
    entry.role === "You" || entry.email?.toLowerCase() === owner.email;
  const withoutOwner = others.filter((entry) => !isOwner(entry));
  return JSON.stringify([...withoutOwner, { ...owner, role: "You", responseStatus }]);
}

function loadDeletedEventIds(store: StoreDb): ReadonlySet<string> {
  const rows = sqlAll<{ readonly event_id: string }>(
    store.db,
    `SELECT event_id FROM local_calendar_overrides WHERE deleted = 1`,
  );
  return new Set(rows.map((row) => row.event_id));
}

function seedCalendarEvents(store: StoreDb, nowMs: number) {
  const dayStart = nowMs - (nowMs % DAY_MS);
  const d = new Date(nowMs);
  const todayDay = d.getUTCDate();
  const at = (dayOffset: number, hour: number) =>
    Date.UTC(
      d.getUTCFullYear(),
      d.getUTCMonth(),
      todayDay + dayOffset,
      Math.floor(hour),
      Math.round((hour % 1) * 60),
    );

  const deletedIds = loadDeletedEventIds(store);
  const insEv = store.db.prepare(
    `INSERT OR IGNORE INTO calendar_events(
       id, account_id, source, calendar_id, calendar_label, provider_event_id, occurrence_key, ical_uid,
       title, description, start_at, end_at, day_of_month, start_hour, duration_minutes, is_all_day, is_long,
       organizer_name, organizer_email, rsvp_status, rsvp_capability, invite_id, location_name,
       location_address, join_url, linked_thread_id, reminder_minutes, can_edit, attendees_json
     ) VALUES (?, ?, 'calendar', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, 10, ?, ?)`,
  );
  for (const ev of CALENDAR_EVENTS_SEED) {
    if (deletedIds.has(ev.id)) continue;
    const startAt = at(ev.off, ev.h);
    insEv.run(
      ev.id,
      ev.acc,
      ev.cal,
      ev.lbl,
      ev.id,
      `orig:${String(startAt)}`,
      ev.uid,
      ev.title,
      ev.desc,
      startAt,
      startAt + ev.dur * 60_000,
      todayDay + ev.off,
      ev.h,
      ev.dur,
      ev.org,
      ev.email,
      ev.rsvp,
      ev.cap,
      ev.inv,
      ev.loc,
      ev.addr,
      ev.join,
      ev.thread,
      ev.cap === "teams_native" ? 0 : 1,
      ev.cap === "teams_native" && ev.inv !== null ? inviteOwner(ev.att, ev.rsvp) : ev.att,
    );
  }
  return { dayStart, todayDay, at, deletedIds };
}

function seedCalendarInvites(store: StoreDb, nowMs: number): void {
  const { dayStart, todayDay, at, deletedIds } = seedCalendarEvents(store, nowMs);
  if (!deletedIds.has("ev-arch")) {
    const arch = triageIntentFor(store, "invite-arch", 1);
    store.db
      .prepare(
        `INSERT OR IGNORE INTO inbox_items(
           id, account_id, account_label, source, kind, target_id, thread_id, calendar_day, calendar_day_num,
           sender, title, snippet, time_label, group_label, arrived_at, event_start_at, state, unread, flagged, overlap_cue
         ) VALUES ('invite-arch', 'calendar:work', 'Work calendar', 'calendar', 'calendar', 'ev-arch', 'ev-arch', 'Tue', ?, 'Architecture sync', '10:30 – 11:15 · Joris Verhoeven', 'Walking through cold-start benchmarks and ledger sync latency.', '09:20', 'Today', ?, ?, ?, ?, ?, 'overlaps 11:00')`,
      )
      .run(
        todayDay,
        dayStart + 9 * 3_600_000 + 20 * 60_000,
        at(0, 10.5),
        arch.state,
        arch.unread,
        arch.flagged,
      );
  }
  if (!deletedIds.has("ev-board-dryrun")) {
    const board = triageIntentFor(store, "invite-board", 0);
    store.db
      .prepare(
        `INSERT OR IGNORE INTO inbox_items(
           id, account_id, account_label, source, kind, target_id, thread_id, calendar_day, calendar_day_num,
           sender, title, snippet, time_label, group_label, arrived_at, event_start_at, state, unread, flagged
         ) VALUES ('invite-board', 'calendar:work', 'Work calendar', 'calendar', 'calendar', 'ev-board-dryrun', 'ev-board-dryrun', 'Wed', ?, 'Board dry run', 'Annelie Kruger · 30 min', 'Quick dry run of Q4 board deck slides 6 and 9.', 'Wed 15:00', 'Mon 7 Dec', ?, ?, ?, ?, ?)`,
      )
      .run(
        todayDay + 1,
        dayStart - 35 * 3_600_000,
        at(1, 15),
        board.state,
        board.unread,
        board.flagged,
      );
  }
}

const SEEDED_CURSOR = ["fixture:agents", "seeded_connections"] as const;

function markConnectionsSeeded(store: StoreDb, nowMs: number): void {
  store.db
    .prepare(
      `INSERT OR REPLACE INTO sync_cursors(account_id, container_id, cursor_value, updated_at) VALUES (?, ?, '1', ?)`,
    )
    .run(...SEEDED_CURSOR, nowMs);
}

function hasSeededConnections(store: StoreDb, nowMs: number): boolean {
  const cursor = sqlGet(
    store.db,
    `SELECT 1 FROM sync_cursors WHERE account_id = ? AND container_id = ?`,
    ...SEEDED_CURSOR,
  );
  if (cursor !== undefined) return true;
  const count = sqlGet<{ readonly c: number }>(
    store.db,
    `SELECT count(*) AS c FROM connections`,
  )?.c;
  if ((count ?? 0) === 0) return false;
  markConnectionsSeeded(store, nowMs);
  return true;
}

function seedAgentConnections(store: StoreDb, nowMs: number): void {
  if (hasSeededConnections(store, nowMs)) return;
  const insConn = store.db.prepare(
    `INSERT INTO connections(
       id, name, client, token_hash, account_ids_json, groups_json, send_policy,
       last_active, revoked, auth_generation, approved_date, can_text, cannot_text, mac, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, 'known-only', ?, 0, 1, '', '', '', ?, ?)`,
  );
  AGENT_CONNECTIONS_SEED.forEach((c, idx) => {
    const accJson = JSON.stringify(c.accounts);
    const tokenHash = hashBearerToken(c.token);
    const mac = store.signConnectionRecord({
      id: c.id,
      tokenHash,
      accountIdsJson: accJson,
      groupsJson: c.groups,
      sendPolicy: "known-only",
      revoked: 0,
      authGeneration: 1,
    });
    insConn.run(
      c.id,
      c.name,
      c.client,
      tokenHash,
      accJson,
      c.groups,
      c.lastActiveMinutesAgo === null ? null : String(nowMs - c.lastActiveMinutesAgo * 60_000),
      mac,
      nowMs - (idx + 1) * 86_400_000,
    );
  });
  markConnectionsSeeded(store, nowMs);
  const insAct = store.db.prepare(
    `INSERT OR REPLACE INTO activity_log(id, connection_id, title, description, time_label, target_section, target_account_id, target_inbox_id, target_channel_id, created_at)
     VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?)`,
  );
  for (const act of AGENT_ACTIVITY_SEED) {
    insAct.run(
      act.id,
      act.connId,
      act.title,
      act.desc,
      act.sec,
      act.account,
      act.inb,
      act.ch,
      nowMs + act.offMs,
    );
  }
}

function seedDraftRows(store: StoreDb, nowMs: number): void {
  store.db
    .prepare(
      `INSERT OR IGNORE INTO drafts(
         id, inbox_id, draft_ref, kind, account_id, account_address, agent_id, agent_name, agent_client,
         created_time, subject, to_json, cc_json, parent_context_json, body_paragraphs_json,
         closing_text, claims_json, attachments_json, state, updated_at
       ) VALUES ('dr-dk42', 'draft-daniel', 'airdust:draft/dk-42', 'mail', 'mail:dirk@tidewell.co', 'dirk@tidewell.co', 'inbox-assistant', 'Inbox assistant', 'Claude Desktop', '08:52', 'Re: Contract renewal redlines · §4.2', ?, ?, ?, ?, ?, ?, ?, 'pending_review', ?)`,
    )
    .run(
      MAIL_DRAFT_SEED_JSON.to,
      MAIL_DRAFT_SEED_JSON.cc,
      MAIL_DRAFT_SEED_JSON.parent,
      MAIL_DRAFT_SEED_JSON.body,
      "If this looks clean on your side, we can counter-sign tomorrow morning.\nBest, Dirk",
      MAIL_DRAFT_SEED_JSON.claims,
      MAIL_DRAFT_SEED_JSON.attachments,
      nowMs,
    );
  store.db
    .prepare(
      `INSERT OR IGNORE INTO drafts(
         id, inbox_id, draft_ref, kind, account_id, account_address, agent_id, agent_name, agent_client,
         created_time, subject, channel_id, channel_name, to_json, cc_json, parent_context_json,
         body_paragraphs_json, closing_text, claims_json, attachments_json, state, updated_at
       ) VALUES ('dr-ch09', 'draft-launch-chat', 'airdust:draft/ch-09', 'chat', 'teams:tidewell:dirk', 'Tidewell Teams', 'inbox-assistant', 'Inbox assistant', 'Claude Desktop', '09:44', 'Reply in #product-launch', 'product-launch', 'product-launch', '[]', '[]', ?, ?, ?, '[]', '[]', 'pending_review', ?)`,
    )
    .run(
      CHAT_DRAFT_SEED_JSON.parent,
      CHAT_DRAFT_SEED_JSON.body,
      "Let's cut the release notes with Sanne right after the 10:30 architecture sync.",
      nowMs - 5000,
    );
}

function seedAgentDrafts(store: StoreDb, nowMs: number): void {
  const dayStart = nowMs - (nowMs % DAY_MS);
  seedDraftRows(store, nowMs);
  const insCite = store.db.prepare(
    `INSERT OR REPLACE INTO draft_citations(
       draft_id, citation_index, target_handle, target_account_id, source, source_label,
       author_name, author_avatar, author_initials, author_tint, channel_id, time_label,
       title, quote, highlight_text, target_section, target_inbox_id, source_rev
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
  );
  for (const c of DRAFT_CITATIONS_SEED) {
    insCite.run(
      c.draftId,
      c.idx,
      c.handle,
      c.acc,
      c.src,
      c.lbl,
      c.author,
      c.av,
      c.init,
      c.tint,
      c.ch,
      c.time,
      c.title,
      c.quote,
      c.hi,
      c.sec,
      c.inb,
    );
  }
  const daniel = triageIntentFor(store, "draft-daniel", 1);
  store.db
    .prepare(
      `INSERT OR REPLACE INTO inbox_items(
         id, account_id, account_label, source, kind, target_id, thread_id, draft_ref, agent_client,
         sender, title, snippet, time_label, group_label, arrived_at, initials, tint, avatar_url, state, unread, flagged
       ) VALUES ('draft-daniel', 'mail:dirk@tidewell.co', 'dirk@tidewell.co', 'mail', 'agent', 'dr-dk42', 'mail-conv-502', 'airdust:draft/dk-42', 'Claude Desktop', 'Draft · Daniel Kessler', 'Renewal redlines · §4.2', 'Thanks for turning the redlines around quickly. Both the 30-day notice and 5% cap match.', '08:52', 'Today', ?, 'DK', 'd', '/avatars/daniel.jpg', ?, ?, ?)`,
    )
    .run(dayStart + 8 * 3_600_000 + 52 * 60_000, daniel.state, daniel.unread, daniel.flagged);
  const launch = triageIntentFor(store, "draft-launch-chat", 1);
  store.db
    .prepare(
      `INSERT OR REPLACE INTO inbox_items(
         id, account_id, account_label, source, kind, target_id, thread_id, channel_id, draft_ref, agent_client,
         sender, title, snippet, time_label, group_label, arrived_at, initials, tint, avatar_url, state, unread, flagged
       ) VALUES ('draft-launch-chat', 'teams:tidewell:dirk', 'Tidewell Teams', 'teams', 'agent', 'dr-ch09', 'product-launch', 'product-launch', 'airdust:draft/ch-09', 'Claude Desktop', 'Draft · #product-launch', 'Reply to Thabo on arm64 build', 'Looks great @Thabo — 180 ms cold start and 44 MB RSS beat our budget.', '09:44', 'Today', ?, 'TM', 'c', '/avatars/thabo.jpg', ?, ?, ?)`,
    )
    .run(dayStart + 9 * 3_600_000 + 44 * 60_000, launch.state, launch.unread, launch.flagged);
}

/** Syncs Calendar, Agents, and Agent Drafts into `store.sqlite`. */
export function syncCalendarAndAgents(store: StoreDb, nowMs: number): void {
  seedCalendarInvites(store, nowMs);
  seedAgentConnections(store, nowMs);
  seedAgentDrafts(store, nowMs);
}
