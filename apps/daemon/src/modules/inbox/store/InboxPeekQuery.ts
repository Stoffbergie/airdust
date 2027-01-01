import type { DatabaseSync } from "node:sqlite";

import type { ChatMessageView, HoverPeekView } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/accounts/chatSources";

import { formatBytesLabel, parseJsonSafe, sqlAll, sqlGet } from "../../../store/queryRows.ts";
import { IS_WRITER_REVOKED } from "../../agents/store/drafts/AgentDraftQueries.ts";
import { findChatAppOf } from "../../appModules.ts";
import { queryInvitePeek } from "../../calendar/store/InvitePeekQuery.ts";
import { queryChatMessages } from "../../chat/store/ChatQueries.ts";
import { ONE_CHAT_WITHOUT_ROW_SQL } from "../../chat/store/list/chatsWithoutRow.ts";
import { buildNewestMessageRows } from "../../chat/store/list/settledChatRows.ts";
import { IS_SETTLED_CHAT_SQL } from "../../chat/store/list/SettledChatsQuery.ts";
import { shownMessageId } from "../../mail/store/mailIdentity.ts";
import { describeDue } from "../../reminders/store/reminderDue.ts";
import { JOIN_OWN_ANSWER_SQL, SHOWN_THREAD_SQL } from "./inboxSelect.ts";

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

const PEEK_MESSAGE_COUNT = 4;
const SHOWN_IMAGE_MIME = /^image\/(?:png|jpe?g|gif|webp|avif)$/;
const MAX_MAIL_PEEK_BYTES = 4 * 1024 * 1024;

function isSafePeekChatUrl(source: string, url: string | undefined): url is string {
  if (typeof url !== "string" || url.length === 0) return false;
  return findChatAppOf(source)?.keepsFile?.(url) ?? true;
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
  const isChat = isChatSource(file.source);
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

/**
 * The last few messages, or the ones up to the row's own when newer ones pushed it out. The first
 * message of a thread makes room for the row's own. Returns nothing when that message is gone, so
 * that the row can say so.
 */
function readChannelPeek(
  db: DatabaseSync,
  row: PeekInboxRow,
  channelId: string,
  clock: PeekClock,
): HoverPeekView | undefined {
  const isInThread = row.id.startsWith("chat-inbox:") && row.thread_id !== channelId;
  const readLast = (options: { includeParent: boolean; endsAtMessageId?: string }) =>
    queryChatMessages(db, {
      channelId,
      parentId: isInThread ? row.thread_id : undefined,
      limit: PEEK_MESSAGE_COUNT,
      ...options,
      clock,
    }).slice(-PEEK_MESSAGE_COUNT);
  const hasOwn = (messages: ReadonlyArray<ChatMessageView>) =>
    messages.some((message) => message.id === row.target_id);
  const newest = readLast({ includeParent: true });
  const isAboutWholeChat = row.target_id === channelId && newest.length > 0;
  if (isAboutWholeChat || hasOwn(newest)) return { kind: "channel", messages: newest };
  const newestReplies = readLast({ includeParent: false });
  if (hasOwn(newestReplies)) return { kind: "channel", messages: newestReplies };
  const upToOwn = readLast({ includeParent: true, endsAtMessageId: row.target_id });
  return hasOwn(upToOwn) ? { kind: "channel", messages: upToOwn } : undefined;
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
  return draft.kind !== "mail" || hasRecipient ? undefined : "Add a recipient first";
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
    text: [...paragraphs, draft.closing_text].filter((part) => part !== "").join("\n\n"),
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
  const readRow = (rowsFrom: string) =>
    sqlGet<PeekInboxRow>(
      db,
      `SELECT i.id, i.account_id, i.kind, IFNULL(m.id, i.target_id) AS target_id,
              ${SHOWN_THREAD_SQL} AS thread_id, i.channel_id, i.sender, i.title, i.snippet
       FROM ${rowsFrom} i ${JOIN_OWN_ANSWER_SQL}`,
      inboxId,
    );
  const settled = `SELECT i.* FROM inbox_items i WHERE ${IS_SETTLED_CHAT_SQL} AND i.id = ?`;
  const row =
    readRow(`(${buildNewestMessageRows(settled)})`) ??
    readRow("(SELECT * FROM inbox_items WHERE id = ?)") ??
    readRow(`(${buildNewestMessageRows(ONE_CHAT_WITHOUT_ROW_SQL)})`);
  if (row === undefined) return undefined;
  if (row.kind === "calendar") return queryInvitePeek(db, row.id, clock);
  if (row.kind === "agent") return readDraftPeek(db, row.id);
  if (row.kind === "reminder") return readReminderPeek(db, row, clock.nowMs);
  if (row.kind === "channel" && row.channel_id !== null) {
    return readChannelPeek(db, row, row.channel_id, clock);
  }
  return readMailPeek(db, row);
}
