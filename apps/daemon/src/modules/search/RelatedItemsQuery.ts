import type { DatabaseSync } from "node:sqlite";

import type { CalendarAttendeeView, RelatedItemView } from "@airdust/contracts";
import { packEventRowid, toPartitionTableName } from "@airdust/shared/accounts/accountKey";
import { formatClock, formatDayLabel } from "@airdust/shared/inbox/inboxTime";

import { DAY_MS, sqlAll } from "../../store/queryRows.ts";
import { CHAT_SOURCES_SQL } from "../chat/store/chatSourcesSql.ts";
import { type ChatSenderRow, findSenderAvatarUrl } from "../chat/store/list/chatAvatars.ts";
import { mergeFoundCopies, readRepeatedChats } from "../chat/store/list/repeatedChats.ts";
import { FROM_APP_FLAG } from "../chat/store/messages/chatAuthorId.ts";
import type { StoredMailIdentity } from "../mail/store/mailIdentity.ts";
import {
  type FindPictureUrl,
  readPictureUrls,
  toPersonKey,
} from "../people/store/personPictures.ts";
import { buildVisibleItemCondition, resolveSearchTargetId } from "./SearchEntityQueries.ts";
import { buildFtsExpression, foldText, matchesEveryTerm, type SearchTerm } from "./searchText.ts";

const MAX_SHOWN = 3;
const RECENT_MS = 30 * DAY_MS;
const INVITE_MAIL_RE =
  /^(?:(?:re|fwd?):\s*)*(?:accepted|cancell?ed|declined|invitation|new time proposed|tentative|updated invitation):/i;

/** What to look for before a meeting: words of its title, and the others who are in it. */
export interface RelatedLook {
  readonly words: ReadonlyArray<SearchTerm>;
  readonly people: ReadonlyArray<CalendarAttendeeView>;
  readonly nowMs: number;
  readonly useUtc: boolean;
}

interface FoundRow {
  readonly id: string;
  readonly created_at: number;
  readonly match_count: number;
}

interface MessageRow extends FoundRow, StoredMailIdentity, ChatSenderRow {
  readonly source: string;
  readonly container_id: string | null;
  readonly parent_item_id: string | null;
  readonly inbox_id: string | null;
  readonly sender_name: string;
  readonly subject: string;
  readonly snippet: string;
  readonly endpoint_value: string | null;
  readonly has_calendar_file: number;
}

interface NoteRow extends Omit<FoundRow, "match_count"> {
  readonly title: string;
  readonly checklist_done: number;
  readonly checklist_total: number;
  readonly inbox_id: string | null;
}

interface FoundView {
  readonly row: FoundRow;
  readonly view: RelatedItemView;
}

type ChatEmailMap = ReadonlyMap<string, string>;

function describeTime(ts: number, { nowMs, useUtc }: RelatedLook): string {
  const day = formatDayLabel(ts, nowMs, useUtc);
  return day === "Today" ? formatClock(ts, useUtc) : day;
}

function toColumnFts(term: SearchTerm, source: string): string {
  const columns = source === "mail" ? "{subject body}" : "body";
  return `${columns} : ${buildFtsExpression([term])}`;
}

function readChatEmails(db: DatabaseSync): ChatEmailMap {
  const rows = sqlAll<{
    readonly account_id: string;
    readonly person_key: string;
    readonly email: string;
  }>(
    db,
    `SELECT account_id, lower(person_key) AS person_key, email FROM chat_people WHERE email != ''`,
  );
  return new Map(
    rows.map((row) => [`${row.account_id}\0${row.person_key}`, row.email.toLowerCase()]),
  );
}

function findChatEmail(chatEmails: ChatEmailMap, row: MessageRow): string {
  const bySubject = chatEmails.get(`${row.account_id}\0${toPersonKey(row.sender_subject_id)}`);
  if (bySubject !== undefined) return bySubject;
  if (row.endpoint_value === null) return "";
  return chatEmails.get(`${row.account_id}\0${toPersonKey(row.endpoint_value)}`) ?? "";
}

/** Reads what was written lately in one account with at least one of the words in it. */
function queryMessages(
  db: DatabaseSync,
  account: { readonly id: string; readonly seq: number; readonly source: string },
  { words, nowMs }: RelatedLook,
): Array<MessageRow> {
  const table = toPartitionTableName("body", account.seq);
  const since = nowMs - RECENT_MS;
  const minRowid = packEventRowid(since, 0);
  const termExprs = words.map((word) => toColumnFts(word, account.source));
  const anyWordExpr = termExprs.map((expr) => `(${expr})`).join(" OR ");
  const hasWord = `(i.rowid IN (SELECT rowid FROM ${table} WHERE ${table} MATCH ? AND rowid >= ?))`;
  return sqlAll<MessageRow>(
    db,
    `SELECT i.id, i.account_id, i.source, i.external_id, i.global_key, i.container_id,
       i.parent_item_id, i.sender_name, i.sender_email, i.sender_subject_id, i.sender_avatar_url,
       i.subject, i.snippet, i.created_at, 0 AS is_self, ie.value_norm AS endpoint_value,
       (SELECT inb.id FROM inbox_items inb WHERE inb.thread_id = i.thread_id LIMIT 1) AS inbox_id,
       EXISTS (
         SELECT 1 FROM attachments att WHERE att.item_id = i.id
           AND (lower(att.mime_type) = 'text/calendar' OR lower(att.filename) LIKE '%.ics')
       ) AS has_calendar_file,
       ${words.map(() => hasWord).join(" + ")} AS match_count
     FROM items i
     LEFT JOIN containers c ON c.id = i.container_id
     LEFT JOIN identity_endpoints ie
       ON ie.account_id = i.account_id AND ie.source = i.source AND ie.subject_id = i.sender_subject_id
     WHERE i.account_id = ? AND i.created_at > ? AND i.source IN ('mail', ${CHAT_SOURCES_SQL})
       AND (i.flags_mask & ${String(8 | FROM_APP_FLAG)}) = 0
       AND (i.source = 'mail' OR i.created_at >= IFNULL(json_extract(c.meta_json, '$.completeFromMs'), 0))
       AND i.rowid IN (SELECT rowid FROM ${table} WHERE ${table} MATCH ? AND rowid >= ?)
       AND ${buildVisibleItemCondition("i")}`,
    ...termExprs.flatMap((expr) => [expr, minRowid]),
    account.id,
    since,
    anyWordExpr,
    minRowid,
  );
}

/** Finds who wrote a message. A name alone only counts when one side has no address. */
function findWriter(
  row: MessageRow,
  people: ReadonlyArray<CalendarAttendeeView>,
  chatEmails: ChatEmailMap,
): CalendarAttendeeView | undefined {
  const address = (row.sender_email || findChatEmail(chatEmails, row)).toLowerCase();
  if (address !== "") {
    const byAddress = people.find(({ email }) => email !== "" && email.toLowerCase() === address);
    if (byAddress !== undefined) return byAddress;
  }
  return people.find(
    ({ name, email }) => name === row.sender_name && (email === "" || address === ""),
  );
}

function showMessage(
  row: MessageRow,
  look: RelatedLook,
  findPicture: FindPictureUrl,
  chatEmails: ChatEmailMap,
): RelatedItemView | undefined {
  const isMail = row.source === "mail";
  if (isMail && (row.has_calendar_file === 1 || INVITE_MAIL_RE.test(row.subject))) {
    return undefined;
  }
  const writer = findWriter(row, look.people, chatEmails);
  if (writer === undefined) return undefined;
  const { name, initials, tint } = writer;
  const avatarUrl = writer.avatarUrl ?? findSenderAvatarUrl(findPicture, row);
  return {
    id: row.id,
    text: (isMail ? row.subject : "") || row.snippet,
    detail: describeTime(row.created_at, look),
    author: { name, initials, tint, avatarUrl },
    targetSection: isMail ? "inbox" : "chats",
    targetId: resolveSearchTargetId({ ...row, item_id: row.id }),
    channelId: row.container_id ?? undefined,
    threadParentId: row.parent_item_id ?? undefined,
  };
}

function matchesNoteTitle(foldedTitle: string, term: SearchTerm): boolean {
  if (term.isPhrase) return ` ${foldedTitle} `.includes(` ${term.text} `);
  return matchesEveryTerm(foldedTitle, [term.text]);
}

/** Finds the notes with one of the words in their title. A locked note never shows. */
function findNotes(db: DatabaseSync, look: RelatedLook): Array<FoundView> {
  const notes = sqlAll<NoteRow>(
    db,
    `SELECT i.id, i.created_at, n.title, n.checklist_done, n.checklist_total,
       (SELECT inb.id FROM inbox_items inb WHERE inb.thread_id = i.thread_id LIMIT 1) AS inbox_id
     FROM notes_index n JOIN items i ON i.id = 'item-' || n.id
     JOIN accounts a ON a.id = i.account_id AND a.enabled = 1
     WHERE n.locked = 0`,
  );
  return notes.flatMap((note) => {
    const title = foldText(note.title);
    const matchCount = look.words.filter((word) => matchesNoteTitle(title, word)).length;
    if (matchCount === 0) return [];
    const detail =
      note.checklist_total === 0
        ? describeTime(note.created_at, look)
        : `${String(note.checklist_done)} of ${String(note.checklist_total)} done`;
    const view: RelatedItemView = {
      id: note.id,
      text: note.title,
      detail,
      targetSection: "inbox",
      targetId: note.inbox_id ?? note.id,
    };
    return [{ row: { ...note, match_count: matchCount }, view }];
  });
}

/**
 * Finds what the people wrote lately with one of the words in it, and notes with one in their
 * title. What has the most words goes first, then the newest. Stops early, with nothing, once
 * another look has taken its place.
 */
export function queryRelatedItems(
  db: DatabaseSync,
  look: RelatedLook,
  isSuperseded: () => boolean = () => false,
): ReadonlyArray<RelatedItemView> {
  const accounts = sqlAll<{ readonly id: string; readonly seq: number; readonly source: string }>(
    db,
    `SELECT id, seq, source FROM accounts
     WHERE enabled = 1 AND id NOT LIKE '%:detected' AND source IN ('mail', ${CHAT_SOURCES_SQL})
     ORDER BY seq`,
  );
  const messages: Array<MessageRow> = [];
  for (const account of accounts) {
    if (isSuperseded()) return [];
    messages.push(...queryMessages(db, account, look));
  }
  if (isSuperseded()) return [];
  const findPicture = readPictureUrls(db);
  const chatEmails = readChatEmails(db);
  const shownMessages = mergeFoundCopies(
    messages,
    readRepeatedChats(db),
    (row) => row.container_id,
  ).flatMap((row) => {
    const view = showMessage(row, look, findPicture, chatEmails);
    return view === undefined ? [] : [{ row, view }];
  });
  return [...shownMessages, ...findNotes(db, look)]
    .toSorted(
      (a, b) => b.row.match_count - a.row.match_count || b.row.created_at - a.row.created_at,
    )
    .slice(0, MAX_SHOWN)
    .map(({ view }) => view)
    .toSorted((a, b) => Number(a.author === undefined) - Number(b.author === undefined));
}
