// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import { type CalendarEventView, MeetingAnswer, MeetingPerson } from "@airdust/contracts";

import { parseJsonSafe, sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { CalendarReply } from "../../calendarApp.ts";
import { MeetingContent, toSeriesUid } from "./meetingPayload.ts";

/** Someone who was invited by mail, with the last answer that came back. */
const MailGuest = Schema.Struct({
  ...MeetingPerson.fields,
  answer: Schema.optional(MeetingAnswer),
  answeredAt: Schema.optional(Schema.Number),
  invitedSequence: Schema.optional(Schema.Number),
});
export type MailGuest = typeof MailGuest.Type;

/** Whether someone is one of these people, by address. */
export const isAmong = (people: ReadonlyArray<MeetingPerson>, { email }: MeetingPerson) =>
  people.some((person) => person.email.toLowerCase() === email.toLowerCase());

const isGuestList = Schema.is(Schema.Array(MailGuest));
const isContent = Schema.is(MeetingContent);

/** What the people of an event were told by mail, and by which account. */
export interface MailMeeting {
  /** The id mail apps know the event by. The calendar has one of its own. */
  readonly inviteUid: string;
  readonly eventUid: string;
  readonly calendarAccountId: string;
  readonly mailAccountId: string;
  readonly sequence: number;
  /** The version in which it last got another time. An answer to an older one says nothing. */
  readonly timeSequence: number;
  readonly guests: ReadonlyArray<MailGuest>;
  readonly content: MeetingContent;
}

interface MailMeetingRow {
  readonly invite_uid: string;
  readonly event_uid: string;
  readonly calendar_account_id: string;
  readonly mail_account_id: string;
  readonly sequence: number;
  readonly time_sequence: number;
  readonly people_json: string;
  readonly content_json: string;
}

function toMailMeeting(row: MailMeetingRow): MailMeeting | undefined {
  const guests = parseJsonSafe<unknown>(row.people_json, undefined);
  const content = parseJsonSafe<unknown>(row.content_json, undefined);
  if (!isGuestList(guests) || !isContent(content)) return undefined;
  return {
    inviteUid: row.invite_uid,
    eventUid: row.event_uid,
    calendarAccountId: row.calendar_account_id,
    mailAccountId: row.mail_account_id,
    sequence: row.sequence,
    timeSequence: row.time_sequence,
    guests,
    content,
  };
}

/** Every event whose people were invited by mail, by its calendar and the id it has there. */
export function loadMailMeetings(db: DatabaseSync): ReadonlyMap<string, MailMeeting> {
  const meetings = sqlAll<MailMeetingRow>(db, `SELECT * FROM mail_meetings`).flatMap(
    (row) => toMailMeeting(row) ?? [],
  );
  return new Map(
    meetings.map((meeting) => [`${meeting.calendarAccountId} ${meeting.eventUid}`, meeting]),
  );
}

export function findMailMeeting(
  db: DatabaseSync,
  event: Pick<CalendarEventView, "accountId" | "icalUid">,
): MailMeeting | undefined {
  const row = sqlGet<MailMeetingRow>(
    db,
    `SELECT * FROM mail_meetings WHERE calendar_account_id = ? AND event_uid = ?`,
    event.accountId,
    toSeriesUid(event.icalUid),
  );
  return row && toMailMeeting(row);
}

export function saveMailMeeting(db: DatabaseSync, meeting: MailMeeting): void {
  db.prepare(
    `INSERT OR REPLACE INTO mail_meetings(invite_uid, event_uid, calendar_account_id,
       mail_account_id, sequence, time_sequence, people_json, content_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    meeting.inviteUid,
    meeting.eventUid,
    meeting.calendarAccountId,
    meeting.mailAccountId,
    meeting.sequence,
    meeting.timeSequence,
    JSON.stringify(meeting.guests),
    JSON.stringify(meeting.content),
    Date.now(),
  );
}

export function forgetMailMeeting(db: DatabaseSync, inviteUid: string): void {
  db.prepare(`DELETE FROM mail_meetings WHERE invite_uid = ?`).run(inviteUid);
}

/** A calendar server can give an event its own id later, and its people go along. */
export function moveMailMeeting(
  db: DatabaseSync,
  calendarAccountId: string,
  uids: { readonly from: string; readonly to: string },
): void {
  db.prepare(
    `UPDATE OR IGNORE mail_meetings SET event_uid = ?
     WHERE calendar_account_id = ? AND event_uid = ?`,
  ).run(toSeriesUid(uids.to), calendarAccountId, toSeriesUid(uids.from));
}

/**
 * Keeps what someone answered by mail. It only counts from the address that was invited, in the
 * account that invited them, and when it is about the time the event has now.
 */
export function keepMailReply(
  store: StoreDb,
  mail: { readonly accountId: string; readonly senderEmail: string; readonly receivedAt: number },
  reply: CalendarReply,
): boolean {
  if (mail.senderEmail.trim().toLowerCase() !== reply.email) return false;
  const row = sqlGet<MailMeetingRow>(
    store.db,
    `SELECT * FROM mail_meetings WHERE invite_uid = ? AND mail_account_id = ?`,
    reply.inviteUid,
    mail.accountId,
  );
  const meeting = row && toMailMeeting(row);
  if (meeting === undefined) return false;
  const replySequence = reply.sequence ?? 0;
  const answeredAt = reply.answeredAt ?? mail.receivedAt;
  const isAnswering = ({ email, answeredAt: before = 0, invitedSequence = 0 }: MailGuest) =>
    email.toLowerCase() === reply.email &&
    replySequence >= Math.max(meeting.timeSequence, invitedSequence) &&
    answeredAt > before;
  if (!meeting.guests.some(isAnswering)) return false;
  const guests = meeting.guests.map((guest) =>
    isAnswering(guest) ? { ...guest, answer: reply.answer, answeredAt } : guest,
  );
  saveMailMeeting(store.db, { ...meeting, guests });
  store.bumpRevision();
  return true;
}
