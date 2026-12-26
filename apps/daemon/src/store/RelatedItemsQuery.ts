import type { DatabaseSync } from "node:sqlite";

import type { CalendarAttendeeView, RelatedItemView } from "@airdust/contracts";
import { packEventRowid, toPartitionTableName } from "@airdust/shared/accountKey";
import { formatClock, formatDayLabel } from "@airdust/shared/inboxTime";

import type { StoredMailIdentity } from "../adapters/mail/mailIdentity.ts";
import { type ChatSenderRow, findSenderAvatarUrl } from "./chatAvatars.ts";
import { type FindPictureUrl, readPictureUrls } from "./personPictures.ts";
import { DAY_MS, sqlAll } from "./queryRows.ts";
import { mergeFoundCopies, readRepeatedChats } from "./repeatedChats.ts";
import { buildVisibleItemCondition, resolveSearchTargetId } from "./SearchEntityQueries.ts";
import { buildFtsExpression, foldText, matchesEveryTerm } from "./searchText.ts";

const MAX_SHOWN = 3;
const RECENT_MS = 30 * DAY_MS;
const INVITE_MAIL_RE =
  /^(?:accepted|cancell?ed|declined|invitation|new time proposed|tentative|updated invitation)\b/i;

/** What to look for before a meeting: words of its title, and the others who are in it. */
export interface RelatedLook {
  readonly words: ReadonlyArray<string>;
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

function describeTime(ts: number, { nowMs, useUtc }: RelatedLook): string {
  const day = formatDayLabel(ts, nowMs, useUtc);
  return day === "Today" ? formatClock(ts, useUtc) : day;
}

/** Reads what the people wrote lately in one account with at least one of the words in it. */
function queryMessages(
  db: DatabaseSync,
  account: { readonly id: string; readonly seq: number },
  { words, people, nowMs }: RelatedLook,
): Array<MessageRow> {
  const table = toPartitionTableName("body", account.seq);
  const since = nowMs - RECENT_MS;
  const hasWord = `(i.rowid IN (SELECT rowid FROM ${table} WHERE ${table} MATCH ? AND rowid >= ?))`;
  return sqlAll<MessageRow>(
    db,
    `SELECT * FROM (
       SELECT i.id, i.account_id, i.source, i.external_id, i.global_key, i.container_id,
         i.parent_item_id, i.sender_name, i.sender_email, i.sender_subject_id, i.sender_avatar_url,
         i.subject, i.snippet, i.created_at, 0 AS is_self,
         (SELECT inb.id FROM inbox_items inb WHERE inb.thread_id = i.thread_id LIMIT 1) AS inbox_id,
         ${words.map(() => hasWord).join(" + ")} AS match_count
       FROM items i
       WHERE i.account_id = ? AND i.created_at > ? AND i.source IN ('mail', 'teams', 'slack')
         AND (i.flags_mask & 8) = 0
         AND (lower(i.sender_email) IN (SELECT value FROM json_each(?))
           OR i.sender_name IN (SELECT value FROM json_each(?)))
         AND ${buildVisibleItemCondition("i")}
     ) WHERE match_count > 0`,
    ...words.flatMap((word) => [
      buildFtsExpression([{ text: word, isPhrase: false }]),
      packEventRowid(since, 0),
    ]),
    account.id,
    since,
    JSON.stringify(people.map(({ email }) => email.toLowerCase()).filter((email) => email !== "")),
    JSON.stringify(people.map(({ name }) => name)),
  );
}

/** Finds who wrote a message. A name alone only counts when one side has no address. */
function findWriter(
  row: MessageRow,
  people: ReadonlyArray<CalendarAttendeeView>,
): CalendarAttendeeView | undefined {
  const address = row.sender_email.toLowerCase();
  const byAddress = people.find(({ email }) => email !== "" && email.toLowerCase() === address);
  if (byAddress !== undefined) return byAddress;
  return people.find(
    ({ name, email }) => name === row.sender_name && (email === "" || address === ""),
  );
}

function showMessage(
  row: MessageRow,
  look: RelatedLook,
  findPicture: FindPictureUrl,
): RelatedItemView | undefined {
  const isMail = row.source === "mail";
  if (isMail && INVITE_MAIL_RE.test(row.subject)) return undefined;
  const writer = findWriter(row, look.people);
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
    const matchCount = look.words.filter((word) => matchesEveryTerm(title, [word])).length;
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
  const accounts = sqlAll<{ readonly id: string; readonly seq: number }>(
    db,
    `SELECT id, seq FROM accounts
     WHERE enabled = 1 AND source IN ('mail', 'teams', 'slack') ORDER BY seq`,
  );
  const messages: Array<MessageRow> = [];
  for (const account of accounts) {
    if (isSuperseded()) return [];
    messages.push(...queryMessages(db, account, look));
  }
  if (isSuperseded()) return [];
  const findPicture = readPictureUrls(db);
  const shownMessages = mergeFoundCopies(
    messages,
    readRepeatedChats(db),
    (row) => row.container_id,
  ).flatMap((row) => {
    const view = showMessage(row, look, findPicture);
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
