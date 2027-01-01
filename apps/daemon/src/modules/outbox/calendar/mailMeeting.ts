// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";

import * as Schema from "effect/Schema";

import type { MeetingPerson } from "@airdust/contracts";
import { readPlainText } from "@airdust/shared/writing/writtenText";

import type { StoreDb } from "../../../store/StoreDb.ts";
import { findStoredEvent } from "../../calendar/store/CalendarQueries.ts";
import { toPlainDescription } from "../../calendar/store/eventDescription.ts";
import { findMailMeeting, isAmong, type MailMeeting } from "../../calendar/store/MailMeetings.ts";
import {
  CancelPayload,
  ChangePayload,
  CreatePayload,
  MAIL_MEETING_KINDS,
  type MeetingContent,
  MeetingMail,
  type MeetingTarget,
  toSeriesUid,
} from "../../calendar/store/meetingPayload.ts";
import { rememberInRow } from "../../calendar/store/meetingQueue.ts";
import type {
  ClaimedOutboxRow,
  NormalizedMailPayload,
  OutboxDeliveryOutcome,
} from "../outboxPolicy.ts";
import { writeCalendarInvite } from "./calendarInvite.ts";
import { describeCalendarError, refuse } from "./calendarOutcome.ts";
import { describeMeetingMail } from "./mailMeetingText.ts";
import { makeEvent, type MeetingCalendar } from "./makeCalendarEvent.ts";

/** What comes next for a meeting: a mail to send, or how it ended without one. */
type NextStep = { readonly mail: MeetingMail } | OutboxDeliveryOutcome;

const isCreate = Schema.is(CreatePayload);
const isChange = Schema.is(ChangePayload);
const isCancel = Schema.is(CancelPayload);
const isMail = Schema.is(MeetingMail);

/** The same event always gets the same id, so that nobody ever sees it twice. */
function makeInviteUid(calendarAccountId: string, eventUid: string): string {
  const mark = NodeCrypto.createHash("sha256").update(`${calendarAccountId} ${eventUid}`);
  return `${mark.digest("hex").slice(0, 32)}@airdust.stoff.dev`;
}

/** The event as the calendar has it now, which is what people are told. */
function readContent(store: StoreDb, eventId: string): MeetingContent | undefined {
  const event = findStoredEvent(store.db, eventId);
  if (event === undefined) return undefined;
  return {
    title: event.title,
    startAt: event.start_at,
    endAt: event.end_at,
    isAllDay: event.is_all_day === 1,
    locationName: event.location_name ?? "",
    description: toPlainDescription(event.description),
  };
}

/** Makes the event first. When nobody can tell whether that worked, nothing is sent. */
async function prepareCreate(
  store: StoreDb,
  row: ClaimedOutboxRow,
  calendar: MeetingCalendar,
): Promise<NextStep> {
  if (!isCreate(row.payload)) return refuse("refused");
  const { meeting } = row.payload;
  const event = await makeEvent(store, row, { payload: row.payload, calendar });
  if ("status" in event) return event;
  const { made, eventId } = event;
  const { title, startAt, endAt, isAllDay, locationName, description } = meeting;
  const eventUid = toSeriesUid(made.icalUid || eventId);
  return {
    mail: {
      method: "REQUEST",
      inviteUid: makeInviteUid(meeting.calendarAccountId, eventUid),
      eventUid,
      calendarAccountId: meeting.calendarAccountId,
      sequence: 0,
      timeSequence: 0,
      to: meeting.people.map(({ email }) => email),
      people: meeting.people,
      removed: [],
      content: readContent(store, eventId) ?? {
        title,
        startAt,
        endAt,
        isAllDay,
        locationName,
        description,
      },
      comment: "",
      isFirst: true,
    },
  };
}

function findTold(store: StoreDb, target: MeetingTarget): MailMeeting | undefined {
  const event = findStoredEvent(store.db, target.eventId);
  return findMailMeeting(store.db, {
    accountId: target.calendarAccountId ?? "",
    icalUid: event?.ical_uid ?? target.seriesUid ?? target.icalUid,
  });
}

/** Saves what the calendar shows. Trying that again does no harm. */
async function saveChange(
  store: StoreDb,
  row: ClaimedOutboxRow,
  calendar: MeetingCalendar,
): Promise<{ readonly eventId: string } | OutboxDeliveryOutcome> {
  if (!isChange(row.payload)) return refuse("refused");
  const { target, change, isSaved = false } = row.payload;
  const { title, startAt, endAt, isAllDay, locationName, description, reminderMinutes } = change;
  const fields = { title, startAt, endAt, isAllDay, locationName, description, reminderMinutes };
  const hasFields = Object.values(fields).some((value) => value !== undefined);
  if (isSaved || !hasFields) return { eventId: target.eventId };
  try {
    const saved = await calendar.save({ id: target.eventId, ...fields });
    if (saved.eventId === undefined) return { status: "uncertain", reason: "error:calendar" };
    rememberInRow(store, row.id, "isSaved", true);
    rememberInRow(store, row.id, "target.eventId", saved.eventId);
    return { eventId: saved.eventId };
  } catch (error) {
    return describeCalendarError(error);
  }
}

const toPeople = (people: ReadonlyArray<MeetingPerson>): Array<MeetingPerson> =>
  people.map(({ name, email }) => ({ name, email }));

const isSameTime = (before: MeetingContent | undefined, now: MeetingContent) =>
  before?.startAt === now.startAt && before.endAt === now.endAt && before.isAllDay === now.isAllDay;

/** Tells everybody about news, and otherwise only the people who are new. */
async function prepareChange(
  store: StoreDb,
  row: ClaimedOutboxRow,
  calendar: MeetingCalendar,
): Promise<NextStep> {
  if (!isChange(row.payload)) return refuse("refused");
  const { payload } = row;
  const saved = await saveChange(store, row, calendar);
  if ("status" in saved) return saved;
  const { eventId } = saved;
  const target = { ...payload.target, eventId };
  const event = findStoredEvent(store.db, eventId);
  const content = readContent(store, eventId);
  if (event === undefined || content === undefined) return refuse("not_found");
  const calendarAccountId = target.calendarAccountId ?? "";
  const eventUid = toSeriesUid(event.ical_uid);
  const told = findTold(store, target) ?? {
    inviteUid: makeInviteUid(calendarAccountId, eventUid),
    sequence: -1,
    timeSequence: -1,
    guests: [],
    content: undefined,
  };
  const people = toPeople(payload.people ?? told.guests);
  const isNews = JSON.stringify(told.content) !== JSON.stringify(content);
  const added = people.filter((person) => !isAmong(told.guests, person));
  const sequence = told.sequence + 1;
  return {
    mail: {
      method: "REQUEST",
      inviteUid: told.inviteUid,
      eventUid,
      calendarAccountId,
      sequence,
      timeSequence: isSameTime(told.content, content) ? told.timeSequence : sequence,
      to: (isNews ? people : added).map(({ email }) => email),
      people,
      removed: toPeople(told.guests.filter((guest) => !isAmong(people, guest))),
      content,
      comment: "",
      isFirst: added.length === people.length || !isNews,
    },
  };
}

function prepareCancel(store: StoreDb, row: ClaimedOutboxRow): NextStep {
  if (!isCancel(row.payload)) return refuse("refused");
  const { target, comment } = row.payload;
  const told = findTold(store, target);
  if (told === undefined || told.guests.length === 0) {
    return { status: "confirmed", providerRef: "calendar" };
  }
  const sequence = told.sequence + 1;
  return {
    mail: {
      method: "CANCEL",
      inviteUid: told.inviteUid,
      eventUid: told.eventUid,
      calendarAccountId: told.calendarAccountId,
      sequence,
      timeSequence: sequence,
      to: told.guests.map(({ email }) => email),
      people: toPeople(told.guests),
      removed: [],
      content: readContent(store, target.eventId) ?? told.content,
      comment,
      isFirst: false,
    },
  };
}

function prepareNext(
  store: StoreDb,
  row: ClaimedOutboxRow,
  calendar: MeetingCalendar,
): Promise<NextStep> | NextStep {
  if (row.kind === MAIL_MEETING_KINDS.create) return prepareCreate(store, row, calendar);
  if (row.kind === MAIL_MEETING_KINDS.change) return prepareChange(store, row, calendar);
  if (row.kind === MAIL_MEETING_KINDS.cancel) return prepareCancel(store, row);
  const { mail } = row.payload;
  return isMail(mail) ? { mail } : refuse("refused");
}

function buildRequest(row: ClaimedOutboxRow, mail: MeetingMail): NormalizedMailPayload {
  const { subject, body } = describeMeetingMail(mail);
  const { method, inviteUid, sequence, people, content } = mail;
  return {
    outboxId: row.id,
    from: row.accountAddress.trim(),
    to: mail.to,
    subject,
    bodyText: body,
    written: readPlainText(body),
    messageId: String(row.payload["messageId"]),
    calendar: {
      method,
      text: writeCalendarInvite(
        { method, uid: inviteUid, sequence, organizer: row.accountAddress.trim(), people, content },
        Date.now(),
      ),
    },
  };
}

/**
 * Changes the calendar first, so that nobody is mailed about something that is not there, and then
 * writes the mail for the people in the event. Trying again never makes a second event.
 */
export async function prepareMeetingMail(
  store: StoreDb,
  row: ClaimedOutboxRow,
  calendar: MeetingCalendar | undefined,
): Promise<{ readonly request: NormalizedMailPayload } | OutboxDeliveryOutcome> {
  if (!store.safety.allowCalendarChanges) return refuse("calendar_changes_off");
  if (calendar === undefined) return refuse("calendar");
  const next = await prepareNext(store, row, calendar);
  if ("status" in next) return next;
  rememberInRow(store, row.id, "mail", next.mail);
  if (next.mail.to.length === 0) return { status: "confirmed", providerRef: "calendar" };
  return { request: buildRequest(row, next.mail) };
}
