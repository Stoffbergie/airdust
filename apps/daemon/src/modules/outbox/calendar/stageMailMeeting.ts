import type {
  CalendarEventView,
  MeetingCancelInput,
  MeetingChangeInput,
  MeetingPerson,
  NewMeetingInput,
} from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";
import { replaceNotes } from "@airdust/shared/calendar/calendarLinks";
import { isValidEmailAddress } from "@airdust/shared/mail/mailAddresses";

import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { copyHiddenAttachedItems } from "../../calendar/store/CalendarAttachedItems.ts";
import { findMailSender, queryAnyMeeting } from "../../calendar/store/MailMeetingQueries.ts";
import { findMailMeeting } from "../../calendar/store/MailMeetings.ts";
import {
  isMailMeeting,
  MAIL_MEETING_KINDS,
  NEW_MEETING_PREFIX,
} from "../../calendar/store/meetingPayload.ts";
import { findLastSend } from "../../calendar/store/MeetingQueries.ts";
import {
  describeTarget,
  findQueuedMeeting,
  keepDifferences,
  queue,
  type QueuedMeeting,
  replacePendingLocalCreate,
  reuseQueuedMeeting,
} from "../../calendar/store/meetingQueue.ts";

/** What takes the place of anything that did not go out for the same event. */
const REPLACED_KINDS = [
  MAIL_MEETING_KINDS.create,
  MAIL_MEETING_KINDS.change,
  MAIL_MEETING_KINDS.cancel,
];

function readAddress(store: StoreDb, accountId: string): string {
  const account = sqlGet<{ readonly address: string }>(
    store.db,
    `SELECT address FROM accounts WHERE id = ?`,
    accountId,
  );
  return account?.address.trim() ?? "";
}

/** Keeps everyone once, without the sender. A room of a mail calendar is only a place. */
function listGuests(
  people: ReadonlyArray<MeetingPerson>,
  senderAddress: string,
): Array<MeetingPerson> {
  const guests = new Map<string, MeetingPerson>();
  for (const { name, email, isRoom } of people) {
    const address = email.trim();
    if (isRoom === true || address.toLowerCase() === senderAddress.toLowerCase()) continue;
    if (!isValidEmailAddress(address))
      throw new KnownFailure(`"${address}" is not an email address`);
    guests.set(address.toLowerCase(), { name: name.trim(), email: address });
  }
  return [...guests.values()];
}

/** One id for each mail, so that Sent can tell whether it went out. */
function makeMessageId(sendId: string, senderAddress: string): string {
  const domain = senderAddress.split("@")[1] ?? "airdust.local";
  return `<airdust-meeting-${sendId.replace(/[^\w-]/g, "")}@${domain}>`;
}

/** Queues a new event for a calendar without Teams, with a mail to the people in it. */
export function stageNewMailMeeting(store: StoreDb, input: NewMeetingInput): QueuedMeeting {
  const senderId = findMailSender(store.db, input.calendarAccountId, input.mailAccountId);
  if (senderId === undefined) throw new KnownFailure("Choose a mail account to invite people with");
  if (input.withCall) throw new KnownFailure("This calendar cannot make a Teams call");
  if (input.repeats !== undefined) {
    throw new KnownFailure("Airdust can’t invite people to a repeating event yet");
  }
  const title = input.title.trim();
  if (title === "") throw new KnownFailure("Give the event a title");
  if (!(input.endAt > input.startAt))
    throw new KnownFailure("The event has to end after it starts");
  const senderAddress = readAddress(store, senderId);
  const people = listGuests(input.people, senderAddress);
  if (people.length === 0) throw new KnownFailure("Add someone to invite");
  const eventId = `${NEW_MEETING_PREFIX}${input.sendId}`;
  const payload = {
    target: { eventId },
    meeting: { ...input, title, people },
    messageId: makeMessageId(input.sendId, senderAddress),
  };
  const queued = reuseQueuedMeeting(store, input.sendId, payload);
  if (queued !== undefined) return queued;
  return store.transaction(() => {
    if (input.replacesEventId?.startsWith("ev-local-")) {
      replacePendingLocalCreate(store, input.replacesEventId);
      const local = sqlGet<{ readonly id: string }>(
        store.db,
        `SELECT id FROM calendar_events WHERE id = ?`,
        input.replacesEventId,
      );
      if (local === undefined) {
        throw new KnownFailure("This event was already saved. Reopen it to change it.");
      }
      copyHiddenAttachedItems(store.db, input.replacesEventId, eventId);
    }
    return queue(store, {
      sendId: input.sendId,
      senderId,
      kind: MAIL_MEETING_KINDS.create,
      replaces: REPLACED_KINDS,
      summary: `Invite to ${title}`,
      eventId,
      payload,
    });
  });
}

function requireSender(store: StoreDb, event: CalendarEventView): string {
  const { mailAccountId, canChange } = queryAnyMeeting(store.db, event);
  if (mailAccountId === undefined)
    throw new KnownFailure("Only the organiser can change this meeting");
  if (!canChange) throw new KnownFailure("The chosen mail account is no longer available");
  const last = findLastSend(store.db, event.id, event);
  const isBusy = last?.state === "pending_undo" || last?.state === "dispatching";
  if (isBusy) throw new KnownFailure("The last change is still being sent");
  if (last?.state === "uncertain") {
    throw new KnownFailure("The last change was sent a moment ago. Try again in a minute");
  }
  return mailAccountId;
}

const listShownGuests = (event: CalendarEventView) =>
  event.attendees.filter(({ role }) => role === undefined);

function resolveChangeSender(
  store: StoreDb,
  event: CalendarEventView,
  chosenId: string | undefined,
): string {
  const known = requireSender(store, event);
  const last = findLastSend(store.db, event.id, event);
  const hadMailAttempt =
    findMailMeeting(store.db, event) !== undefined ||
    (last !== undefined && isMailMeeting(last.kind));
  const isFirstInvite = listShownGuests(event).length === 0 && !hadMailAttempt;
  if (!isFirstInvite) {
    if (chosenId !== undefined && chosenId !== known)
      throw new KnownFailure("The chosen mail account is no longer available");
    return known;
  }
  const chosen = findMailSender(store.db, event.accountId, chosenId);
  if (chosen === undefined) {
    throw new KnownFailure("Choose a mail account to invite people with");
  }
  return chosen;
}

/** Queues a change to an own event. The people in it get a mail when it matters to them. */
export function stageMailMeetingChange(
  store: StoreDb,
  event: CalendarEventView,
  input: MeetingChangeInput,
): QueuedMeeting {
  const queued = findQueuedMeeting(store, input.sendId);
  if (queued !== undefined) return queued;
  const { mailAccountId: chosenId, ...asked } = input;
  const title = asked.title?.trim();
  if (title === "") throw new KnownFailure("Give the event a title");
  const senderId = resolveChangeSender(store, event, chosenId);
  if (!((asked.endAt ?? event.endAt) > (asked.startAt ?? event.startAt))) {
    throw new KnownFailure("The event has to end after it starts");
  }
  const senderAddress = readAddress(store, senderId);
  const people = listGuests(asked.people ?? listShownGuests(event), senderAddress);
  const description =
    asked.description === undefined
      ? undefined
      : replaceNotes(event.description, asked.description);
  const change = {
    ...asked,
    title,
    description,
    ...(asked.people !== undefined && { people }),
  };
  return queue(store, {
    sendId: input.sendId,
    senderId,
    kind: MAIL_MEETING_KINDS.change,
    replaces: REPLACED_KINDS,
    summary: `Change ${title ?? event.title}`,
    eventId: event.id,
    payload: {
      target: describeTarget(event),
      change: keepDifferences(event, change),
      people,
      messageId: makeMessageId(input.sendId, senderAddress),
    },
  });
}

/** Queues calling an own event off. It leaves the calendar once the people in it were told. */
export function stageMailMeetingCancel(
  store: StoreDb,
  event: CalendarEventView,
  input: MeetingCancelInput,
): QueuedMeeting {
  const queued = findQueuedMeeting(store, input.sendId);
  if (queued !== undefined) return queued;
  const senderId = requireSender(store, event);
  return queue(store, {
    sendId: input.sendId,
    senderId,
    kind: MAIL_MEETING_KINDS.cancel,
    replaces: REPLACED_KINDS,
    summary: `Cancel ${event.title}`,
    eventId: event.id,
    payload: {
      target: describeTarget(event),
      comment: input.comment?.trim() ?? "",
      messageId: makeMessageId(input.sendId, readAddress(store, senderId)),
    },
  });
}
