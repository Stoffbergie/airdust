// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off globalDate:off -- SQLite cache uses Node 26's built-in node:sqlite synchronously.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type {
  ActivityItem,
  BookmarkedMessage,
  CalendarEvent,
  Channel,
  Conversation,
  ConversationKind,
  Message,
  PresenceInfo,
  ReadReceiptReader,
  ScopeCounts,
  SearchResult,
  Team,
  UserProfile,
} from "@teamdust/contracts";

import { ServerConfig } from "../config.ts";

const FTS_ROWID_ALIGNED_SCHEMA_VERSION = 2;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  team_id TEXT,
  team_name TEXT,
  channel_name TEXT,
  last_message_text TEXT NOT NULL DEFAULT '',
  last_message_at TEXT,
  last_message_from TEXT,
  unread_count INTEGER NOT NULL DEFAULT 0,
  is_unread INTEGER NOT NULL DEFAULT 0,
  favorite INTEGER NOT NULL DEFAULT 0,
  muted INTEGER NOT NULL DEFAULT 0,
  saved INTEGER NOT NULL DEFAULT 0,
  snoozed_until TEXT,
  snooze_woken INTEGER NOT NULL DEFAULT 0,
  member_count INTEGER NOT NULL DEFAULT 0,
  members_json TEXT NOT NULL DEFAULT '[]',
  other_mri TEXT,
  consumption_horizon TEXT,
  messages_synced_at TEXT,
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_conversations_tenant_activity
  ON conversations (tenant_id, favorite DESC, last_message_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  root_message_id TEXT,
  subject TEXT,
  from_mri TEXT NOT NULL,
  from_display_name TEXT NOT NULL,
  content_html TEXT NOT NULL,
  plain_text TEXT NOT NULL,
  message_type TEXT NOT NULL,
  created_at TEXT NOT NULL,
  edited_at TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  is_self INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  bookmarked INTEGER NOT NULL DEFAULT 0,
  reactions_json TEXT NOT NULL DEFAULT '[]',
  attachments_json TEXT NOT NULL DEFAULT '[]',
  cards_json TEXT NOT NULL DEFAULT '[]',
  quote_json TEXT,
  mentions_json TEXT NOT NULL DEFAULT '[]',
  reply_count INTEGER NOT NULL DEFAULT 0,
  read_by_count INTEGER NOT NULL DEFAULT 0,
  client_message_id TEXT,
  PRIMARY KEY (tenant_id, conversation_id, id)
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation_time
  ON messages (tenant_id, conversation_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_messages_root
  ON messages (tenant_id, conversation_id, root_message_id, created_at ASC);

CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
  message_id UNINDEXED,
  conversation_id UNINDEXED,
  tenant_id UNINDEXED,
  from_display_name,
  plain_text,
  tokenize = 'unicode61'
);

CREATE TABLE IF NOT EXISTS teams (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS channels (
  id TEXT NOT NULL,
  team_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  is_general INTEGER NOT NULL DEFAULT 0,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  unread_count INTEGER NOT NULL DEFAULT 0,
  last_message_at TEXT,
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS calendar_events (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  subject TEXT NOT NULL,
  organizer_name TEXT NOT NULL,
  organizer_email TEXT,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  is_all_day INTEGER NOT NULL DEFAULT 0,
  location TEXT,
  join_url TEXT,
  conversation_id TEXT,
  response_status TEXT NOT NULL,
  is_online_meeting INTEGER NOT NULL DEFAULT 0,
  attendees_json TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_calendar_tenant_start
  ON calendar_events (tenant_id, start_at ASC);

CREATE TABLE IF NOT EXISTS profiles (
  mri TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  email TEXT,
  job_title TEXT,
  department TEXT,
  company_name TEXT,
  tenant_name TEXT,
  location TEXT,
  avatar_url TEXT,
  PRIMARY KEY (tenant_id, mri)
);

CREATE TABLE IF NOT EXISTS presence (
  mri TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  availability TEXT NOT NULL,
  activity TEXT NOT NULL,
  status_message TEXT,
  PRIMARY KEY (tenant_id, mri)
);

CREATE TABLE IF NOT EXISTS activity_items (
  id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  conversation_title TEXT NOT NULL,
  message_id TEXT NOT NULL,
  root_message_id TEXT,
  actor_name TEXT NOT NULL,
  preview TEXT NOT NULL,
  created_at TEXT NOT NULL,
  is_unread INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (tenant_id, id)
);

CREATE INDEX IF NOT EXISTS idx_activity_tenant_time
  ON activity_items (tenant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_activity_time
  ON activity_items (created_at DESC);

CREATE TABLE IF NOT EXISTS read_receipts (
  tenant_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  user_mri TEXT NOT NULL,
  read_up_to_ms INTEGER NOT NULL,
  read_at_ms INTEGER,
  PRIMARY KEY (tenant_id, conversation_id, user_mri)
);

CREATE TABLE IF NOT EXISTS conversation_history (
  tenant_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  backward_link TEXT,
  exhausted INTEGER NOT NULL DEFAULT 0,
  synced_up_to_at TEXT,
  gap_backward_link TEXT,
  gap_stop_at TEXT,
  gap_cursor_at TEXT,
  PRIMARY KEY (tenant_id, conversation_id)
);
`;

function buildFtsQuery(raw: string): string {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .map((token) => token.replace(/["'()*^:]/g, "").trim())
    .filter((token) => token.length > 0);
  if (tokens.length === 0) return "";
  return tokens.map((token) => `"${token}"*`).join(" AND ");
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || raw.length === 0) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function parseMessageCursor(cursor: string): {
  readonly createdAt: string;
  readonly id: string | null;
} {
  const separator = cursor.indexOf("|");
  if (separator <= 0) {
    return { createdAt: cursor, id: null };
  }
  const createdAt = cursor.slice(0, separator);
  const id = cursor.slice(separator + 1);
  return { createdAt, id: id.length > 0 ? id : null };
}

function normalizeIsoTimestamp(raw: string | null): string | null {
  if (raw === null) return null;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return raw;
  return new Date(parsed).toISOString();
}

export interface CachedMessagesPage {
  readonly messages: ReadonlyArray<Message>;
  readonly nextBefore: string | null;
  readonly hasMoreInCache: boolean;
}

export interface ConversationHistoryState {
  readonly backwardLink: string | null;
  readonly exhausted: boolean;
  readonly syncedUpToAt: string | null;
  readonly gapBackwardLink: string | null;
  readonly gapStopAt: string | null;
  readonly gapCursorAt: string | null;
}

export interface ReadReceiptInput {
  readonly userMri: string;
  readonly readUpToMs: number;
  readonly readAtMs?: number | null | undefined;
}

function rowToConversation(row: Record<string, unknown>): Conversation {
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    kind: row.kind as ConversationKind,
    title: String(row.title),
    teamId: row.team_id === null ? null : String(row.team_id),
    teamName: row.team_name === null ? null : String(row.team_name),
    channelName: row.channel_name === null ? null : String(row.channel_name),
    lastMessageText: String(row.last_message_text ?? ""),
    lastMessageAt: row.last_message_at === null ? null : String(row.last_message_at),
    lastMessageFrom: row.last_message_from === null ? null : String(row.last_message_from),
    unreadCount: Number(row.unread_count ?? 0),
    isUnread: Number(row.is_unread ?? 0) === 1,
    favorite: Number(row.favorite ?? 0) === 1,
    muted: Number(row.muted ?? 0) === 1,
    saved: Number(row.saved ?? 0) === 1,
    snoozedUntil: row.snoozed_until === null ? null : String(row.snoozed_until),
    memberCount: Number(row.member_count ?? 0),
    members: parseJson(row.members_json, []),
    otherMri: row.other_mri === null ? null : String(row.other_mri),
    consumptionHorizon: row.consumption_horizon === null ? null : String(row.consumption_horizon),
  };
}

function rowToMessage(row: Record<string, unknown>): Message {
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    tenantId: String(row.tenant_id),
    rootMessageId: row.root_message_id === null ? null : String(row.root_message_id),
    subject: row.subject === null || row.subject === undefined ? null : String(row.subject),
    fromMri: String(row.from_mri),
    fromDisplayName: String(row.from_display_name),
    contentHtml: String(row.content_html),
    plainText: String(row.plain_text),
    messageType: String(row.message_type),
    createdAt: String(row.created_at),
    editedAt: row.edited_at === null ? null : String(row.edited_at),
    deleted: Number(row.deleted ?? 0) === 1,
    isSelf: Number(row.is_self ?? 0) === 1,
    pinned: Number(row.pinned ?? 0) === 1,
    bookmarked: Number(row.bookmarked ?? 0) === 1,
    reactions: parseJson(row.reactions_json, []),
    attachments: parseJson(row.attachments_json, []),
    cards: parseJson(row.cards_json, []),
    quote: parseJson(row.quote_json, null),
    mentions: parseJson(row.mentions_json, []),
    replyCount: Number(row.reply_count ?? 0),
    readByCount: Number(row.read_by_count ?? 0),
    clientMessageId:
      row.client_message_id === null || row.client_message_id === undefined
        ? null
        : String(row.client_message_id),
  };
}

function rowToProfile(row: Record<string, unknown>): UserProfile {
  return {
    mri: String(row.mri),
    displayName: String(row.display_name),
    email: row.email === null ? null : String(row.email),
    jobTitle: row.job_title === null ? null : String(row.job_title),
    department: row.department === null ? null : String(row.department),
    companyName: row.company_name === null ? null : String(row.company_name),
    tenantName: row.tenant_name === null ? null : String(row.tenant_name),
    location: row.location === null ? null : String(row.location),
    avatarUrl: row.avatar_url === null ? null : String(row.avatar_url),
  };
}

export interface UpsertMessagesResult {
  readonly changed: boolean;
  readonly changedCount: number;
}

export interface CacheDbHandle {
  readonly close: () => void;
  readonly upsertConversations: (items: ReadonlyArray<Conversation>) => void;
  readonly setConversationSaved: (tenantId: string, conversationId: string, saved: boolean) => void;
  readonly setConversationSnoozed: (
    tenantId: string,
    conversationId: string,
    until: string | null,
  ) => void;
  readonly clearConversationSnoozeWoken: (tenantId: string, conversationId: string) => void;
  readonly wakeExpiredSnoozes: (tenantId: string, nowIso: string) => ReadonlyArray<Conversation>;
  readonly markConversationMessagesSynced: (
    tenantId: string,
    conversationId: string,
    syncedAtIso: string,
  ) => void;
  readonly getConversationMessagesSyncedAt: (
    tenantId: string,
    conversationId: string,
  ) => string | null;
  readonly listConversations: (options: {
    readonly tenantId: string;
    readonly filter?: "all" | "unread" | "favorites" | "saved" | "snoozed" | undefined;
    readonly kinds?: ReadonlyArray<ConversationKind> | undefined;
    readonly query?: string | undefined;
    readonly limit?: number | undefined;
    readonly nowIso?: string | undefined;
  }) => ReadonlyArray<Conversation>;
  readonly getConversation: (tenantId: string, conversationId: string) => Conversation | null;
  readonly findConversationTenants: (conversationId: string) => ReadonlyArray<string>;
  readonly upsertMessages: (items: ReadonlyArray<Message>) => UpsertMessagesResult;
  readonly listMessagesPage: (options: {
    readonly tenantId: string;
    readonly conversationId: string;
    readonly rootMessageId?: string | undefined;
    readonly before?: string | undefined;
    readonly minCreatedAt?: string | undefined;
    readonly limit?: number | undefined;
  }) => CachedMessagesPage;
  readonly getConversationHistory: (
    tenantId: string,
    conversationId: string,
  ) => ConversationHistoryState | null;
  readonly setConversationHistory: (
    tenantId: string,
    conversationId: string,
    state: ConversationHistoryState,
  ) => void;
  readonly upsertReadReceipts: (
    tenantId: string,
    conversationId: string,
    receipts: ReadonlyArray<ReadReceiptInput>,
  ) => boolean;
  readonly listReadReceipts: (
    tenantId: string,
    conversationId: string,
  ) => ReadonlyArray<ReadReceiptReader>;
  readonly getMessage: (
    tenantId: string,
    conversationId: string,
    messageId: string,
  ) => Message | null;
  readonly markMessageDeleted: (
    tenantId: string,
    conversationId: string,
    messageId: string,
  ) => void;
  readonly setMessagePinned: (
    tenantId: string,
    conversationId: string,
    messageId: string,
    pinned: boolean,
  ) => void;
  readonly setMessageBookmarked: (
    tenantId: string,
    conversationId: string,
    messageId: string,
    bookmarked: boolean,
  ) => void;
  readonly listBookmarkedMessages: (
    tenantId: string,
    limit?: number,
  ) => ReadonlyArray<BookmarkedMessage>;
  readonly searchMessages: (options: {
    readonly tenantId: string;
    readonly query: string;
    readonly conversationId?: string | undefined;
    readonly limit?: number | undefined;
  }) => ReadonlyArray<SearchResult>;
  readonly upsertTeams: (items: ReadonlyArray<Team>) => void;
  readonly listTeams: (tenantId: string) => ReadonlyArray<Team>;
  readonly upsertCalendarEvents: (items: ReadonlyArray<CalendarEvent>) => void;
  readonly listCalendarEvents: (options: {
    readonly tenantId: string;
    readonly startAt?: string | undefined;
    readonly endAt?: string | undefined;
  }) => ReadonlyArray<CalendarEvent>;
  readonly getCalendarEvent: (tenantId: string, eventId: string) => CalendarEvent | null;
  readonly findCalendarEventTenants: (eventId: string) => ReadonlyArray<string>;
  readonly upsertProfiles: (tenantId: string, items: ReadonlyArray<UserProfile>) => void;
  readonly searchPeople: (
    tenantId: string,
    query: string,
    limit?: number,
  ) => ReadonlyArray<UserProfile>;
  readonly upsertPresence: (tenantId: string, items: ReadonlyArray<PresenceInfo>) => void;
  readonly getPresence: (
    tenantId: string,
    mris: ReadonlyArray<string>,
  ) => ReadonlyArray<PresenceInfo>;
  readonly upsertActivity: (
    items: ReadonlyArray<ActivityItem>,
    options?: { readonly reopenUnread?: boolean },
  ) => void;
  readonly listActivity: (options: {
    readonly tenantId?: string | undefined;
    readonly allTenants?: boolean | undefined;
    readonly unreadOnly?: boolean | undefined;
    readonly limit?: number | undefined;
  }) => ReadonlyArray<ActivityItem>;
  readonly markActivityItemsRead: (tenantId: string, itemIds: ReadonlyArray<string>) => number;
  readonly markAllActivityRead: (tenantId?: string) => number;
  readonly markActivityReadForConversation: (tenantId: string, conversationId: string) => number;
  readonly markActivityReadBefore: (tenantId: string, horizonMs: number) => number;
  readonly hasSelfRepliedInThread: (
    tenantId: string,
    conversationId: string,
    rootMessageId: string,
  ) => boolean;
  readonly getCounts: (
    tenantId: string,
    nowIso: string,
    todayStartIso: string,
    todayEndIso: string,
  ) => ScopeCounts;
  readonly hasTenantData: (tenantId: string) => boolean;
}

/** Opens and initializes a WAL-mode local SQLite + FTS5 cache database. */
export function openCacheDb(dbPath: string): CacheDbHandle {
  if (dbPath !== ":memory:") {
    NodeFS.mkdirSync(NodePath.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  if (dbPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA synchronous = NORMAL;");
  }
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA_SQL);

  const ensureColumn = (table: string, column: string, definition: string) => {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!columns.some((col) => col.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };
  ensureColumn("conversations", "snooze_woken", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn("conversations", "messages_synced_at", "TEXT");
  ensureColumn("conversation_history", "synced_up_to_at", "TEXT");
  ensureColumn("conversation_history", "gap_backward_link", "TEXT");
  ensureColumn("conversation_history", "gap_stop_at", "TEXT");
  ensureColumn("conversation_history", "gap_cursor_at", "TEXT");
  ensureColumn("messages", "subject", "TEXT");
  ensureColumn("messages", "pinned", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn("messages", "bookmarked", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn("messages", "cards_json", "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn("messages", "client_message_id", "TEXT");
  ensureColumn("activity_items", "root_message_id", "TEXT");
  ensureColumn("read_receipts", "read_at_ms", "INTEGER");
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_messages_tenant_bookmarked
      ON messages (tenant_id, created_at DESC)
      WHERE bookmarked = 1 AND deleted = 0;
  `);

  const versionRow = db.prepare("PRAGMA user_version").get() as
    | { user_version?: number }
    | undefined;
  if (Number(versionRow?.user_version ?? 0) < FTS_ROWID_ALIGNED_SCHEMA_VERSION) {
    db.exec("BEGIN");
    try {
      db.exec("DELETE FROM messages_fts");
      db.exec(`
        INSERT INTO messages_fts (rowid, message_id, conversation_id, tenant_id, from_display_name, plain_text)
        SELECT rowid, id, conversation_id, tenant_id, from_display_name, TRIM(COALESCE(subject, '') || ' ' || plain_text)
        FROM messages
        WHERE deleted = 0 AND LENGTH(TRIM(COALESCE(subject, '') || ' ' || plain_text)) > 0
      `);
      db.exec(`PRAGMA user_version = ${FTS_ROWID_ALIGNED_SCHEMA_VERSION}`);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  const legacySnoozes = db
    .prepare(
      `SELECT tenant_id, id, snoozed_until
       FROM conversations
       WHERE snoozed_until IS NOT NULL AND snoozed_until NOT LIKE '%Z'`,
    )
    .all() as Array<{ tenant_id: string; id: string; snoozed_until: string }>;
  if (legacySnoozes.length > 0) {
    const fixSnoozeStmt = db.prepare(
      "UPDATE conversations SET snoozed_until = ? WHERE tenant_id = ? AND id = ?",
    );
    for (const row of legacySnoozes) {
      const normalized = normalizeIsoTimestamp(row.snoozed_until);
      if (normalized !== row.snoozed_until) {
        fixSnoozeStmt.run(normalized, row.tenant_id, row.id);
      }
    }
  }

  const upsertConversationStmt = db.prepare(`
    INSERT INTO conversations (
      id, tenant_id, kind, title, team_id, team_name, channel_name,
      last_message_text, last_message_at, last_message_from,
      unread_count, is_unread, favorite, muted, saved, snoozed_until,
      member_count, members_json, other_mri, consumption_horizon
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?
    )
    ON CONFLICT(tenant_id, id) DO UPDATE SET
      kind = excluded.kind,
      title = excluded.title,
      team_id = excluded.team_id,
      team_name = excluded.team_name,
      channel_name = excluded.channel_name,
      last_message_text = excluded.last_message_text,
      last_message_at = excluded.last_message_at,
      last_message_from = excluded.last_message_from,
      unread_count = CASE
        WHEN conversations.snooze_woken = 1 THEN MAX(1, excluded.unread_count)
        ELSE excluded.unread_count
      END,
      is_unread = CASE
        WHEN conversations.snooze_woken = 1 THEN 1
        ELSE excluded.is_unread
      END,
      favorite = excluded.favorite,
      muted = excluded.muted,
      member_count = excluded.member_count,
      members_json = excluded.members_json,
      other_mri = excluded.other_mri,
      consumption_horizon = excluded.consumption_horizon
  `);

  const upsertMessageStmt = db.prepare(`
    INSERT INTO messages (
      id, conversation_id, tenant_id, root_message_id, subject,
      from_mri, from_display_name, content_html, plain_text, message_type,
      created_at, edited_at, deleted, is_self, pinned, bookmarked,
      reactions_json, attachments_json, cards_json, quote_json, mentions_json,
      reply_count, read_by_count, client_message_id
    ) VALUES (
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?
    )
    ON CONFLICT(tenant_id, conversation_id, id) DO UPDATE SET
      root_message_id = excluded.root_message_id,
      subject = excluded.subject,
      from_mri = excluded.from_mri,
      from_display_name = excluded.from_display_name,
      content_html = excluded.content_html,
      plain_text = excluded.plain_text,
      message_type = excluded.message_type,
      created_at = excluded.created_at,
      edited_at = excluded.edited_at,
      deleted = excluded.deleted,
      is_self = excluded.is_self,
      pinned = excluded.pinned,
      reactions_json = excluded.reactions_json,
      attachments_json = excluded.attachments_json,
      cards_json = excluded.cards_json,
      quote_json = excluded.quote_json,
      mentions_json = excluded.mentions_json,
      reply_count = MAX(messages.reply_count, excluded.reply_count),
      read_by_count = MAX(messages.read_by_count, excluded.read_by_count),
      client_message_id = COALESCE(excluded.client_message_id, messages.client_message_id)
    RETURNING rowid
  `);

  const selectMessageForDiffStmt = db.prepare(`
    SELECT
      root_message_id,
      subject,
      from_mri,
      from_display_name,
      content_html,
      plain_text,
      message_type,
      created_at,
      edited_at,
      deleted,
      is_self,
      pinned,
      reactions_json,
      attachments_json,
      cards_json,
      quote_json,
      mentions_json,
      reply_count,
      read_by_count,
      client_message_id
    FROM messages
    WHERE tenant_id = ? AND conversation_id = ? AND id = ?
  `);

  const deleteFtsByRowidStmt = db.prepare(`DELETE FROM messages_fts WHERE rowid = ?`);
  const insertFtsStmt = db.prepare(
    `INSERT INTO messages_fts (rowid, message_id, conversation_id, tenant_id, from_display_name, plain_text) VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const markMessageDeletedStmt = db.prepare(
    `UPDATE messages SET deleted = 1, pinned = 0, bookmarked = 0, content_html = '', plain_text = '' WHERE tenant_id = ? AND conversation_id = ? AND id = ? RETURNING rowid`,
  );
  const markConversationMessagesSyncedStmt = db.prepare(
    `UPDATE conversations SET messages_synced_at = ? WHERE tenant_id = ? AND id = ?`,
  );
  const getConversationMessagesSyncedAtStmt = db.prepare(
    `SELECT messages_synced_at FROM conversations WHERE tenant_id = ? AND id = ?`,
  );

  const upsertTeamStmt = db.prepare(`
    INSERT INTO teams (id, tenant_id, name, description)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(tenant_id, id) DO UPDATE SET
      name = excluded.name,
      description = excluded.description
  `);

  const upsertChannelStmt = db.prepare(`
    INSERT INTO channels (id, team_id, tenant_id, name, description, is_general, is_favorite, unread_count, last_message_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(tenant_id, id) DO UPDATE SET
      team_id = excluded.team_id,
      name = excluded.name,
      description = excluded.description,
      is_general = excluded.is_general,
      is_favorite = excluded.is_favorite,
      unread_count = excluded.unread_count,
      last_message_at = excluded.last_message_at
  `);

  const upsertCalendarStmt = db.prepare(`
    INSERT INTO calendar_events (
      id, tenant_id, subject, organizer_name, organizer_email,
      start_at, end_at, is_all_day, location, join_url,
      conversation_id, response_status, is_online_meeting, attendees_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(tenant_id, id) DO UPDATE SET
      subject = excluded.subject,
      organizer_name = excluded.organizer_name,
      organizer_email = excluded.organizer_email,
      start_at = excluded.start_at,
      end_at = excluded.end_at,
      is_all_day = excluded.is_all_day,
      location = excluded.location,
      join_url = excluded.join_url,
      conversation_id = excluded.conversation_id,
      response_status = excluded.response_status,
      is_online_meeting = excluded.is_online_meeting,
      attendees_json = excluded.attendees_json
  `);

  const upsertProfileStmt = db.prepare(`
    INSERT INTO profiles (
      mri, tenant_id, display_name, email, job_title,
      department, company_name, tenant_name, location, avatar_url
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(tenant_id, mri) DO UPDATE SET
      display_name = excluded.display_name,
      email = excluded.email,
      job_title = excluded.job_title,
      department = excluded.department,
      company_name = excluded.company_name,
      tenant_name = excluded.tenant_name,
      location = excluded.location,
      avatar_url = excluded.avatar_url
  `);

  const upsertPresenceStmt = db.prepare(`
    INSERT INTO presence (mri, tenant_id, availability, activity, status_message)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(tenant_id, mri) DO UPDATE SET
      availability = excluded.availability,
      activity = excluded.activity,
      status_message = excluded.status_message
  `);

  const upsertActivityStmt = db.prepare(`
    INSERT INTO activity_items (
      id, tenant_id, kind, conversation_id, conversation_title,
      message_id, root_message_id, actor_name, preview, created_at, is_unread
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(tenant_id, id) DO UPDATE SET
      kind = excluded.kind,
      conversation_id = excluded.conversation_id,
      conversation_title = excluded.conversation_title,
      message_id = excluded.message_id,
      root_message_id = COALESCE(excluded.root_message_id, activity_items.root_message_id),
      actor_name = excluded.actor_name,
      preview = excluded.preview,
      created_at = excluded.created_at,
      is_unread = MIN(activity_items.is_unread, excluded.is_unread)
  `);

  const reopenActivityStmt = db.prepare(`
    INSERT INTO activity_items (
      id, tenant_id, kind, conversation_id, conversation_title,
      message_id, root_message_id, actor_name, preview, created_at, is_unread
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(tenant_id, id) DO UPDATE SET
      kind = excluded.kind,
      conversation_id = excluded.conversation_id,
      conversation_title = excluded.conversation_title,
      message_id = excluded.message_id,
      root_message_id = COALESCE(excluded.root_message_id, activity_items.root_message_id),
      actor_name = excluded.actor_name,
      preview = excluded.preview,
      created_at = excluded.created_at,
      is_unread = excluded.is_unread
  `);

  const upsertReadReceiptStmt = db.prepare(`
    INSERT INTO read_receipts (tenant_id, conversation_id, user_mri, read_up_to_ms, read_at_ms)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(tenant_id, conversation_id, user_mri) DO UPDATE SET
      read_up_to_ms = MAX(read_receipts.read_up_to_ms, excluded.read_up_to_ms),
      read_at_ms = CASE
        WHEN excluded.read_at_ms IS NOT NULL
          AND (read_receipts.read_at_ms IS NULL OR excluded.read_at_ms > read_receipts.read_at_ms)
          THEN excluded.read_at_ms
        ELSE read_receipts.read_at_ms
      END
    WHERE excluded.read_up_to_ms > read_receipts.read_up_to_ms
      OR (
        excluded.read_at_ms IS NOT NULL
        AND (read_receipts.read_at_ms IS NULL OR excluded.read_at_ms > read_receipts.read_at_ms)
      )
  `);

  const upsertHistoryStmt = db.prepare(`
    INSERT INTO conversation_history (
      tenant_id, conversation_id, backward_link, exhausted,
      synced_up_to_at, gap_backward_link, gap_stop_at, gap_cursor_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(tenant_id, conversation_id) DO UPDATE SET
      backward_link = excluded.backward_link,
      exhausted = excluded.exhausted,
      synced_up_to_at = excluded.synced_up_to_at,
      gap_backward_link = excluded.gap_backward_link,
      gap_stop_at = excluded.gap_stop_at,
      gap_cursor_at = excluded.gap_cursor_at
  `);

  const updateMessageReadCountStmt = db.prepare(`
    UPDATE messages
    SET read_by_count = ?
    WHERE tenant_id = ? AND conversation_id = ? AND id = ?
  `);

  const listReadReceiptsStmt = db.prepare(`
    SELECT user_mri, read_up_to_ms
    FROM read_receipts
    WHERE tenant_id = ? AND conversation_id = ?
  `);

  const recalculateSelfReadCounts = (tenantId: string, conversationId: string): boolean => {
    const receiptRows = listReadReceiptsStmt.all(tenantId, conversationId) as Array<
      Record<string, unknown>
    >;
    if (receiptRows.length === 0) return false;
    const horizons = receiptRows
      .map((row) => Number(row.read_up_to_ms ?? 0))
      .filter((ms) => Number.isFinite(ms) && ms > 0);
    if (horizons.length === 0) return false;

    const selfRows = db
      .prepare(
        `SELECT id, created_at, read_by_count
         FROM messages
         WHERE tenant_id = ? AND conversation_id = ? AND is_self = 1 AND deleted = 0`,
      )
      .all(tenantId, conversationId) as Array<Record<string, unknown>>;

    let changed = false;
    for (const row of selfRows) {
      const msgMs = Date.parse(String(row.created_at));
      if (!Number.isFinite(msgMs)) continue;
      let readers = 1;
      for (const readUpToMs of horizons) {
        if (readUpToMs >= msgMs) readers += 1;
      }
      const current = Number(row.read_by_count ?? 0);
      if (readers > current) {
        updateMessageReadCountStmt.run(readers, tenantId, conversationId, String(row.id));
        changed = true;
      }
    }
    return changed;
  };

  const runTransaction = (fn: () => void) => {
    db.exec("BEGIN");
    try {
      fn();
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  };

  return {
    close: () => {
      db.close();
    },

    upsertConversations: (items) => {
      if (items.length === 0) return;
      runTransaction(() => {
        for (const item of items) {
          upsertConversationStmt.run(
            item.id,
            item.tenantId,
            item.kind,
            item.title,
            item.teamId,
            item.teamName,
            item.channelName,
            item.lastMessageText,
            item.lastMessageAt,
            item.lastMessageFrom,
            item.unreadCount,
            item.isUnread ? 1 : 0,
            item.favorite ? 1 : 0,
            item.muted ? 1 : 0,
            item.saved ? 1 : 0,
            normalizeIsoTimestamp(item.snoozedUntil),
            item.memberCount,
            JSON.stringify(item.members),
            item.otherMri,
            item.consumptionHorizon,
          );
        }
      });
    },

    setConversationSaved: (tenantId, conversationId, saved) => {
      db.prepare("UPDATE conversations SET saved = ? WHERE tenant_id = ? AND id = ?").run(
        saved ? 1 : 0,
        tenantId,
        conversationId,
      );
    },

    setConversationSnoozed: (tenantId, conversationId, until) => {
      db.prepare(
        "UPDATE conversations SET snoozed_until = ?, snooze_woken = 0 WHERE tenant_id = ? AND id = ?",
      ).run(normalizeIsoTimestamp(until), tenantId, conversationId);
    },

    clearConversationSnoozeWoken: (tenantId, conversationId) => {
      db.prepare("UPDATE conversations SET snooze_woken = 0 WHERE tenant_id = ? AND id = ?").run(
        tenantId,
        conversationId,
      );
    },

    wakeExpiredSnoozes: (tenantId, nowIso) => {
      const nowMs = Date.parse(nowIso);
      if (!Number.isFinite(nowMs)) return [];
      const rows = db
        .prepare(
          `SELECT * FROM conversations
           WHERE tenant_id = ?
             AND snoozed_until IS NOT NULL`,
        )
        .all(tenantId) as Array<Record<string, unknown>>;
      const dueRows = rows.filter((row) => {
        const snoozedMs = Date.parse(String(row.snoozed_until));
        return Number.isFinite(snoozedMs) && snoozedMs <= nowMs;
      });
      if (dueRows.length === 0) return [];
      const woken = dueRows.map(rowToConversation).map((conv): Conversation => ({
        ...conv,
        snoozedUntil: null,
        isUnread: true,
        unreadCount: Math.max(1, conv.unreadCount),
      }));
      runTransaction(() => {
        const wakeStmt = db.prepare(
          `UPDATE conversations
           SET snoozed_until = NULL, snooze_woken = 1, is_unread = 1, unread_count = MAX(1, unread_count)
           WHERE tenant_id = ? AND id = ?`,
        );
        for (const conv of woken) {
          wakeStmt.run(tenantId, conv.id);
        }
      });
      return woken;
    },

    markConversationMessagesSynced: (tenantId, conversationId, syncedAtIso) => {
      markConversationMessagesSyncedStmt.run(syncedAtIso, tenantId, conversationId);
    },

    getConversationMessagesSyncedAt: (tenantId, conversationId) => {
      const row = getConversationMessagesSyncedAtStmt.get(tenantId, conversationId) as
        | { messages_synced_at: string | null }
        | undefined;
      if (row === undefined || row.messages_synced_at === null) return null;
      return String(row.messages_synced_at);
    },

    listConversations: (options) => {
      const clauses = ["tenant_id = ?"];
      const params: Array<string | number> = [options.tenantId];
      const filter = options.filter ?? "all";
      if (filter === "unread") {
        clauses.push("(is_unread = 1 OR unread_count > 0)");
      } else if (filter === "favorites") {
        clauses.push("favorite = 1");
      } else if (filter === "saved") {
        clauses.push("saved = 1");
      } else if (filter === "snoozed") {
        clauses.push("snoozed_until IS NOT NULL");
        const normalizedNow = options.nowIso ? normalizeIsoTimestamp(options.nowIso) : null;
        if (normalizedNow) {
          clauses.push("snoozed_until > ?");
          params.push(normalizedNow);
        }
      }

      if (options.kinds !== undefined && options.kinds.length > 0) {
        const placeholders = options.kinds.map(() => "?").join(", ");
        clauses.push(`kind IN (${placeholders})`);
        for (const kind of options.kinds) params.push(kind);
      }

      const trimmedQuery = options.query?.trim() ?? "";
      if (trimmedQuery.length > 0) {
        const like = `%${trimmedQuery.toLowerCase()}%`;
        clauses.push(
          "(LOWER(title) LIKE ? OR LOWER(last_message_text) LIKE ? OR LOWER(COALESCE(team_name, '')) LIKE ?)",
        );
        params.push(like, like, like);
      }

      const limit = Math.max(1, Math.min(options.limit ?? 200, 500));
      params.push(limit);

      const sql = `
        SELECT * FROM conversations
        WHERE ${clauses.join(" AND ")}
        ORDER BY favorite DESC, COALESCE(last_message_at, '') DESC, title ASC
        LIMIT ?
      `;
      const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
      return rows.map(rowToConversation);
    },

    getConversation: (tenantId, conversationId) => {
      const row = db
        .prepare("SELECT * FROM conversations WHERE tenant_id = ? AND id = ?")
        .get(tenantId, conversationId) as Record<string, unknown> | undefined;
      return row === undefined ? null : rowToConversation(row);
    },

    findConversationTenants: (conversationId) => {
      const rows = db
        .prepare("SELECT DISTINCT tenant_id FROM conversations WHERE id = ? ORDER BY tenant_id ASC")
        .all(conversationId) as Array<{ tenant_id: string }>;
      return rows.map((row) => String(row.tenant_id));
    },

    upsertMessages: (items) => {
      if (items.length === 0) return { changed: false, changedCount: 0 };
      const touchedConversations = new Set<string>();
      let changedCount = 0;
      runTransaction(() => {
        for (const item of items) {
          const deletedInt = item.deleted ? 1 : 0;
          const isSelfInt = item.isSelf ? 1 : 0;
          const pinnedInt = item.pinned ? 1 : 0;
          const reactionsJson = JSON.stringify(item.reactions);
          const attachmentsJson = JSON.stringify(item.attachments);
          const cardsJson = JSON.stringify(item.cards);
          const quoteJson = item.quote === null ? null : JSON.stringify(item.quote);
          const mentionsJson = JSON.stringify(item.mentions);

          const existing = selectMessageForDiffStmt.get(
            item.tenantId,
            item.conversationId,
            item.id,
          ) as Record<string, unknown> | undefined;

          const effectiveReplyCount =
            existing !== undefined
              ? Math.max(Number(existing.reply_count), item.replyCount)
              : item.replyCount;
          const effectiveReadByCount =
            existing !== undefined
              ? Math.max(Number(existing.read_by_count), item.readByCount)
              : item.readByCount;
          const incomingClientMessageId = item.clientMessageId ?? null;
          const existingClientMessageId =
            existing !== undefined &&
            existing.client_message_id !== null &&
            existing.client_message_id !== undefined
              ? String(existing.client_message_id)
              : null;
          const effectiveClientMessageId = incomingClientMessageId ?? existingClientMessageId;

          if (
            existing !== undefined &&
            existing.root_message_id === item.rootMessageId &&
            existing.subject === item.subject &&
            existing.from_mri === item.fromMri &&
            existing.from_display_name === item.fromDisplayName &&
            existing.content_html === item.contentHtml &&
            existing.plain_text === item.plainText &&
            existing.message_type === item.messageType &&
            existing.created_at === item.createdAt &&
            existing.edited_at === item.editedAt &&
            Number(existing.deleted) === deletedInt &&
            Number(existing.is_self) === isSelfInt &&
            Number(existing.pinned) === pinnedInt &&
            existing.reactions_json === reactionsJson &&
            existing.attachments_json === attachmentsJson &&
            existing.cards_json === cardsJson &&
            existing.quote_json === quoteJson &&
            existing.mentions_json === mentionsJson &&
            Number(existing.reply_count) === effectiveReplyCount &&
            Number(existing.read_by_count) === effectiveReadByCount &&
            existingClientMessageId === effectiveClientMessageId
          ) {
            continue;
          }

          changedCount += 1;
          const inserted = upsertMessageStmt.get(
            item.id,
            item.conversationId,
            item.tenantId,
            item.rootMessageId,
            item.subject,
            item.fromMri,
            item.fromDisplayName,
            item.contentHtml,
            item.plainText,
            item.messageType,
            item.createdAt,
            item.editedAt,
            deletedInt,
            isSelfInt,
            pinnedInt,
            item.bookmarked ? 1 : 0,
            reactionsJson,
            attachmentsJson,
            cardsJson,
            quoteJson,
            mentionsJson,
            item.replyCount,
            item.readByCount,
            incomingClientMessageId,
          ) as { rowid: number | bigint } | undefined;
          if (item.isSelf && !item.deleted) {
            touchedConversations.add(`${item.tenantId}\x1f${item.conversationId}`);
          }

          const ftsChanged =
            existing === undefined ||
            existing.from_display_name !== item.fromDisplayName ||
            existing.subject !== item.subject ||
            existing.plain_text !== item.plainText ||
            Number(existing.deleted) !== deletedInt;

          if (ftsChanged && inserted !== undefined) {
            deleteFtsByRowidStmt.run(inserted.rowid);
            const searchableText = [item.subject ?? "", item.plainText].join(" ").trim();
            if (!item.deleted && searchableText.length > 0) {
              insertFtsStmt.run(
                inserted.rowid,
                item.id,
                item.conversationId,
                item.tenantId,
                item.fromDisplayName,
                searchableText,
              );
            }
          }
        }
        for (const key of touchedConversations) {
          const [tenantId, conversationId] = key.split("\x1f");
          if (tenantId && conversationId) {
            recalculateSelfReadCounts(tenantId, conversationId);
          }
        }
      });
      return { changed: changedCount > 0, changedCount };
    },

    listMessagesPage: (options) => {
      const clauses = ["tenant_id = ?", "conversation_id = ?"];
      const params: Array<string | number> = [options.tenantId, options.conversationId];
      if (options.rootMessageId !== undefined) {
        clauses.push("(id = ? OR root_message_id = ?)");
        params.push(options.rootMessageId, options.rootMessageId);
      } else {
        clauses.push("root_message_id IS NULL");
      }
      if (options.before !== undefined) {
        const cursor = parseMessageCursor(options.before);
        if (cursor.id !== null) {
          clauses.push("(created_at < ? OR (created_at = ? AND id < ?))");
          params.push(cursor.createdAt, cursor.createdAt, cursor.id);
        } else {
          clauses.push("created_at < ?");
          params.push(cursor.createdAt);
        }
      }
      const limit = Math.max(1, Math.min(options.limit ?? 50, 500));
      if (options.minCreatedAt !== undefined && options.minCreatedAt.length > 0) {
        clauses.push("created_at >= ?");
        params.push(options.minCreatedAt);
      }
      params.push(limit + 1);

      const sql = `
        SELECT * FROM messages
        WHERE ${clauses.join(" AND ")}
        ORDER BY created_at DESC, id DESC
        LIMIT ?
      `;
      const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
      const hasMoreInCache = rows.length > limit;
      const messages = rows.slice(0, limit).map(rowToMessage).reverse();
      const oldest = messages[0];
      return {
        messages,
        nextBefore: oldest !== undefined ? `${oldest.createdAt}|${oldest.id}` : null,
        hasMoreInCache,
      };
    },

    getConversationHistory: (tenantId, conversationId) => {
      const row = db
        .prepare(
          `SELECT backward_link, exhausted, synced_up_to_at, gap_backward_link, gap_stop_at, gap_cursor_at
           FROM conversation_history
           WHERE tenant_id = ? AND conversation_id = ?`,
        )
        .get(tenantId, conversationId) as Record<string, unknown> | undefined;
      if (row === undefined) return null;
      return {
        backwardLink: row.backward_link === null ? null : String(row.backward_link),
        exhausted: Number(row.exhausted ?? 0) === 1,
        syncedUpToAt: row.synced_up_to_at === null ? null : String(row.synced_up_to_at),
        gapBackwardLink: row.gap_backward_link === null ? null : String(row.gap_backward_link),
        gapStopAt: row.gap_stop_at === null ? null : String(row.gap_stop_at),
        gapCursorAt: row.gap_cursor_at === null ? null : String(row.gap_cursor_at),
      };
    },

    setConversationHistory: (tenantId, conversationId, state) => {
      upsertHistoryStmt.run(
        tenantId,
        conversationId,
        state.backwardLink,
        state.exhausted ? 1 : 0,
        state.syncedUpToAt,
        state.gapBackwardLink,
        state.gapStopAt,
        state.gapCursorAt,
      );
    },

    upsertReadReceipts: (tenantId, conversationId, receipts) => {
      if (receipts.length === 0) return false;
      let receiptChanged = false;
      let countsChanged = false;
      runTransaction(() => {
        for (const receipt of receipts) {
          if (receipt.userMri.trim().length === 0 || !Number.isFinite(receipt.readUpToMs)) {
            continue;
          }
          const readAtMs =
            receipt.readAtMs !== null &&
            receipt.readAtMs !== undefined &&
            Number.isFinite(receipt.readAtMs) &&
            receipt.readAtMs > 0
              ? Math.floor(receipt.readAtMs)
              : null;
          const result = upsertReadReceiptStmt.run(
            tenantId,
            conversationId,
            receipt.userMri,
            Math.floor(receipt.readUpToMs),
            readAtMs,
          );
          if (Number(result.changes) > 0) {
            receiptChanged = true;
          }
        }
        countsChanged = recalculateSelfReadCounts(tenantId, conversationId);
      });
      return receiptChanged || countsChanged;
    },

    listReadReceipts: (tenantId, conversationId) => {
      const rows = db
        .prepare(
          `SELECT r.user_mri, r.read_up_to_ms, r.read_at_ms, p.display_name AS profile_name
           FROM read_receipts r
           LEFT JOIN profiles p ON p.tenant_id = r.tenant_id AND p.mri = r.user_mri
           WHERE r.tenant_id = ? AND r.conversation_id = ?
           ORDER BY COALESCE(r.read_at_ms, r.read_up_to_ms) DESC`,
        )
        .all(tenantId, conversationId) as Array<Record<string, unknown>>;
      if (rows.length === 0) return [];
      const convRow = db
        .prepare("SELECT members_json FROM conversations WHERE tenant_id = ? AND id = ?")
        .get(tenantId, conversationId) as { members_json?: unknown } | undefined;
      const members =
        convRow !== undefined ? parseJson<Conversation["members"]>(convRow.members_json, []) : [];
      const memberNames = new Map<string, string>();
      for (const member of members) {
        if (member.displayName.trim().length > 0) {
          memberNames.set(member.mri, member.displayName.trim());
        }
      }
      const readers: Array<ReadReceiptReader> = [];
      for (const row of rows) {
        const userMri = String(row.user_mri);
        const readUpToMs = Number(row.read_up_to_ms ?? 0);
        if (!Number.isFinite(readUpToMs) || readUpToMs <= 0) continue;
        const parsedReadAt =
          row.read_at_ms === null || row.read_at_ms === undefined ? null : Number(row.read_at_ms);
        const readAtMs =
          parsedReadAt !== null && Number.isFinite(parsedReadAt) && parsedReadAt > 0
            ? parsedReadAt
            : null;
        const memberName = memberNames.get(userMri);
        const profileName =
          typeof row.profile_name === "string" && row.profile_name.trim().length > 0
            ? row.profile_name.trim()
            : undefined;
        readers.push({
          userMri,
          displayName: memberName ?? profileName ?? "Teammate",
          readUpToMs,
          readAtMs,
        });
      }
      return readers;
    },

    getMessage: (tenantId, conversationId, messageId) => {
      const row = db
        .prepare("SELECT * FROM messages WHERE tenant_id = ? AND conversation_id = ? AND id = ?")
        .get(tenantId, conversationId, messageId) as Record<string, unknown> | undefined;
      return row === undefined ? null : rowToMessage(row);
    },

    markMessageDeleted: (tenantId, conversationId, messageId) => {
      runTransaction(() => {
        const deleted = markMessageDeletedStmt.get(tenantId, conversationId, messageId) as
          | { rowid: number | bigint }
          | undefined;
        if (deleted !== undefined) {
          deleteFtsByRowidStmt.run(deleted.rowid);
        }
      });
    },

    setMessagePinned: (tenantId, conversationId, messageId, pinned) => {
      db.prepare(
        `UPDATE messages SET pinned = ? WHERE tenant_id = ? AND conversation_id = ? AND id = ?`,
      ).run(pinned ? 1 : 0, tenantId, conversationId, messageId);
    },

    setMessageBookmarked: (tenantId, conversationId, messageId, bookmarked) => {
      db.prepare(
        `UPDATE messages SET bookmarked = ? WHERE tenant_id = ? AND conversation_id = ? AND id = ?`,
      ).run(bookmarked ? 1 : 0, tenantId, conversationId, messageId);
    },

    listBookmarkedMessages: (tenantId, limit = 100) => {
      const clamped = Math.max(1, Math.min(limit, 300));
      const rows = db
        .prepare(
          `SELECT m.*, COALESCE(c.title, m.conversation_id) AS conversation_title, COALESCE(c.kind, 'group') AS conversation_kind
           FROM messages m
           LEFT JOIN conversations c
             ON c.tenant_id = m.tenant_id
            AND c.id = m.conversation_id
           WHERE m.tenant_id = ? AND m.bookmarked = 1 AND m.deleted = 0
           ORDER BY m.created_at DESC
           LIMIT ?`,
        )
        .all(tenantId, clamped) as Array<Record<string, unknown>>;
      return rows.map((row) => ({
        message: rowToMessage(row),
        conversationTitle: String(row.conversation_title),
        conversationKind: row.conversation_kind as ConversationKind,
      }));
    },

    searchMessages: (options) => {
      const ftsQuery = buildFtsQuery(options.query);
      if (ftsQuery.length === 0) return [];
      const limit = Math.max(1, Math.min(options.limit ?? 50, 200));
      const clauses = ["messages_fts MATCH ?", "messages_fts.tenant_id = ?"];
      const params: Array<string | number> = [ftsQuery, options.tenantId];
      if (options.conversationId !== undefined) {
        clauses.push("messages_fts.conversation_id = ?");
        params.push(options.conversationId);
      }
      params.push(limit);

      const sql = `
        SELECT
          m.id AS message_id,
          m.conversation_id AS conversation_id,
          m.root_message_id AS root_message_id,
          COALESCE(c.title, m.conversation_id) AS conversation_title,
          COALESCE(c.kind, 'group') AS conversation_kind,
          m.from_display_name AS from_display_name,
          m.plain_text AS plain_text,
          m.created_at AS created_at
        FROM messages_fts
        JOIN messages m
          ON m.rowid = messages_fts.rowid
         AND m.tenant_id = messages_fts.tenant_id
        LEFT JOIN conversations c
          ON c.tenant_id = m.tenant_id
         AND c.id = m.conversation_id
        WHERE ${clauses.join(" AND ")}
          AND m.deleted = 0
        ORDER BY bm25(messages_fts), m.created_at DESC
        LIMIT ?
      `;
      const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
      return rows.map((row) => ({
        messageId: String(row.message_id),
        conversationId: String(row.conversation_id),
        rootMessageId:
          typeof row.root_message_id === "string" && row.root_message_id.length > 0
            ? row.root_message_id
            : null,
        conversationTitle: String(row.conversation_title),
        conversationKind: row.conversation_kind as ConversationKind,
        fromDisplayName: String(row.from_display_name),
        snippet: String(row.plain_text).slice(0, 180),
        createdAt: String(row.created_at),
      }));
    },

    upsertTeams: (items) => {
      if (items.length === 0) return;
      runTransaction(() => {
        for (const team of items) {
          upsertTeamStmt.run(team.id, team.tenantId, team.name, team.description);
          for (const channel of team.channels) {
            upsertChannelStmt.run(
              channel.id,
              team.id,
              channel.tenantId,
              channel.name,
              channel.description,
              channel.isGeneral ? 1 : 0,
              channel.isFavorite ? 1 : 0,
              channel.unreadCount,
              channel.lastMessageAt,
            );
          }
        }
      });
    },

    listTeams: (tenantId) => {
      const teamRows = db
        .prepare("SELECT * FROM teams WHERE tenant_id = ? ORDER BY name ASC")
        .all(tenantId) as Array<Record<string, unknown>>;
      const channelRows = db
        .prepare(
          "SELECT * FROM channels WHERE tenant_id = ? ORDER BY is_general DESC, is_favorite DESC, name ASC",
        )
        .all(tenantId) as Array<Record<string, unknown>>;

      const channelsByTeam = new Map<string, Array<Channel>>();
      for (const row of channelRows) {
        const teamId = String(row.team_id);
        const list = channelsByTeam.get(teamId) ?? [];
        list.push({
          id: String(row.id),
          teamId,
          tenantId: String(row.tenant_id),
          name: String(row.name),
          description: row.description === null ? null : String(row.description),
          isGeneral: Number(row.is_general ?? 0) === 1,
          isFavorite: Number(row.is_favorite ?? 0) === 1,
          unreadCount: Number(row.unread_count ?? 0),
          lastMessageAt: row.last_message_at === null ? null : String(row.last_message_at),
        });
        channelsByTeam.set(teamId, list);
      }

      return teamRows.map((row) => {
        const id = String(row.id);
        return {
          id,
          tenantId: String(row.tenant_id),
          name: String(row.name),
          description: row.description === null ? null : String(row.description),
          channels: channelsByTeam.get(id) ?? [],
        };
      });
    },

    upsertCalendarEvents: (items) => {
      if (items.length === 0) return;
      runTransaction(() => {
        for (const event of items) {
          upsertCalendarStmt.run(
            event.id,
            event.tenantId,
            event.subject,
            event.organizerName,
            event.organizerEmail,
            event.startAt,
            event.endAt,
            event.isAllDay ? 1 : 0,
            event.location,
            event.joinUrl,
            event.conversationId,
            event.responseStatus,
            event.isOnlineMeeting ? 1 : 0,
            JSON.stringify(event.attendees),
          );
        }
      });
    },

    listCalendarEvents: (options) => {
      const clauses = ["tenant_id = ?"];
      const params: Array<string> = [options.tenantId];
      if (options.startAt !== undefined) {
        clauses.push("end_at >= ?");
        params.push(options.startAt);
      }
      if (options.endAt !== undefined) {
        clauses.push("start_at <= ?");
        params.push(options.endAt);
      }
      const rows = db
        .prepare(
          `SELECT * FROM calendar_events WHERE ${clauses.join(" AND ")} ORDER BY start_at ASC`,
        )
        .all(...params) as Array<Record<string, unknown>>;
      return rows.map((row) => ({
        id: String(row.id),
        tenantId: String(row.tenant_id),
        subject: String(row.subject),
        organizerName: String(row.organizer_name),
        organizerEmail: row.organizer_email === null ? null : String(row.organizer_email),
        startAt: String(row.start_at),
        endAt: String(row.end_at),
        isAllDay: Number(row.is_all_day ?? 0) === 1,
        location: row.location === null ? null : String(row.location),
        joinUrl: row.join_url === null ? null : String(row.join_url),
        conversationId: row.conversation_id === null ? null : String(row.conversation_id),
        responseStatus: row.response_status as CalendarEvent["responseStatus"],
        isOnlineMeeting: Number(row.is_online_meeting ?? 0) === 1,
        attendees: parseJson(row.attendees_json, []),
      }));
    },

    getCalendarEvent: (tenantId, eventId) => {
      const row = db
        .prepare("SELECT * FROM calendar_events WHERE tenant_id = ? AND id = ?")
        .get(tenantId, eventId) as Record<string, unknown> | undefined;
      if (row === undefined) return null;
      return {
        id: String(row.id),
        tenantId: String(row.tenant_id),
        subject: String(row.subject),
        organizerName: String(row.organizer_name),
        organizerEmail: row.organizer_email === null ? null : String(row.organizer_email),
        startAt: String(row.start_at),
        endAt: String(row.end_at),
        isAllDay: Number(row.is_all_day ?? 0) === 1,
        location: row.location === null ? null : String(row.location),
        joinUrl: row.join_url === null ? null : String(row.join_url),
        conversationId: row.conversation_id === null ? null : String(row.conversation_id),
        responseStatus: row.response_status as CalendarEvent["responseStatus"],
        isOnlineMeeting: Number(row.is_online_meeting ?? 0) === 1,
        attendees: parseJson(row.attendees_json, []),
      };
    },

    findCalendarEventTenants: (eventId) => {
      const rows = db
        .prepare(
          "SELECT DISTINCT tenant_id FROM calendar_events WHERE id = ? ORDER BY tenant_id ASC",
        )
        .all(eventId) as Array<{ tenant_id: string }>;
      return rows.map((row) => String(row.tenant_id));
    },

    upsertProfiles: (tenantId, items) => {
      if (items.length === 0) return;
      runTransaction(() => {
        for (const profile of items) {
          upsertProfileStmt.run(
            profile.mri,
            tenantId,
            profile.displayName,
            profile.email,
            profile.jobTitle,
            profile.department,
            profile.companyName,
            profile.tenantName,
            profile.location,
            profile.avatarUrl,
          );
        }
      });
    },

    searchPeople: (tenantId, query, limit = 25) => {
      const like = `%${query.trim().toLowerCase()}%`;
      const rows = db
        .prepare(
          `SELECT * FROM profiles
           WHERE tenant_id = ?
             AND (LOWER(display_name) LIKE ? OR LOWER(COALESCE(email, '')) LIKE ? OR LOWER(COALESCE(job_title, '')) LIKE ?)
           ORDER BY display_name ASC
           LIMIT ?`,
        )
        .all(tenantId, like, like, like, Math.max(1, Math.min(limit, 100))) as Array<
        Record<string, unknown>
      >;
      return rows.map(rowToProfile);
    },

    upsertPresence: (tenantId, items) => {
      if (items.length === 0) return;
      runTransaction(() => {
        for (const entry of items) {
          upsertPresenceStmt.run(
            entry.mri,
            tenantId,
            entry.availability,
            entry.activity,
            entry.statusMessage,
          );
        }
      });
    },

    getPresence: (tenantId, mris) => {
      if (mris.length === 0) {
        const rows = db
          .prepare("SELECT * FROM presence WHERE tenant_id = ?")
          .all(tenantId) as Array<Record<string, unknown>>;
        return rows.map((row) => ({
          mri: String(row.mri),
          availability: row.availability as PresenceInfo["availability"],
          activity: String(row.activity),
          statusMessage: row.status_message === null ? null : String(row.status_message),
        }));
      }
      const placeholders = mris.map(() => "?").join(", ");
      const rows = db
        .prepare(`SELECT * FROM presence WHERE tenant_id = ? AND mri IN (${placeholders})`)
        .all(tenantId, ...mris) as Array<Record<string, unknown>>;
      return rows.map((row) => ({
        mri: String(row.mri),
        availability: row.availability as PresenceInfo["availability"],
        activity: String(row.activity),
        statusMessage: row.status_message === null ? null : String(row.status_message),
      }));
    },

    upsertActivity: (items, options) => {
      if (items.length === 0) return;
      const stmt = options?.reopenUnread ? reopenActivityStmt : upsertActivityStmt;
      runTransaction(() => {
        for (const item of items) {
          stmt.run(
            item.id,
            item.tenantId,
            item.kind,
            item.conversationId,
            item.conversationTitle,
            item.messageId,
            item.rootMessageId ?? null,
            item.actorName,
            item.preview,
            item.createdAt,
            item.isUnread ? 1 : 0,
          );
        }
      });
    },

    listActivity: (options) => {
      const clauses: Array<string> = [];
      const params: Array<string | number> = [];
      if (!options.allTenants && options.tenantId !== undefined) {
        clauses.push("tenant_id = ?");
        params.push(options.tenantId);
      }
      if (options.unreadOnly) {
        clauses.push("is_unread = 1");
      }
      const limit = Math.max(1, Math.min(options.limit ?? 50, 200));
      params.push(limit);
      const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
      const rows = db
        .prepare(`SELECT * FROM activity_items ${whereClause} ORDER BY created_at DESC LIMIT ?`)
        .all(...params) as Array<Record<string, unknown>>;
      return rows.map((row) => ({
        id: String(row.id),
        tenantId: String(row.tenant_id),
        kind: row.kind as ActivityItem["kind"],
        conversationId: String(row.conversation_id),
        conversationTitle: String(row.conversation_title),
        messageId: String(row.message_id),
        rootMessageId:
          row.root_message_id === null || row.root_message_id === undefined
            ? null
            : String(row.root_message_id),
        actorName: String(row.actor_name),
        preview: String(row.preview),
        createdAt: String(row.created_at),
        isUnread: Number(row.is_unread ?? 0) === 1,
      }));
    },

    markActivityItemsRead: (tenantId, itemIds) => {
      if (itemIds.length === 0) return 0;
      const placeholders = itemIds.map(() => "?").join(", ");
      const result = db
        .prepare(
          `UPDATE activity_items SET is_unread = 0 WHERE tenant_id = ? AND id IN (${placeholders}) AND is_unread = 1`,
        )
        .run(tenantId, ...itemIds);
      return Number(result.changes ?? 0);
    },

    markAllActivityRead: (tenantId) => {
      const result =
        tenantId !== undefined
          ? db
              .prepare(
                "UPDATE activity_items SET is_unread = 0 WHERE tenant_id = ? AND is_unread = 1",
              )
              .run(tenantId)
          : db.prepare("UPDATE activity_items SET is_unread = 0 WHERE is_unread = 1").run();
      return Number(result.changes ?? 0);
    },

    markActivityReadForConversation: (tenantId, conversationId) => {
      const result = db
        .prepare(
          "UPDATE activity_items SET is_unread = 0 WHERE tenant_id = ? AND conversation_id = ? AND is_unread = 1",
        )
        .run(tenantId, conversationId);
      return Number(result.changes ?? 0);
    },

    markActivityReadBefore: (tenantId, horizonMs) => {
      if (!Number.isFinite(horizonMs) || horizonMs <= 0) return 0;
      const horizonIso = new Date(horizonMs).toISOString();
      const result = db
        .prepare(
          "UPDATE activity_items SET is_unread = 0 WHERE tenant_id = ? AND is_unread = 1 AND created_at <= ?",
        )
        .run(tenantId, horizonIso);
      return Number(result.changes ?? 0);
    },

    hasSelfRepliedInThread: (tenantId, conversationId, rootMessageId) => {
      const row = db
        .prepare(
          `SELECT 1 AS found
           FROM messages
           WHERE tenant_id = ?
             AND conversation_id = ?
             AND deleted = 0
             AND is_self = 1
             AND (id = ? OR root_message_id = ?)
           LIMIT 1`,
        )
        .get(tenantId, conversationId, rootMessageId, rootMessageId) as
        | { found: number }
        | undefined;
      return row !== undefined;
    },

    getCounts: (tenantId, nowIso, todayStartIso, todayEndIso) => {
      const chatRow = db
        .prepare(
          `SELECT COUNT(*) AS count FROM conversations WHERE tenant_id = ? AND kind != 'channel' AND (is_unread = 1 OR unread_count > 0)`,
        )
        .get(tenantId) as { count: number };
      const channelRow = db
        .prepare(
          `SELECT COUNT(*) AS count FROM conversations WHERE tenant_id = ? AND kind = 'channel' AND (is_unread = 1 OR unread_count > 0)`,
        )
        .get(tenantId) as { count: number };
      const activityRow = db
        .prepare(
          `SELECT COUNT(*) AS count FROM activity_items WHERE tenant_id = ? AND is_unread = 1`,
        )
        .get(tenantId) as { count: number };
      const savedRow = db
        .prepare(`SELECT COUNT(*) AS count FROM conversations WHERE tenant_id = ? AND saved = 1`)
        .get(tenantId) as { count: number };
      const bookmarkedRow = db
        .prepare(
          `SELECT COUNT(*) AS count FROM messages WHERE tenant_id = ? AND bookmarked = 1 AND deleted = 0`,
        )
        .get(tenantId) as { count: number };
      const normalizedNowIso = normalizeIsoTimestamp(nowIso) ?? nowIso;
      const snoozedRow = db
        .prepare(
          `SELECT COUNT(*) AS count FROM conversations WHERE tenant_id = ? AND snoozed_until IS NOT NULL AND snoozed_until > ?`,
        )
        .get(tenantId, normalizedNowIso) as { count: number };
      const calendarRow = db
        .prepare(
          `SELECT COUNT(*) AS count FROM calendar_events WHERE tenant_id = ? AND end_at >= ? AND start_at <= ?`,
        )
        .get(tenantId, todayStartIso, todayEndIso) as { count: number };
      return {
        unreadChats: Number(chatRow.count ?? 0),
        unreadChannels: Number(channelRow.count ?? 0),
        unreadActivity: Number(activityRow.count ?? 0),
        savedCount: Number(savedRow.count ?? 0),
        bookmarkedCount: Number(bookmarkedRow.count ?? 0),
        snoozedCount: Number(snoozedRow.count ?? 0),
        upcomingMeetingsToday: Number(calendarRow.count ?? 0),
      };
    },

    hasTenantData: (tenantId) => {
      const row = db
        .prepare("SELECT COUNT(*) AS count FROM conversations WHERE tenant_id = ?")
        .get(tenantId) as { count: number };
      return Number(row.count ?? 0) > 0;
    },
  };
}

export class CacheDb extends Context.Service<CacheDb, CacheDbHandle>()(
  "@teamdust/server/store/CacheDb",
) {}

export const layer = Layer.effect(
  CacheDb,
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const dbPath = NodePath.join(config.dataDir, "cache.db");
    return yield* Effect.acquireRelease(
      Effect.sync(() => openCacheDb(dbPath)),
      (handle) => Effect.sync(() => handle.close()),
    );
  }),
);
