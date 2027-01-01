import type { DatabaseSync } from "node:sqlite";

import type { CalendarEventView, MailCalendarView, MeetingView } from "@airdust/contracts";

import { sqlAll } from "../../../store/queryRows.ts";
import { findMailMeeting, type MailMeeting } from "./MailMeetings.ts";
import { isMailMeeting } from "./meetingPayload.ts";
import {
  findLastSend,
  type MeetingOutboxRow,
  queryMeeting,
  queryMeetingCalendars,
} from "./MeetingQueries.ts";

/** A mail account that can invite people. */
interface Sender {
  readonly id: string;
  readonly label: string;
  readonly address: string;
}

const normalize = (text: string) => text.trim().toLowerCase();

/** Lists the mail accounts with a known address, the one that invited people last first. */
function listSenders(db: DatabaseSync): Array<Sender> {
  return sqlAll<Sender>(
    db,
    `SELECT id, label, address FROM accounts
     WHERE source = 'mail' AND enabled = 1 AND address LIKE '%_@_%'
       AND json_extract(meta_json, '$.isAddressGuessed') IS NOT 1
     ORDER BY (SELECT max(updated_at) FROM mail_meetings WHERE mail_account_id = accounts.id) DESC, seq`,
  );
}

/**
 * Finds the mail account a calendar belongs to: macOS names a calendar after the address it signs
 * in with, or the account has one name for both.
 */
function findOwner(calendar: Sender, senders: ReadonlyArray<Sender>): Sender | undefined {
  const name = normalize(calendar.label);
  if (name === "") return undefined;
  const byName = senders.filter(({ label }) => normalize(label) === name);
  return (
    senders.find(({ address }) => normalize(address) === name) ??
    (byName.length === 1 ? byName[0] : undefined)
  );
}

/**
 * Lists the calendars whose people are invited by mail: every one that can be changed and does not
 * belong to someone who signs in to Teams.
 */
export function queryMailCalendars(
  db: DatabaseSync,
  meetingCalendars = queryMeetingCalendars(db),
): Array<MailCalendarView> {
  const withTeams = new Set(meetingCalendars.map(({ calendarAccountId }) => calendarAccountId));
  const teamsAddresses = new Set(
    sqlAll<{ readonly address: string }>(
      db,
      `SELECT address FROM accounts WHERE source = 'teams' AND enabled = 1`,
    ).map(({ address }) => normalize(address)),
  );
  const senders = listSenders(db);
  const calendars = sqlAll<Sender>(
    db,
    `SELECT id, label, address FROM accounts
     WHERE source = 'calendar' AND enabled = 1 AND json_extract(meta_json, '$.readOnly') IS NOT 1
     ORDER BY seq`,
  );
  return calendars.flatMap((calendar) => {
    const owner = findOwner(calendar, senders);
    const sender = owner ?? senders[0];
    const isTeams =
      withTeams.has(calendar.id) || teamsAddresses.has(normalize(owner?.address ?? calendar.label));
    if (sender === undefined || isTeams) return [];
    return {
      calendarAccountId: calendar.id,
      mailAccountId: sender.id,
      address: sender.address,
      choices:
        owner === undefined && senders.length > 1
          ? senders.map(({ id, address }) => ({ mailAccountId: id, address }))
          : [],
    };
  });
}

function findMailCalendar(
  db: DatabaseSync,
  calendarAccountId: string,
): MailCalendarView | undefined {
  return queryMailCalendars(db).find(
    (candidate) => candidate.calendarAccountId === calendarAccountId,
  );
}

/**
 * Finds the account that mails the people of a calendar. When several can, the person has to have
 * chosen one: it is never guessed.
 */
export function findMailSender(
  db: DatabaseSync,
  calendarAccountId: string,
  chosenId?: string,
): string | undefined {
  const calendar = findMailCalendar(db, calendarAccountId);
  if (calendar === undefined) return undefined;
  if (chosenId === undefined) {
    return calendar.choices.length === 0 ? calendar.mailAccountId : undefined;
  }
  if (calendar.choices.length === 0) {
    return calendar.mailAccountId === chosenId ? chosenId : undefined;
  }
  return calendar.choices.find(({ mailAccountId }) => mailAccountId === chosenId)?.mailAccountId;
}

/**
 * Finds who mails the people of an event: the account that did it before, or the one of its
 * calendar for an own event nobody was invited to yet. An event with people who were invited
 * elsewhere is left to where that was, and so is one that repeats.
 */
function findEventSender(
  db: DatabaseSync,
  event: CalendarEventView,
  invited: MailMeeting | undefined,
  last: MeetingOutboxRow | undefined,
): { readonly mailAccountId?: string | undefined; readonly canChange: boolean } {
  const isOwn = event.canEdit && !event.isRecurring && !event.isCancelled;
  if (!isOwn || event.isUnsent === true) return { canChange: false };
  const trackedId =
    invited?.mailAccountId ??
    (last !== undefined && isMailMeeting(last.kind) ? last.account_id : undefined);
  if (trackedId !== undefined) {
    const isEnabled = listSenders(db).some(({ id }) => id === trackedId);
    return { mailAccountId: trackedId, canChange: isEnabled };
  }
  const isAlone = event.attendees.length === 0 && (event.organizerEmail ?? "") === "";
  const senderId = isAlone ? findMailCalendar(db, event.accountId)?.mailAccountId : undefined;
  return { mailAccountId: senderId, canChange: senderId !== undefined };
}

/** What can be done with an event for the people in it, through Teams or by mail. */
export function queryAnyMeeting(db: DatabaseSync, event: CalendarEventView): MeetingView {
  const meeting = queryMeeting(db, event);
  const invited = findMailMeeting(db, event);
  const last = findLastSend(db, event.id, event);
  const isTrackedByMail = invited !== undefined || (last !== undefined && isMailMeeting(last.kind));
  if (!isTrackedByMail && meeting.teamsAccountId !== undefined) return meeting;
  const sender = findEventSender(db, event, invited, last);
  return {
    ...meeting,
    teamsAccountId: isTrackedByMail ? undefined : meeting.teamsAccountId,
    canAnswer: isTrackedByMail ? false : meeting.canAnswer,
    isAnswerForSeries: isTrackedByMail ? false : meeting.isAnswerForSeries,
    mailAccountId: sender.mailAccountId,
    canChange: sender.canChange,
  };
}
