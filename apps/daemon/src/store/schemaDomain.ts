/** Domain tables for Inbox triage, Drafts, Notes, Reminders, Agents, and Outbox. */
export const DOMAIN_SCHEMA_SQL = `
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
  seen_due_at INTEGER,
  woke_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_triage_snoozed ON local_triage_intent(snoozed_until) WHERE state = 'snoozed';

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

CREATE TABLE IF NOT EXISTS agent_short_ids (
  number INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT NOT NULL UNIQUE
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
CREATE INDEX IF NOT EXISTS idx_inbox_target ON inbox_items(target_id);
CREATE INDEX IF NOT EXISTS idx_inbox_channel ON inbox_items(channel_id) WHERE channel_id IS NOT NULL;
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
  event_json TEXT,
  body_paragraphs_json TEXT NOT NULL DEFAULT '[]',
  closing_text TEXT NOT NULL DEFAULT '',
  closing_written_json TEXT,
  with_signature INTEGER,
  claims_json TEXT NOT NULL DEFAULT '[]',
  attachments_json TEXT NOT NULL DEFAULT '[]',
  agent_edits INTEGER NOT NULL DEFAULT 0,
  is_text_changed_here INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'pending_review',
  heard TEXT,
  feedback TEXT,
  done_feedback TEXT,
  agent_session TEXT,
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
  completed_at INTEGER,
  is_included INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT 0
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
CREATE INDEX IF NOT EXISTS idx_outbox_inbox_id ON outbox(payload_json ->> '$.inboxId');

CREATE INDEX IF NOT EXISTS idx_outbox_unsettled ON outbox(op_id)
  WHERE state IN ('dispatching', 'uncertain', 'failed', 'staged_no_send', 'pending_undo');

CREATE TABLE IF NOT EXISTS sync_cursors (
  account_id TEXT NOT NULL,
  container_id TEXT NOT NULL,
  cursor_value TEXT NOT NULL,
  gap_cursor TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, container_id)
);
`;
