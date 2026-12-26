/**
 * Domain tables for Calendar Two-Tier B-Tree, Inbox triage, Drafts, Notes, Reminders, Agents, and
 * Outbox.
 */
export const DOMAIN_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS calendar_events (
  rowid INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  account_id TEXT NOT NULL,
  source TEXT NOT NULL,
  calendar_id TEXT NOT NULL,
  calendar_label TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  occurrence_key TEXT NOT NULL DEFAULT '',
  ical_uid TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  start_at INTEGER NOT NULL,
  end_at INTEGER NOT NULL,
  day_of_month INTEGER NOT NULL,
  start_hour REAL NOT NULL,
  duration_minutes INTEGER NOT NULL,
  is_all_day INTEGER NOT NULL DEFAULT 0,
  is_long INTEGER NOT NULL DEFAULT 0,
  organizer_name TEXT NOT NULL DEFAULT '',
  organizer_email TEXT NOT NULL DEFAULT '',
  rsvp_status TEXT NOT NULL DEFAULT 'accepted',
  rsvp_capability TEXT NOT NULL DEFAULT 'calendar_handoff',
  proposed_slot_label TEXT,
  invite_id TEXT,
  location_name TEXT,
  location_address TEXT,
  join_url TEXT,
  linked_thread_id TEXT,
  reminder_minutes INTEGER,
  attendees_json TEXT NOT NULL DEFAULT '[]',
  provider_rev TEXT NOT NULL DEFAULT '1',
  UNIQUE(account_id, calendar_id, provider_event_id, occurrence_key)
);
CREATE INDEX IF NOT EXISTS idx_cal_twotier_short ON calendar_events(start_at, end_at) WHERE is_long = 0;
CREATE INDEX IF NOT EXISTS idx_cal_twotier_long ON calendar_events(start_at, end_at) WHERE is_long = 1;
CREATE INDEX IF NOT EXISTS idx_cal_invite ON calendar_events(invite_id);

CREATE TABLE IF NOT EXISTS local_calendar_overrides (
  event_id TEXT PRIMARY KEY,
  rsvp_status TEXT,
  proposed_slot_label TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  title TEXT,
  description TEXT,
  start_at INTEGER,
  end_at INTEGER,
  calendar_id TEXT,
  location_name TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS calendar_attached_items (
  event_uid TEXT NOT NULL,
  position INTEGER NOT NULL,
  account_id TEXT NOT NULL,
  item_json TEXT NOT NULL,
  PRIMARY KEY (event_uid, position)
);

CREATE TABLE IF NOT EXISTS busy_mirror_map (
  source_event_id TEXT PRIMARY KEY,
  dest_event_id TEXT NOT NULL,
  ownership_uuid TEXT NOT NULL,
  source_rev TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS local_triage_intent (
  inbox_id TEXT PRIMARY KEY,
  state TEXT NOT NULL DEFAULT 'open',
  unread_override INTEGER,
  flagged_override INTEGER,
  snoozed_until INTEGER,
  snooze_label TEXT,
  snooze_event_ref TEXT,
  updated_at INTEGER NOT NULL,
  seen_arrived_at INTEGER,
  woke_at INTEGER
);

CREATE TABLE IF NOT EXISTS mail_writeback (
  inbox_id TEXT NOT NULL,
  aspect TEXT NOT NULL,
  action TEXT NOT NULL,
  row_ids_json TEXT NOT NULL,
  state TEXT NOT NULL,
  run_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  folder_json TEXT,
  PRIMARY KEY (inbox_id, aspect)
);

CREATE TABLE IF NOT EXISTS mail_moved_conversations (
  account_id TEXT NOT NULL,
  message_key TEXT NOT NULL,
  inbox_id TEXT NOT NULL,
  PRIMARY KEY (account_id, message_key, inbox_id)
);

CREATE TABLE IF NOT EXISTS inbox_items (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  account_label TEXT NOT NULL,
  source TEXT NOT NULL,
  kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  channel_id TEXT,
  calendar_day TEXT,
  calendar_day_num INTEGER,
  draft_ref TEXT,
  agent_client TEXT,
  sender TEXT NOT NULL,
  title TEXT NOT NULL,
  snippet TEXT NOT NULL,
  time_label TEXT NOT NULL,
  group_label TEXT NOT NULL,
  arrived_at INTEGER NOT NULL,
  event_start_at INTEGER,
  initials TEXT,
  tint TEXT,
  avatar_url TEXT,
  state TEXT NOT NULL DEFAULT 'open',
  unread INTEGER NOT NULL DEFAULT 0,
  flagged INTEGER NOT NULL DEFAULT 0,
  overlap_cue TEXT,
  rev INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_inbox_thread ON inbox_items(thread_id);
CREATE INDEX IF NOT EXISTS idx_inbox_feed_covering ON inbox_items(
  state, arrived_at DESC, id, account_id, account_label, source, kind, target_id,
  thread_id, channel_id, calendar_day, calendar_day_num, draft_ref, agent_client,
  sender, title, snippet, time_label, group_label, event_start_at, initials,
  tint, avatar_url, unread, flagged, overlap_cue, rev
);

CREATE TABLE IF NOT EXISTS drafts (
  id TEXT PRIMARY KEY,
  inbox_id TEXT NOT NULL,
  draft_ref TEXT UNIQUE NOT NULL,
  kind TEXT NOT NULL,
  account_id TEXT NOT NULL,
  account_address TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  agent_name TEXT NOT NULL,
  agent_client TEXT NOT NULL,
  created_time TEXT NOT NULL,
  subject TEXT NOT NULL,
  channel_id TEXT,
  channel_name TEXT,
  to_json TEXT NOT NULL DEFAULT '[]',
  cc_json TEXT NOT NULL DEFAULT '[]',
  parent_context_json TEXT,
  reply_json TEXT,
  body_paragraphs_json TEXT NOT NULL DEFAULT '[]',
  closing_text TEXT NOT NULL DEFAULT '',
  claims_json TEXT NOT NULL DEFAULT '[]',
  attachments_json TEXT NOT NULL DEFAULT '[]',
  state TEXT NOT NULL DEFAULT 'pending_review',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS draft_citations (
  draft_id TEXT NOT NULL,
  citation_index INTEGER NOT NULL,
  target_handle TEXT NOT NULL,
  target_account_id TEXT NOT NULL,
  source TEXT NOT NULL,
  source_label TEXT NOT NULL,
  author_name TEXT NOT NULL,
  author_avatar TEXT,
  author_initials TEXT NOT NULL,
  author_tint TEXT NOT NULL,
  channel_id TEXT,
  time_label TEXT NOT NULL,
  title TEXT NOT NULL,
  quote TEXT NOT NULL,
  highlight_text TEXT NOT NULL,
  target_section TEXT NOT NULL,
  target_inbox_id TEXT,
  source_rev INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (draft_id, citation_index)
);

CREATE TABLE IF NOT EXISTS notes_index (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  folder_key TEXT NOT NULL,
  folder_name TEXT NOT NULL,
  title TEXT NOT NULL,
  snippet TEXT NOT NULL,
  body_text TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_time TEXT NOT NULL,
  locked INTEGER NOT NULL DEFAULT 0,
  checklist_done INTEGER NOT NULL DEFAULT 0,
  checklist_total INTEGER NOT NULL DEFAULT 0,
  blocks_json TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS own_notes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  blocks_json TEXT NOT NULL,
  revision INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS flagged_notes (
  note_id TEXT PRIMARY KEY,
  flagged_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reminders_index (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  list_key TEXT NOT NULL,
  list_name TEXT NOT NULL,
  title TEXT NOT NULL,
  due_at INTEGER,
  due_label TEXT,
  flagged INTEGER NOT NULL DEFAULT 0,
  completed INTEGER NOT NULL DEFAULT 0,
  tags_json TEXT NOT NULL DEFAULT '[]',
  section_name TEXT,
  provider_rev TEXT NOT NULL DEFAULT '1',
  is_all_day INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  completed_at INTEGER
);

CREATE TABLE IF NOT EXISTS reminder_steps (
  id TEXT PRIMARY KEY,
  reminder_id TEXT NOT NULL,
  title TEXT NOT NULL,
  is_done INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reminder_links (
  reminder_id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  message_id TEXT
);

CREATE TABLE IF NOT EXISTS reminder_removals (
  reminder_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  copy_json TEXT NOT NULL,
  remove_at INTEGER NOT NULL,
  state TEXT NOT NULL,
  removed_at INTEGER,
  failure TEXT
);

CREATE TABLE IF NOT EXISTS handles (
  handle TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  account_id TEXT NOT NULL,
  source TEXT NOT NULL,
  target_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  client TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  account_ids_json TEXT NOT NULL DEFAULT '[]',
  groups_json TEXT NOT NULL DEFAULT '["read"]',
  send_policy TEXT NOT NULL DEFAULT 'known-only',
  scopes_json TEXT NOT NULL DEFAULT '[]',
  status_badge TEXT,
  last_active TEXT,
  revoked INTEGER NOT NULL DEFAULT 0,
  auth_generation INTEGER NOT NULL DEFAULT 1,
  approved_date TEXT NOT NULL,
  can_text TEXT NOT NULL,
  cannot_text TEXT NOT NULL,
  mac TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS activity_log (
  id TEXT PRIMARY KEY,
  connection_id TEXT NOT NULL,
  description TEXT NOT NULL,
  time_label TEXT NOT NULL,
  duration_ms INTEGER,
  target_section TEXT NOT NULL,
  target_inbox_id TEXT,
  target_channel_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_activity_conn ON activity_log(connection_id, created_at DESC);

CREATE TABLE IF NOT EXISTS outbox (
  id TEXT PRIMARY KEY,
  op_id TEXT UNIQUE NOT NULL,
  account_id TEXT NOT NULL,
  account_address TEXT NOT NULL,
  kind TEXT NOT NULL,
  summary TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  state TEXT NOT NULL,
  provider_ref TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  send_at INTEGER
);

CREATE TABLE IF NOT EXISTS sync_cursors (
  account_id TEXT NOT NULL,
  container_id TEXT NOT NULL,
  cursor_value TEXT NOT NULL,
  gap_cursor TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, container_id)
);
`;
