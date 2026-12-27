import type { DatabaseSync } from "node:sqlite";

import type { HoverPeekView } from "@airdust/contracts";

import { shownMessageId } from "../adapters/mail/mailIdentity.ts";
import { isKeptByTeams } from "../adapters/teams/teamsMedia.ts";
import { IS_WRITER_REVOKED } from "./AgentDraftQueries.ts";
import { DM_UNREAD_SQL } from "./ChatListQuery.ts";
import { queryInvitePeek } from "./InvitePeekQuery.ts";
import { formatBytesLabel, parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";
import { describeDue } from "./reminderDue.ts";

interface PeekInboxRow {
  readonly id: string;
  readonly account_id: string;
  readonly kind: string;
  readonly target_id: string;
  readonly thread_id: string;
  readonly channel_id: string | null;
  readonly sender: string;
  readonly title: string;
  readonly snippet: string;
}

interface PeekClock {
  readonly nowMs: number;
  readonly useUtc: boolean;
}

const SHOWN_IMAGE_MIME = /^image\/(?:png|jpe?g|gif|webp|avif)$/;
const MAX_MAIL_PEEK_BYTES = 4 * 1024 * 1024;

function isSafePeekChatUrl(source: string, url: string | undefined): url is string {
  if (typeof url !== "string" || url.length === 0) return false;
  return source === "teams" ? isKeptByTeams(url) : true;
}

function readSafeChatUrls(source: string, storageRef: string | null) {
  const place = parseJsonSafe<{ readonly url?: string; readonly previewUrl?: string }>(
    storageRef,
    {},
  );
  const wholeUrl = isSafePeekChatUrl(source, place.url) ? place.url : undefined;
  const previewUrl = isSafePeekChatUrl(source, place.previewUrl) ? place.previewUrl : undefined;
  return { wholeUrl, hasPreview: previewUrl !== undefined && previewUrl !== wholeUrl };
}

function readPeekImage(
  shownId: string,
  file: {
    readonly id: string;
    readonly source: string;
    readonly mime_type: string;
    readonly size_bytes: number;
    readonly is_downloaded: number;
    readonly storage_ref: string | null;
  },
) {
  const mime = file.mime_type.toLowerCase();
  if (!mime.startsWith("image/")) return undefined;
  const isChat = file.source === "teams" || file.source === "slack";
  if (!isChat && file.size_bytes > MAX_MAIL_PEEK_BYTES) return undefined;
  const { wholeUrl, hasPreview } = readSafeChatUrls(file.source, file.storage_ref);
  const hasWholeFile = isChat ? wholeUrl !== undefined : file.is_downloaded === 1;
  const canShowWhole = hasWholeFile && (SHOWN_IMAGE_MIME.test(mime) || mime === "image/*");
  if (!hasPreview && !canShowWhole) return undefined;
  return {
    itemId: shownId,
    partId: file.id,
    isDownloaded: canShowWhole,
    ...(hasPreview ? { hasPreview: true } : {}),
  };
}

/** The first file that came with one message, without pictures that are part of its text. */
function readFile(
  db: DatabaseSync,
  itemId: string | undefined,
  shownId: string | undefined = itemId,
) {
  if (itemId === undefined || shownId === undefined) return undefined;
  const file = sqlGet<{
    readonly id: string;
    readonly source: string;
    readonly filename: string;
    readonly mime_type: string;
    readonly size_bytes: number;
    readonly is_downloaded: number;
    readonly storage_ref: string | null;
  }>(
    db,
    `SELECT id, source, filename, mime_type, size_bytes, is_downloaded, storage_ref
     FROM attachments WHERE item_id = ? AND is_inline = 0
     ORDER BY rowid LIMIT 1`,
    itemId,
  );
  if (file === undefined) return undefined;
  const image = readPeekImage(shownId, file);
  return {
    name: file.filename,
    sizeLabel: file.size_bytes > 0 ? formatBytesLabel(file.size_bytes) : undefined,
    ...(image !== undefined ? { image } : {}),
  };
}

interface MailIdentityRow {
  readonly id: string;
  readonly external_id: string;
  readonly account_id: string;
  readonly global_key: string;
  readonly sender_email: string;
  readonly created_at: number;
}

function readMailPeek(db: DatabaseSync, row: PeekInboxRow): HoverPeekView {
  const columns = `id, external_id, account_id, global_key, sender_email, created_at`;
  const shown =
    sqlGet<MailIdentityRow>(
      db,
      `SELECT ${columns} FROM items WHERE id = ? AND account_id = ?`,
      row.target_id,
      row.account_id,
    ) ??
    sqlGet<MailIdentityRow>(
      db,
      `SELECT ${columns} FROM items WHERE thread_id = ? AND account_id = ? AND (flags_mask & 8) = 0
       ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      row.thread_id,
      row.account_id,
    );
  return {
    kind: "mail",
    title: row.title,
    text: row.snippet,
    file: readFile(db, shown?.id, shown === undefined ? undefined : shownMessageId(shown)),
  };
}

interface PeekMessage {
  readonly id: string;
  readonly sender_name: string;
  readonly snippet: string;
  readonly is_self: number;
  readonly reply_count: number;
}

/** The message that brought a conversation into the inbox, or the newest when it names none. */
function readMessage(
  db: DatabaseSync,
  row: PeekInboxRow,
  channelId: string,
): PeekMessage | undefined {
  const messages = `SELECT id, sender_name, snippet, (flags_mask & 8) != 0 AS is_self, reply_count
    FROM items WHERE account_id = ?`;
  if (row.target_id !== channelId) {
    return sqlGet<PeekMessage>(db, `${messages} AND id = ?`, row.account_id, row.target_id);
  }
  return sqlGet<PeekMessage>(
    db,
    `${messages} AND container_id = ? AND parent_item_id IS NULL
     ORDER BY (flags_mask & 16) != 0 DESC, created_at DESC LIMIT 1`,
    row.account_id,
    channelId,
  );
}

function readChannelPeek(
  db: DatabaseSync,
  row: PeekInboxRow,
  channelId: string,
): HoverPeekView | undefined {
  const message = readMessage(db, row, channelId);
  if (message === undefined) return undefined;
  const channel = sqlGet<{
    readonly kind: string;
    readonly name: string;
    readonly unread_count: number;
  }>(
    db,
    `SELECT c.kind, c.name, IIF(c.kind = 'dm', ${DM_UNREAD_SQL}, c.unread_count) AS unread_count
     FROM containers c LEFT JOIN inbox_items n ON n.id = 'chat-inbox:' || c.id WHERE c.id = ?`,
    channelId,
  );
  const title =
    channel?.kind === "channel" ? `#${channel.name}` : channel?.name || row.title || row.sender;
  return {
    kind: "channel",
    title,
    author: message.is_self === 1 ? "You" : message.sender_name,
    text: message.snippet,
    file: readFile(db, message.id),
    replyCount: message.reply_count,
    unreadCount: channel?.unread_count ?? 0,
  };
}

function stripKnownCitations(paragraph: string, knownIndexes: ReadonlySet<number>): string {
  if (knownIndexes.size === 0) return paragraph;
  return paragraph.replace(/\s*\[(\d+)\]/g, (match, digits: string) =>
    knownIndexes.has(Number(digits)) ? "" : match,
  );
}

function findDraftBlocker(
  draft: { readonly kind: string; readonly is_agent_revoked: number },
  people: ReadonlyArray<{ readonly email?: string }>,
): string | undefined {
  if (draft.is_agent_revoked === 1) return "The connection that wrote this was revoked";
  const hasRecipient = people.some(({ email }) => (email ?? "").trim().length > 0);
  return draft.kind === "chat" || hasRecipient ? undefined : "Add a recipient first";
}

function readDraftPeek(db: DatabaseSync, inboxId: string): HoverPeekView | undefined {
  const draft = sqlGet<{
    readonly id: string;
    readonly kind: string;
    readonly to_json: string;
    readonly body_paragraphs_json: string;
    readonly closing_text: string;
    readonly claims_json: string;
    readonly is_agent_revoked: number;
  }>(
    db,
    `SELECT d.id, d.kind, d.to_json, d.body_paragraphs_json, d.closing_text, d.claims_json,
       ${IS_WRITER_REVOKED} AS is_agent_revoked
     FROM drafts d WHERE d.inbox_id = ?`,
    inboxId,
  );
  if (draft === undefined) return undefined;
  const citations = sqlAll<{ readonly citation_index: number }>(
    db,
    `SELECT citation_index FROM draft_citations WHERE draft_id = ?`,
    draft.id,
  );
  const knownIndexes = new Set(citations.map(({ citation_index }) => citation_index));
  const paragraphs = parseJsonSafe<Array<string>>(draft.body_paragraphs_json, []).map((text) =>
    stripKnownCitations(text, knownIndexes),
  );
  const people = parseJsonSafe<Array<{ readonly name: string; readonly email?: string }>>(
    draft.to_json,
    [],
  );
  const claims = parseJsonSafe<Array<{ readonly removed: boolean }>>(draft.claims_json, []);
  return {
    kind: "agent",
    text: [...paragraphs, draft.closing_text].filter((part) => part !== "").join(" "),
    recipients: people.map(({ name }) => name),
    openClaimCount: claims.filter(({ removed }) => !removed).length,
    blockedReason: findDraftBlocker(draft, people),
  };
}

function readReminderPeek(db: DatabaseSync, row: PeekInboxRow, nowMs: number): HoverPeekView {
  const due = sqlGet<{ readonly due_at: number; readonly is_all_day: number }>(
    db,
    `SELECT due_at, is_all_day FROM reminders_index WHERE id = ? AND due_at IS NOT NULL`,
    row.thread_id,
  );
  return {
    kind: "reminder",
    title: row.title,
    listName: row.sender,
    note: row.snippet,
    dueLabel: due && describeDue({ dueAt: due.due_at, isAllDay: due.is_all_day === 1 }, nowMs),
  };
}

/** Reads what a row of the inbox says when the pointer rests on it. */
export function queryHoverPeek(
  db: DatabaseSync,
  inboxId: string,
  clock: PeekClock,
): HoverPeekView | undefined {
  const row = sqlGet<PeekInboxRow>(
    db,
    `SELECT id, account_id, kind, target_id, thread_id, channel_id, sender, title, snippet
     FROM inbox_items WHERE id = ?`,
    inboxId,
  );
  if (row === undefined) return undefined;
  if (row.kind === "calendar") return queryInvitePeek(db, row.id, clock);
  if (row.kind === "agent") return readDraftPeek(db, row.id);
  if (row.kind === "reminder") return readReminderPeek(db, row, clock.nowMs);
  if (row.kind === "channel" && row.channel_id !== null) {
    return readChannelPeek(db, row, row.channel_id);
  }
  return readMailPeek(db, row);
}
