/**
 * Tables for the events of every calendar, split in short and long ones, and what is kept with
 * them.
 */
export const CALENDAR_SCHEMA_SQL = `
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

CREATE TABLE IF NOT EXISTS mail_meetings (
  invite_uid TEXT PRIMARY KEY,
  event_uid TEXT NOT NULL,
  calendar_account_id TEXT NOT NULL,
  mail_account_id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  time_sequence INTEGER NOT NULL,
  people_json TEXT NOT NULL,
  content_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mail_meetings_event
  ON mail_meetings(calendar_account_id, event_uid);

CREATE TABLE IF NOT EXISTS busy_mirror_map (
  source_event_id TEXT PRIMARY KEY,
  dest_event_id TEXT NOT NULL,
  ownership_uuid TEXT NOT NULL,
  source_rev TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;
