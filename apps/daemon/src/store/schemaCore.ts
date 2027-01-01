/**
 * Core canonical tables for accounts, containers, identities, threads, items, blobs, and
 * attachments.
 */
export const CORE_ENTITY_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS accounts (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT UNIQUE NOT NULL,
  source TEXT NOT NULL,
  display_name TEXT NOT NULL,
  label TEXT NOT NULL,
  address TEXT NOT NULL,
  is_personal INTEGER NOT NULL DEFAULT 0,
  freshness TEXT NOT NULL DEFAULT 'live',
  enabled INTEGER NOT NULL DEFAULT 1,
  signature_text TEXT NOT NULL DEFAULT '',
  config_json TEXT NOT NULL DEFAULT '{}',
  meta_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS removed_accounts (
  id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  chosen_name TEXT NOT NULL,
  address TEXT
);

CREATE TABLE IF NOT EXISTS source_settings (
  id TEXT PRIMARY KEY,
  config_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS containers (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  source TEXT NOT NULL,
  kind TEXT NOT NULL,
  parent_id TEXT,
  external_id TEXT NOT NULL,
  workspace_name TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  topic TEXT NOT NULL DEFAULT '',
  color_hex TEXT,
  emblem_key TEXT,
  unread_count INTEGER NOT NULL DEFAULT 0,
  member_count INTEGER NOT NULL DEFAULT 0,
  is_included INTEGER NOT NULL DEFAULT 1,
  meta_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_containers_acc_kind ON containers(account_id, kind);

CREATE TABLE IF NOT EXISTS identity_endpoints (
  account_id TEXT NOT NULL,
  source TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  value_norm TEXT NOT NULL,
  display_name TEXT NOT NULL,
  initials TEXT NOT NULL,
  tint TEXT NOT NULL,
  avatar_url TEXT,
  is_self INTEGER NOT NULL DEFAULT 0,
  presence TEXT NOT NULL DEFAULT 'unknown',
  presence_observed_at INTEGER,
  dm_id TEXT,
  meta_json TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (account_id, source, subject_id)
);
CREATE INDEX IF NOT EXISTS idx_identity_acc_val ON identity_endpoints(account_id, value_norm);
CREATE INDEX IF NOT EXISTS idx_identity_dm ON identity_endpoints(dm_id, account_id, value_norm)
  WHERE dm_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS threads (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  source TEXT NOT NULL,
  archetype TEXT NOT NULL,
  container_id TEXT,
  external_id TEXT NOT NULL,
  title TEXT NOT NULL,
  snippet TEXT NOT NULL DEFAULT '',
  last_activity_at INTEGER NOT NULL,
  unread_count INTEGER NOT NULL DEFAULT 0,
  reply_count INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'open',
  participants_json TEXT NOT NULL DEFAULT '[]',
  source_version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_threads_acc_act ON threads(account_id, last_activity_at DESC);

CREATE TABLE IF NOT EXISTS items (
  rowid INTEGER PRIMARY KEY,
  id TEXT UNIQUE NOT NULL,
  account_id TEXT NOT NULL,
  source TEXT NOT NULL,
  kind TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  container_id TEXT,
  parent_item_id TEXT,
  external_id TEXT NOT NULL,
  global_key TEXT NOT NULL,
  sender_subject_id TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_email TEXT NOT NULL DEFAULT '',
  sender_initials TEXT NOT NULL DEFAULT '??',
  sender_tint TEXT NOT NULL DEFAULT 'a',
  sender_avatar_url TEXT,
  created_at INTEGER NOT NULL,
  edited_at INTEGER,
  subject TEXT NOT NULL DEFAULT '',
  snippet TEXT NOT NULL DEFAULT '',
  flags_mask INTEGER NOT NULL DEFAULT 0,
  reply_count INTEGER NOT NULL DEFAULT 0,
  reactions_json TEXT NOT NULL DEFAULT '[]',
  body_state INTEGER NOT NULL DEFAULT 1,
  body_ref TEXT
);
CREATE INDEX IF NOT EXISTS idx_items_thread_time ON items(thread_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_items_container_time ON items(container_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_items_mentions ON items(container_id, created_at DESC)
  WHERE (flags_mask & 24) = 16;
CREATE INDEX IF NOT EXISTS idx_items_parent_time ON items(parent_item_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_items_acc_time ON items(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_items_mail ON items(created_at) WHERE source = 'mail';
CREATE INDEX IF NOT EXISTS idx_items_mail_key ON items(global_key) WHERE source = 'mail';
CREATE INDEX IF NOT EXISTS idx_items_unnamed ON items(account_id) WHERE (flags_mask & 256) != 0;

CREATE TABLE IF NOT EXISTS item_containers (
  item_id TEXT NOT NULL,
  container_id TEXT NOT NULL,
  PRIMARY KEY (item_id, container_id)
);

CREATE TABLE IF NOT EXISTS item_blobs (
  item_rowid INTEGER PRIMARY KEY,
  rich_codec INTEGER NOT NULL,
  raw_codec INTEGER NOT NULL,
  rich_ir_blob BLOB NOT NULL,
  source_raw_blob BLOB NOT NULL,
  raw_hash TEXT NOT NULL,
  provider_rev TEXT NOT NULL DEFAULT '1',
  decoder_ver INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  source TEXT NOT NULL,
  item_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  container_id TEXT,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  is_inline INTEGER NOT NULL DEFAULT 0,
  is_downloaded INTEGER NOT NULL DEFAULT 1,
  preview_pages INTEGER,
  preview_title TEXT,
  storage_ref TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_att_item ON attachments(item_id);
CREATE INDEX IF NOT EXISTS idx_att_container ON attachments(container_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_att_sound ON attachments(created_at) WHERE mime_type GLOB 'audio/*';

CREATE TABLE IF NOT EXISTS voice_texts (
  file_id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL,
  text TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_voice_item ON voice_texts(item_id);

CREATE TABLE IF NOT EXISTS person_pictures (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  person_key TEXT NOT NULL,
  picture_id TEXT UNIQUE,
  content_type TEXT,
  bytes BLOB,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, person_key)
);

CREATE TABLE IF NOT EXISTS chat_people (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  person_key TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  email TEXT NOT NULL,
  is_self INTEGER NOT NULL,
  is_bot INTEGER NOT NULL,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, person_key)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS receiver_tones (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  receiver TEXT NOT NULL,
  words TEXT NOT NULL,
  PRIMARY KEY (account_id, receiver)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS chat_members (
  container_id TEXT NOT NULL REFERENCES containers(id) ON DELETE CASCADE,
  person_key TEXT NOT NULL,
  PRIMARY KEY (container_id, person_key)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS own_emoji (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  picture_url TEXT NOT NULL,
  content_type TEXT,
  bytes BLOB,
  PRIMARY KEY (account_id, name)
);
`;

/** Lives as long as the connection, and goes when `temp_store` changes. */
export const TEMPORARY_SCHEMA_SQL = `
CREATE TEMP TABLE IF NOT EXISTS _rowid_reset (
  id INTEGER PRIMARY KEY
);
`;
