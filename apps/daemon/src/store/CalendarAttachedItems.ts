import type { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import {
  CalendarAttachedItem,
  type CalendarEventView,
  type MessageEventView,
} from "@airdust/contracts";
import { isSameShownMessage } from "@airdust/shared/mailMessageId";

import { readShownFolderMessage } from "../adapters/mail/mailFolderEnvelope.ts";
import { shownMessageId, type StoredMailIdentity } from "../adapters/mail/mailIdentity.ts";
import { CHAT_SOURCES_SQL } from "./chatSourcesSql.ts";
import { moveMailMeeting } from "./MailMeetings.ts";
import { toSeriesUid } from "./meetingPayload.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";
import { readDeletedCheck } from "./SearchMailQuery.ts";
import type { StoreDb } from "./StoreDb.ts";

const MAX_ITEMS = 20;
const isAttachedItem = Schema.is(CalendarAttachedItem);

const toAttachedKey = (item: CalendarAttachedItem) =>
  [
    item.kind,
    item.source,
    item.accountId,
    item.targetSection,
    item.targetId,
    item.channelId ?? "",
    item.threadParentId ?? "",
    item.attachmentId ?? "",
  ].join("\0");

function rowKey(itemJson: string): string {
  const parsed = parseJsonSafe<unknown>(itemJson, undefined);
  return isAttachedItem(parsed) ? toAttachedKey(parsed) : itemJson;
}

interface KeptRow {
  readonly account_id: string;
  readonly item_json: string;
  readonly is_shown: number;
  /** The mail a mail or file belongs to. */
  readonly mail_id: string | null;
}

/**
 * Whether a thing kept with an event can be seen: its account is on, its chat is not hidden or left
 * and still has the file, the mail was not deleted, and the note or reminder is still there. A
 * reminder can also be known by its row in the inbox.
 */
const IS_SHOWN_SQL = `(
  kept.account_id IN (SELECT id FROM accounts WHERE enabled = 1)
  AND (json_extract(item_json, '$.source') NOT IN (${CHAT_SOURCES_SQL}) OR EXISTS (
    SELECT 1 FROM containers
    WHERE id = json_extract(item_json, '$.channelId') AND account_id = kept.account_id
      AND is_included = 1)
    AND (json_extract(item_json, '$.attachmentId') IS NULL OR EXISTS (
      SELECT 1 FROM attachments
      WHERE id = json_extract(item_json, '$.attachmentId') AND account_id = kept.account_id)))
  AND (json_extract(item_json, '$.source') NOT IN ('notes', 'reminders') OR EXISTS (
    SELECT 1 FROM items WHERE account_id = kept.account_id AND id IN (
      json_extract(item_json, '$.targetId'),
      'item-' || substr(json_extract(item_json, '$.targetId'), length('rem-') + 1))))
  AND (json_extract(item_json, '$.source') <> 'mail'
    OR json_extract(item_json, '$.targetId') NOT IN (
      SELECT id FROM inbox_items WHERE state = 'deleted'
      UNION SELECT inbox_id FROM local_triage_intent WHERE state = 'deleted')))`;

/**
 * The ids that search gives the messages of deleted conversations, also of those from before Apple
 * Mail rebuilt its index.
 */
function listDeletedMail(db: DatabaseSync): Array<string> {
  return sqlAll<StoredMailIdentity & { readonly id: string }>(
    db,
    `SELECT id, external_id, account_id, global_key, sender_email, created_at FROM items
     WHERE source = 'mail' AND thread_id IN (
       SELECT thread_id FROM inbox_items WHERE state = 'deleted' AND kind = 'mail')
     UNION ALL
     SELECT '', '', account_id, message_key ->> 0, message_key ->> 1, message_key ->> 2
     FROM mail_moved_conversations
     WHERE inbox_id IN (SELECT inbox_id FROM local_triage_intent WHERE state = 'deleted')`,
  ).map(shownMessageId);
}

/** Finds out which kept mail was deleted in Airdust, also when only Apple Mail still has it. */
function readDeletedMailCheck(db: DatabaseSync): (mailId: string) => boolean {
  const deletedIds = listDeletedMail(db);
  const isDeleted = readDeletedCheck({ db });
  return (mailId) => {
    if (deletedIds.some((deletedId) => isSameShownMessage(deletedId, mailId))) return true;
    const env = readShownFolderMessage(mailId.replace(/^mail-row-/, "folder-row-"));
    return env !== undefined && isDeleted(env);
  };
}

function listKeptRows(db: DatabaseSync, eventUid: string): Array<KeptRow> {
  const rows = sqlAll<KeptRow>(
    db,
    `SELECT account_id, item_json, ${IS_SHOWN_SQL} AS is_shown,
       CASE json_extract(item_json, '$.source')
         WHEN 'mail' THEN json_extract(item_json, '$.targetId') END AS mail_id
     FROM calendar_attached_items kept WHERE event_uid = ? ORDER BY position`,
    eventUid,
  );
  if (!rows.some((row) => row.is_shown === 1 && row.mail_id !== null)) return rows;
  const isDeletedMail = readDeletedMailCheck(db);
  return rows.map((row) =>
    row.mail_id !== null && isDeletedMail(row.mail_id) ? { ...row, is_shown: 0 } : row,
  );
}

/** Lists what was kept with an event, as far as it can still be seen elsewhere in Airdust. */
export function queryAttachedItems(
  db: DatabaseSync,
  event: Pick<CalendarEventView, "icalUid">,
): Array<CalendarAttachedItem> {
  return listKeptRows(db, toSeriesUid(event.icalUid))
    .filter((row) => row.is_shown === 1)
    .map((row) => parseJsonSafe<unknown>(row.item_json, undefined))
    .filter(isAttachedItem);
}

/** Lists the events that the messages of a conversation are kept with, the first date of each. */
export function queryMessageEvents(db: DatabaseSync, channelId: string): Array<MessageEventView> {
  const rows = sqlAll<{ readonly item_json: string; readonly event_id: string }>(
    db,
    `SELECT kept.item_json, event.id AS event_id, MIN(event.start_at)
     FROM calendar_attached_items kept
     JOIN calendar_events event ON LOWER(event.ical_uid) = kept.event_uid
     WHERE json_extract(kept.item_json, '$.kind') = 'channel'
       AND json_extract(kept.item_json, '$.channelId') = ?
     GROUP BY kept.event_uid, kept.position`,
    channelId,
  );
  return rows.flatMap(({ item_json, event_id }) => {
    const item = parseJsonSafe<unknown>(item_json, undefined);
    if (!isAttachedItem(item)) return [];
    return [{ messageId: item.targetId, saidTime: item.saidTime, eventId: event_id }];
  });
}

/**
 * Changes what is kept with an event, for every date of one that repeats. What could not be seen
 * was not on screen, so it stays. Two copies that became one event can have more than fits, and
 * that list can still be kept or made shorter.
 */
export function setAttachedItems(
  store: StoreDb,
  event: Pick<CalendarEventView, "icalUid">,
  items: ReadonlyArray<CalendarAttachedItem>,
): void {
  const uid = toSeriesUid(event.icalUid);
  store.transaction(() => {
    const kept = listKeptRows(store.db, uid);
    const hidden = kept.filter((row) => row.is_shown !== 1);
    if (items.length > Math.max(MAX_ITEMS, kept.length - hidden.length)) {
      throw new Error("An event can keep 20 things at most");
    }
    store.db.prepare(`DELETE FROM calendar_attached_items WHERE event_uid = ?`).run(uid);
    const insert = store.db.prepare(
      `INSERT INTO calendar_attached_items(event_uid, position, account_id, item_json)
       VALUES (?, ?, ?, ?)`,
    );
    const submitted = new Set(items.map(toAttachedKey));
    const keptHidden = hidden.filter((row) => !submitted.has(rowKey(row.item_json)));
    const rows = [
      ...items.map((item) => ({ account_id: item.accountId, item_json: JSON.stringify(item) })),
      ...keptHidden,
    ];
    for (const [position, row] of rows.entries()) {
      insert.run(uid, position, row.account_id, row.item_json);
    }
  });
  store.bumpRevision();
}

/** Keeps what belongs to an event with it when the event gets another id. */
export function moveAttachedItems(db: DatabaseSync, fromUid: string, toUid: string): void {
  const from = toSeriesUid(fromUid);
  const to = toSeriesUid(toUid);
  if (from === to) return;
  db.prepare(
    `UPDATE calendar_attached_items SET event_uid = ?, position = position + (
       SELECT COALESCE(MAX(position) + 1, 0) FROM calendar_attached_items WHERE event_uid = ?)
     WHERE event_uid = ?`,
  ).run(to, to, from);
}

/** Copies kept items that are currently hidden from a replaced local event onto a staged event. */
export function copyHiddenAttachedItems(
  db: DatabaseSync,
  fromEventId: string,
  toUid: string,
): void {
  const row = sqlGet<{ readonly ical_uid: string }>(
    db,
    `SELECT ical_uid FROM calendar_events WHERE id = ?`,
    fromEventId,
  );
  if (row === undefined) return;
  const from = toSeriesUid(row.ical_uid);
  const to = toSeriesUid(toUid);
  if (from === to) return;
  const hidden = listKeptRows(db, from).filter((item) => item.is_shown !== 1);
  if (hidden.length === 0) return;
  const existing = new Set(listKeptRows(db, to).map((item) => rowKey(item.item_json)));
  const missing = hidden.filter((item) => !existing.has(rowKey(item.item_json)));
  if (missing.length === 0) return;
  const start =
    sqlGet<{ readonly next: number }>(
      db,
      `SELECT COALESCE(MAX(position) + 1, 0) AS next FROM calendar_attached_items WHERE event_uid = ?`,
      to,
    )?.next ?? 0;
  const insert = db.prepare(
    `INSERT INTO calendar_attached_items(event_uid, position, account_id, item_json)
     VALUES (?, ?, ?, ?)`,
  );
  for (const [index, item] of missing.entries()) {
    insert.run(to, start + index, item.account_id, item.item_json);
  }
}

/**
 * Forgets what was kept with an event that is being deleted, unless another calendar has a copy of
 * it. A series still has its other dates, also when none of them is loaded.
 */
export function dropAttachedItems(db: DatabaseSync, eventId: string): void {
  const events = sqlAll<{ readonly id: string; readonly ical_uid: string }>(
    db,
    `SELECT id, ical_uid FROM calendar_events WHERE is_recurring = 0 OR id <> ?`,
    eventId,
  );
  const deleted = events.find(({ id }) => id === eventId);
  if (deleted === undefined) return;
  const uid = toSeriesUid(deleted.ical_uid);
  const hasCopy = events.some((event) => event !== deleted && toSeriesUid(event.ical_uid) === uid);
  if (!hasCopy) db.prepare(`DELETE FROM calendar_attached_items WHERE event_uid = ?`).run(uid);
}

/** A calendar server can give an event its own id later, and what was kept with it goes along. */
export function followNewUid(db: DatabaseSync, eventRowId: string, icalUid: string): void {
  const stored = sqlGet<{ readonly ical_uid: string; readonly account_id: string }>(
    db,
    `SELECT ical_uid, account_id FROM calendar_events WHERE id = ? AND ical_uid <> ?`,
    eventRowId,
    icalUid,
  );
  if (stored === undefined || icalUid === "") return;
  const uids = { from: stored.ical_uid, to: icalUid };
  moveAttachedItems(db, uids.from, uids.to);
  moveMailMeeting(db, stored.account_id, uids);
}
