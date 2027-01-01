import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import { ChatBodyBuilder, chatBodyToText } from "../chat/messages/chatBody.ts";
import type { ParsedChatMessage } from "../chat/messages/chatMessage.ts";
import type { StoredChatBlock } from "../chat/store/messages/chatQuotes.ts";
import {
  readWhatsAppFiles,
  readWhatsAppLinks,
  readWhatsAppWords,
  type WhatsAppMediaRow,
} from "./whatsappAttachments.ts";
import { toAppleSeconds, toEpochMs, type WhatsAppDb } from "./whatsappDatabase.ts";
import {
  nameMentioned,
  readTemplateButtons,
  readWhatsAppDetails,
  readWhatsAppReactions,
  type WhatsAppQuote,
} from "./whatsappDetails.ts";
import type { WhatsAppSession } from "./whatsappFolder.ts";
import { joinHdPhotos, MAX_SECONDS_APART, PHOTO } from "./whatsappHdPhotos.ts";
import type { WhatsAppPeople } from "./whatsappPeople.ts";
import { appendWhatsAppText } from "./whatsappText.ts";

/** Notes WhatsApp makes itself: who joined, calls, and messages that are deleted or not here yet. */
const NOTICE_TYPES = [6, 10, 12, 14, 28, 59, 66];

/** SQL that is true for a message somebody wrote. */
export const IS_WRITTEN_SQL = `ZSTANZAID <> '' AND ZMESSAGETYPE NOT IN (${NOTICE_TYPES.join(", ")})`;

/** Leaves out the messages WhatsApp still has, in whichever chat. */
export function dropWrittenMessages(
  db: WhatsAppDb,
  stanzaIds: ReadonlyArray<string>,
): ReadonlyArray<string> {
  return sqlAll<{ readonly id: string }>(
    db,
    `SELECT value AS id FROM json_each(?) WHERE NOT EXISTS (
       SELECT 1 FROM ZWAMESSAGE WHERE ZSTANZAID = value AND ${IS_WRITTEN_SQL})`,
    JSON.stringify(stanzaIds),
  ).map(({ id }) => id);
}

interface MessageRow extends WhatsAppMediaRow {
  readonly stanzaId: string;
  readonly isWritten: number;
  readonly isFromMe: number;
  readonly date: number;
  readonly fromJid: string;
  readonly receiptInfo: Uint8Array | null;
}

/** What is needed to read the messages of one conversation. */
export interface WhatsAppMessageReader {
  readonly db: WhatsAppDb;
  readonly people: WhatsAppPeople;
  readonly session: Pick<WhatsAppSession, "selfId" | "selfHiddenId">;
  /** More than one when WhatsApp keeps a conversation with someone under both of their ids. */
  readonly sessionKeys: ReadonlyArray<number>;
}

/** Messages of a conversation, without gaps from `completeFromMs` on. */
interface WhatsAppMessages {
  readonly messages: ReadonlyArray<ParsedChatMessage>;
  readonly completeFromMs: number;
  /** Those that are shown as part of another one. */
  readonly joinedIds: ReadonlyArray<string>;
}

/** No more than Airdust always keeps, so that nothing it removed comes back. */
const PAGE_SIZE = 50;

/**
 * WhatsApp keeps the messages of a chat in order of time for each value of this column. Asking for
 * one value after the other finds the newest ones without going through the whole chat.
 */
const STARRED_SQL = ["IS NULL", "< 0", "= 0", "= 1", "> 1"].map((is) => `ZSTARRED ${is}`);

/** Finds from when to read, so that all messages of the same moment come together. */
function findPageStart(
  { db, sessionKeys }: WhatsAppMessageReader,
  beforeSeconds: number,
): { readonly fromSeconds: number; readonly isFirst: boolean } | undefined {
  const readNewest = (sessionKey: number, isStarredSql: string) =>
    sqlAll<{ readonly date: number }>(
      db,
      `SELECT ZMESSAGEDATE AS date FROM ZWAMESSAGE
       WHERE ZCHATSESSION = ? AND ${isStarredSql} AND ZMESSAGEDATE < ? AND ${IS_WRITTEN_SQL}
       ORDER BY ZMESSAGEDATE DESC LIMIT ?`,
      sessionKey,
      beforeSeconds,
      PAGE_SIZE + 1,
    );
  const dates = sessionKeys
    .flatMap((key) => STARRED_SQL.flatMap((isStarredSql) => readNewest(key, isStarredSql)))
    .map(({ date }) => date)
    .sort((a, b) => b - a)
    .slice(0, PAGE_SIZE + 1);
  const oldest = dates.slice(0, PAGE_SIZE).at(-1);
  if (oldest === undefined) return undefined;
  return { fromSeconds: oldest, isFirst: dates.length <= PAGE_SIZE };
}

const KEYS_SQL = STARRED_SQL.map(
  (isStarredSql) => `SELECT Z_PK FROM ZWAMESSAGE
    WHERE ZCHATSESSION IN (SELECT value FROM json_each(?1)) AND ${isStarredSql}
      AND ZMESSAGEDATE >= ?2 AND ZMESSAGEDATE < ?3`,
).join(" UNION ALL ");

const ROWS_SQL = `SELECT COALESCE(m.ZSTANZAID, '') AS stanzaId,
    COALESCE(${IS_WRITTEN_SQL}, 0) AS isWritten,
    COALESCE(m.ZISFROMME, 0) AS isFromMe, m.ZMESSAGEDATE AS date, m.ZMESSAGETYPE AS type,
    COALESCE(m.ZTEXT, '') AS text, COALESCE(g.ZMEMBERJID, m.ZFROMJID, '') AS fromJid,
    COALESCE(f.ZMEDIALOCALPATH, '') AS path,
    COALESCE(f.ZXMPPTHUMBPATH, '') AS smallPath,
    COALESCE(f.ZTHUMBNAILLOCALPATH, '') AS otherSmallPath,
    COALESCE(f.ZVCARDSTRING, '') AS mimeType, COALESCE(f.ZTITLE, '') AS title,
    COALESCE(f.ZVCARDNAME, '') AS contactName, COALESCE(f.ZMEDIAURL, '') AS mediaUrl,
    COALESCE(f.ZFILESIZE, 0) AS sizeBytes, f.ZLATITUDE AS latitude, f.ZLONGITUDE AS longitude,
    COALESCE(f.ZMOVIEDURATION, 0) AS seconds,
    f.ZMETADATA AS metadata, i.ZRECEIPTINFO AS receiptInfo
  FROM ZWAMESSAGE m LEFT JOIN ZWAGROUPMEMBER g ON g.Z_PK = m.ZGROUPMEMBER
  LEFT JOIN ZWAMEDIAITEM f ON f.Z_PK = m.ZMEDIAITEM
  LEFT JOIN ZWAMESSAGEINFO i ON i.Z_PK = m.ZMESSAGEINFO`;

function readRows(
  { db, sessionKeys }: WhatsAppMessageReader,
  fromSeconds: number,
  beforeSeconds: number,
): ReadonlyArray<MessageRow> {
  return sqlAll<MessageRow>(
    db,
    `${ROWS_SQL} WHERE m.Z_PK IN (${KEYS_SQL})
     ORDER BY m.ZMESSAGEDATE, m.ZSORT, m.Z_PK`,
    JSON.stringify(sessionKeys),
    fromSeconds,
    beforeSeconds,
  );
}

/** Goes back to before photos that stand close together, so that no two copies of one are parted. */
function startBeforePhotos(
  { db, sessionKeys }: WhatsAppMessageReader,
  fromSeconds: number,
): number {
  const keys = JSON.stringify(sessionKeys);
  let start = fromSeconds;
  for (;;) {
    const photo = sqlGet<{ readonly date: number }>(
      db,
      `SELECT ZMESSAGEDATE AS date FROM ZWAMESSAGE
       WHERE Z_PK IN (${KEYS_SQL}) AND ZMESSAGETYPE = ${String(PHOTO)}
       ORDER BY ZMESSAGEDATE LIMIT 1`,
      keys,
      start - MAX_SECONDS_APART,
      start,
    );
    if (photo === undefined) return start;
    start = photo.date;
  }
}

/** Whether Airdust shows a message. One of a kind it does not know has nothing to show. */
function hasContent(row: MessageRow): boolean {
  return readWhatsAppWords(row).trim() !== "" || readWhatsAppFiles(row).length > 0;
}

/** Finds when a message was sent, unless it is gone or not shown. */
export function findWhatsAppDate(
  { db, sessionKeys }: WhatsAppMessageReader,
  externalId: string | undefined,
): number | null {
  if (externalId === undefined) return null;
  const quoted = sqlGet<MessageRow>(
    db,
    `${ROWS_SQL} WHERE m.ZSTANZAID = ? AND ${IS_WRITTEN_SQL}
       AND m.ZCHATSESSION IN (SELECT value FROM json_each(?)) LIMIT 1`,
    externalId,
    JSON.stringify(sessionKeys),
  );
  return quoted !== undefined && hasContent(quoted) ? quoted.date : null;
}

/** Shows the message that is answered, with who wrote it on the first line. */
function buildQuote(
  { people, session }: WhatsAppMessageReader,
  quote: WhatsAppQuote | undefined,
  quotedDate: number | null,
): ReadonlyArray<StoredChatBlock> {
  if (quote === undefined) return [];
  const authorId = quote.senderJid === "" ? session.selfId : people.idOf(quote.senderJid);
  const body = new ChatBodyBuilder();
  body.startQuote(quote.externalId);
  body.append("quote", people.nameOf(authorId), { bold: true });
  body.append("quote", `\n${quote.text}`);
  const quotedSentMs = quotedDate === null ? undefined : toEpochMs(quotedDate);
  return body.build().map((block) => ({ ...block, quotedSentMs }));
}

function parseMessage(
  reader: WhatsAppMessageReader,
  row: MessageRow,
  createdAtMs: number,
): ParsedChatMessage | undefined {
  if (row.isWritten === 0) return undefined;
  const { people, session } = reader;
  const { quote, mentionedJids } = readWhatsAppDetails(row.metadata);
  const body = new ChatBodyBuilder();
  appendWhatsAppText(body, readWhatsAppWords(row), nameMentioned(mentionedJids, people));
  const ownBlocks = body.build();
  const files = readWhatsAppFiles(row);
  if (ownBlocks.length === 0 && files.length === 0) return undefined;
  const blocks = [
    ...buildQuote(reader, quote, findWhatsAppDate(reader, quote?.externalId)),
    ...ownBlocks,
  ];
  const senderId = row.isFromMe === 1 ? session.selfId : people.idOf(row.fromJid);
  const senderName = people.nameOf(senderId);
  const visual = buildSenderVisual(senderName);
  return {
    externalId: row.stanzaId,
    senderSubjectId: senderId,
    senderName,
    senderInitials: visual.initials,
    senderTint: visual.tint,
    createdAtMs,
    bodyText: chatBodyToText(ownBlocks),
    blocks,
    isMention: mentionedJids.some((jid) => people.idOf(jid) === session.selfId),
    replyCount: 0,
    reactions: readWhatsAppReactions(row.receiptInfo, people, session.selfId),
    files,
    links: readWhatsAppLinks(row),
    buttons: readTemplateButtons(row.metadata),
  };
}

/** Reads the newest messages from before a moment, and more when those have to reach further back. */
export function readWhatsAppMessages(
  reader: WhatsAppMessageReader,
  beforeMs: number,
  reachesSeconds = Number.POSITIVE_INFINITY,
): WhatsAppMessages {
  const beforeSeconds = toAppleSeconds(beforeMs);
  const page = findPageStart(reader, beforeSeconds);
  if (page === undefined) return { messages: [], completeFromMs: 0, joinedIds: [] };
  const oldest = startBeforePhotos(reader, Math.min(page.fromSeconds, reachesSeconds));
  const fromSeconds = Math.min(oldest, toAppleSeconds(toEpochMs(oldest)));
  const upToSeconds = beforeSeconds + MAX_SECONDS_APART;
  const joined = joinHdPhotos(readRows(reader, fromSeconds, upToSeconds));
  const rows = joined.rows.filter(({ date }) => date < beforeSeconds);
  let sameSecond = 0;
  const messages = rows
    .map((row, index) => {
      sameSecond = rows[index - 1]?.date === row.date ? sameSecond + 1 : 0;
      return parseMessage(reader, row, toEpochMs(row.date) + sameSecond);
    })
    .filter((message) => message !== undefined);
  const { joinedIds } = joined;
  return { messages, joinedIds, completeFromMs: page.isFirst ? 0 : toEpochMs(fromSeconds) };
}
