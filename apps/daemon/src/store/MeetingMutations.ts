import type { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import type {
  CalendarEventView,
  MeetingAnswer,
  MeetingAnswerInput,
  MeetingCancelInput,
  MeetingChangeInput,
  NewMeetingInput,
} from "@airdust/contracts";

import { copyHiddenAttachedItems } from "./CalendarAttachedItems.ts";
import {
  AnswerPayload,
  isMove,
  MEETING_KINDS,
  type MeetingTarget,
  NEW_MEETING_PREFIX,
  toSeriesUid,
} from "./meetingPayload.ts";
import {
  findLastSend,
  queryMeeting,
  queryMeetingCalendars,
  readCalendarAddress,
} from "./MeetingQueries.ts";
import {
  findQueuedMeeting,
  type QueuedMeeting,
  queueMeetingAction,
  replacePendingLocalCreate,
  requireMeetingSwitches,
  reuseQueuedMeeting,
} from "./meetingQueue.ts";
import { parseJsonSafe, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

export { findQueuedMeeting, type QueuedMeeting, requireMeetingSwitches };

const isAnswerPayload = Schema.is(AnswerPayload);

function describeTarget(db: DatabaseSync, event: CalendarEventView): MeetingTarget {
  return {
    eventId: event.id,
    calendarAccountId: event.accountId,
    icalUid: [event.id, event.providerEventId].includes(event.icalUid) ? "" : event.icalUid,
    seriesUid: toSeriesUid(event.icalUid),
    title: event.title,
    startAt: event.startAt,
    endAt: event.endAt,
    isAllDay: event.isAllDay,
    isRecurring: event.isRecurring,
    organizerEmail: event.organizerEmail || readCalendarAddress(db, event) || "",
    joinUrl: event.joinUrl,
    changedAt: event.changedAt ?? null,
    rsvpStatus: event.rsvpStatus,
  };
}

const ANSWER_SUMMARIES = {
  accepted: "Going to",
  maybe: "Maybe going to",
  declined: "Not going to",
} as const;

/** Finds the same answer when it is being sent right now, or when it still stands. */
function findSameAnswer(
  store: StoreDb,
  event: CalendarEventView,
  answer: MeetingAnswer,
): QueuedMeeting | undefined {
  const last = findLastSend(store.db, event.id);
  const payload = parseJsonSafe<unknown>(last?.payload_json ?? "", undefined);
  if (last === undefined || !isAnswerPayload(payload) || payload.answer !== answer)
    return undefined;
  const stillCounts =
    last.state === "dispatching" || (last.state === "confirmed" && event.rsvpStatus === answer);
  return stillCounts ? { outboxId: last.id, state: last.state } : undefined;
}

function readProposal(input: MeetingAnswerInput): AnswerPayload["proposed"] {
  const { proposedStartAt: startAt, proposedEndAt: endAt, answer } = input;
  if (startAt === undefined && endAt === undefined) return undefined;
  if (startAt === undefined || endAt === undefined) {
    throw new Error("A new time needs a start and an end");
  }
  if (!(endAt > startAt)) throw new Error("The new time has to end after it starts");
  if (answer === "accepted") throw new Error("A new time goes with maybe or no");
  return { startAt, endAt };
}

/** Queues an answer to an invite. It takes the place of an earlier one that did not go out. */
export function stageMeetingAnswer(
  store: StoreDb,
  event: CalendarEventView,
  input: MeetingAnswerInput,
): QueuedMeeting {
  const queued = findQueuedMeeting(store, input.sendId);
  if (queued !== undefined) return queued;
  const { teamsAccountId, canAnswer, isAnswerForSeries } = queryMeeting(store.db, event);
  if (teamsAccountId === undefined || !canAnswer) throw new Error("Answer this invite in Calendar");
  const { answer, comment = "" } = input;
  const proposed = readProposal(input);
  const isPlain = proposed === undefined && comment.trim() === "";
  const same = isPlain ? findSameAnswer(store, event, answer) : undefined;
  if (same !== undefined) return same;
  return queueMeetingAction(store, {
    sendId: input.sendId,
    teamsAccountId,
    kind: MEETING_KINDS.answer,
    summary: `${ANSWER_SUMMARIES[answer]} ${event.title}`,
    eventId: event.id,
    payload: {
      target: describeTarget(store.db, event),
      answer,
      comment: comment.trim(),
      isForSeries: isAnswerForSeries && proposed === undefined,
      proposed,
    },
  });
}

/** Queues a new meeting for the calendar of the Teams account behind the chosen calendar. */
export function stageNewMeeting(store: StoreDb, input: NewMeetingInput): QueuedMeeting {
  const title = input.title.trim();
  const eventId = `${NEW_MEETING_PREFIX}${input.sendId}`;
  const payload = { target: { eventId }, meeting: { ...input, title } };
  const queued = reuseQueuedMeeting(store, input.sendId, payload);
  if (queued !== undefined) return queued;
  const calendar = queryMeetingCalendars(store.db).find(
    ({ calendarAccountId }) => calendarAccountId === input.calendarAccountId,
  );
  if (calendar === undefined) throw new Error("This calendar does not belong to a Teams account");
  if (title === "") throw new Error("Give the event a title");
  if (!(input.endAt > input.startAt)) throw new Error("The event has to end after it starts");
  return store.transaction(() => {
    if (input.replacesEventId?.startsWith("ev-local-")) {
      replacePendingLocalCreate(store, input.replacesEventId);
      const local = sqlGet<{ readonly id: string }>(
        store.db,
        `SELECT id FROM calendar_events WHERE id = ?`,
        input.replacesEventId,
      );
      if (local === undefined) {
        throw new Error("This event was already saved. Reopen it to change it.");
      }
      copyHiddenAttachedItems(store.db, input.replacesEventId, eventId);
    }
    return queueMeetingAction(store, {
      sendId: input.sendId,
      teamsAccountId: calendar.teamsAccountId,
      kind: MEETING_KINDS.create,
      summary: `Invite to ${title}`,
      eventId,
      payload,
    });
  });
}

function requireOwnMeeting(
  store: StoreDb,
  event: CalendarEventView,
  replacingSendId?: string,
): string {
  const { teamsAccountId, canChange } = queryMeeting(store.db, event);
  if (teamsAccountId === undefined || !canChange) {
    throw new Error("Only the organiser can change this meeting");
  }
  const last = findLastSend(store.db, event.id);
  const isOwnRetry =
    replacingSendId !== undefined &&
    last?.state === "pending_undo" &&
    findQueuedMeeting(store, replacingSendId)?.outboxId === last.id;
  const isBusy = (!isOwnRetry && last?.state === "pending_undo") || last?.state === "dispatching";
  if (isBusy) throw new Error("The last change is still being sent");
  if (last?.state === "uncertain" && isMove(parseJsonSafe(last.payload_json, undefined))) {
    throw new Error("Airdust cannot tell yet whether Teams moved this. Look in Teams first.");
  }
  return teamsAccountId;
}

const describePeople = (
  people: ReadonlyArray<{ readonly email: string; readonly isRoom?: boolean | undefined }>,
) =>
  people
    .map(({ email, isRoom }) => `${email.toLowerCase()}:${isRoom === true ? "room" : "person"}`)
    .toSorted()
    .join();

/** Leaves out everything that already is as asked. Turning all day on or off needs both times. */
function keepDifferences(event: CalendarEventView, change: MeetingChangeInput) {
  const isAllDayChange = change.isAllDay !== undefined && change.isAllDay !== event.isAllDay;
  const asked = new Set(change.people?.map(({ email }) => email.toLowerCase()));
  const rooms = new Set(
    event.attendees.flatMap(({ role, email }) => (role === "Room" ? email.toLowerCase() : [])),
  );
  const releasedRooms = (change.releasedRooms ?? []).filter((email) =>
    rooms.has(email.toLowerCase()),
  );
  const invited = event.attendees
    .filter(
      ({ role, email }) =>
        role === undefined || (role === "Room" && asked.has(email.toLowerCase())),
    )
    .map(({ email, role }) => ({ email, isRoom: role === "Room" }));
  const isAsked: Record<Exclude<keyof MeetingChangeInput, "sendId" | "eventId">, boolean> = {
    title: change.title !== event.title,
    startAt: isAllDayChange || change.startAt !== event.startAt,
    endAt: isAllDayChange || change.endAt !== event.endAt,
    isAllDay: isAllDayChange,
    locationName: change.locationName?.trim() !== (event.locationName ?? ""),
    description: change.description?.trim() !== event.description.trim(),
    reminderMinutes: change.reminderMinutes !== (event.reminderMinutes ?? null),
    people: describePeople(change.people ?? []) !== describePeople(invited),
    releasedRooms: releasedRooms.length > 0,
  };
  const wholeDays = isAllDayChange
    ? { startAt: change.startAt ?? event.startAt, endAt: change.endAt ?? event.endAt }
    : {};
  const differences = Object.entries({ ...change, ...wholeDays, releasedRooms }).filter(
    ([field, value]) => value !== undefined && isAsked[field as keyof typeof isAsked],
  );
  if (differences.length === 0) return undefined;
  return {
    ...Object.fromEntries(differences),
    sendId: change.sendId,
    eventId: change.eventId,
  };
}

/** Queues a change to a meeting of the account itself. Teams tells everyone who is invited. */
export function stageMeetingChange(
  store: StoreDb,
  event: CalendarEventView,
  input: MeetingChangeInput,
): QueuedMeeting {
  const change = { ...input, title: input.title?.trim() };
  if (change.title === "") throw new Error("Give the event a title");
  if (!((change.endAt ?? event.endAt) > (change.startAt ?? event.startAt))) {
    throw new Error("The event has to end after it starts");
  }
  const differences = keepDifferences(event, change);
  if (differences === undefined) {
    const existing = findQueuedMeeting(store, input.sendId);
    if (existing?.state === "confirmed") return existing;
    throw new Error("Nothing was changed");
  }
  const payload = { target: describeTarget(store.db, event), change: differences };
  const queued = reuseQueuedMeeting(store, input.sendId, payload);
  if (queued !== undefined) return queued;
  const teamsAccountId = requireOwnMeeting(store, event, input.sendId);
  return queueMeetingAction(store, {
    sendId: change.sendId,
    teamsAccountId,
    kind: MEETING_KINDS.change,
    summary: `Change ${change.title ?? event.title}`,
    eventId: event.id,
    payload,
  });
}

/** Queues calling a meeting off for everyone who is invited. */
export function stageMeetingCancel(
  store: StoreDb,
  event: CalendarEventView,
  input: MeetingCancelInput,
): QueuedMeeting {
  const queued = findQueuedMeeting(store, input.sendId);
  if (queued !== undefined) return queued;
  return queueMeetingAction(store, {
    sendId: input.sendId,
    teamsAccountId: requireOwnMeeting(store, event),
    kind: MEETING_KINDS.cancel,
    summary: `Cancel ${event.title}`,
    eventId: event.id,
    payload: { target: describeTarget(store.db, event), comment: input.comment?.trim() ?? "" },
  });
}
