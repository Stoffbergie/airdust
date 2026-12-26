import * as Schema from "effect/Schema";

import type {
  CalendarEventView,
  MeetingAnswer,
  MeetingAnswerInput,
  MeetingCancelInput,
  MeetingChangeInput,
  NewMeetingInput,
} from "@airdust/contracts";

import {
  AnswerPayload,
  isMove,
  MEETING_KINDS,
  type MeetingTarget,
  NEW_MEETING_PREFIX,
} from "./meetingPayload.ts";
import { findLastSend, queryMeeting, queryMeetingCalendars } from "./MeetingQueries.ts";
import { parseJsonSafe, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

export interface QueuedMeeting {
  readonly outboxId: string;
  readonly state: string;
}

const isAnswerPayload = Schema.is(AnswerPayload);

const toOpId = (sendId: string) => `meeting-${sendId}`;

function describeTarget(event: CalendarEventView): MeetingTarget {
  return {
    eventId: event.id,
    calendarAccountId: event.accountId,
    icalUid: [event.id, event.providerEventId].includes(event.icalUid) ? "" : event.icalUid,
    title: event.title,
    startAt: event.startAt,
    endAt: event.endAt,
    isAllDay: event.isAllDay,
    isRecurring: event.isRecurring,
    organizerEmail: event.organizerEmail ?? "",
    joinUrl: event.joinUrl,
    changedAt: event.changedAt ?? null,
    rsvpStatus: event.rsvpStatus,
  };
}

/** Says why nothing may be sent to a meeting right now. */
export function requireMeetingSwitches(store: StoreDb): void {
  if (!store.allowSend) throw new Error("Turn on sending first");
  if (!store.safety.allowCalendarChanges) throw new Error("Turn on calendar changes first");
}

function takeBackUnfinished(store: StoreDb, eventId: string, kind: string): void {
  store.db
    .prepare(
      `UPDATE outbox SET state = 'cancelled' WHERE kind = ?
         AND state IN ('pending_undo', 'staged_no_send', 'failed', 'uncertain')
         AND json_extract(payload_json, '$.target.eventId') = ?`,
    )
    .run(kind, eventId);
}

/**
 * Finds what was queued under the same id before, so pressing a button twice sends once. What was
 * taken back can be sent again.
 */
export function findQueuedMeeting(store: StoreDb, sendId: string): QueuedMeeting | undefined {
  return sqlGet<QueuedMeeting>(
    store.db,
    `SELECT id AS outboxId, state FROM outbox WHERE op_id = ? AND state <> 'cancelled'`,
    toOpId(sendId),
  );
}

function queue(
  store: StoreDb,
  action: {
    readonly sendId: string;
    readonly teamsAccountId: string;
    readonly kind: string;
    readonly summary: string;
    readonly eventId: string;
    readonly payload: unknown;
  },
): QueuedMeeting {
  requireMeetingSwitches(store);
  return store.transaction(() => {
    const address = sqlGet<{ readonly address: string }>(
      store.db,
      `SELECT address FROM accounts WHERE id = ?`,
      action.teamsAccountId,
    );
    takeBackUnfinished(store, action.eventId, action.kind);
    store.db
      .prepare(`DELETE FROM outbox WHERE op_id = ? AND state = 'cancelled'`)
      .run(toOpId(action.sendId));
    const staged = store.stageOutboxAction({
      opId: toOpId(action.sendId),
      accountId: action.teamsAccountId,
      accountAddress: address?.address ?? "",
      kind: action.kind,
      summary: action.summary,
      payload: action.payload,
    });
    return { outboxId: staged.id, state: staged.state };
  });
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
  return queue(store, {
    sendId: input.sendId,
    teamsAccountId,
    kind: MEETING_KINDS.answer,
    summary: `${ANSWER_SUMMARIES[answer]} ${event.title}`,
    eventId: event.id,
    payload: {
      target: describeTarget(event),
      answer,
      comment: comment.trim(),
      isForSeries: isAnswerForSeries && proposed === undefined,
      proposed,
    },
  });
}

/** Queues a new meeting for the calendar of the Teams account behind the chosen calendar. */
export function stageNewMeeting(store: StoreDb, input: NewMeetingInput): QueuedMeeting {
  const queued = findQueuedMeeting(store, input.sendId);
  if (queued !== undefined) return queued;
  const calendar = queryMeetingCalendars(store.db).find(
    ({ calendarAccountId }) => calendarAccountId === input.calendarAccountId,
  );
  if (calendar === undefined) throw new Error("This calendar does not belong to a Teams account");
  if (input.title.trim() === "") throw new Error("Give the event a title");
  if (!(input.endAt > input.startAt)) throw new Error("The event has to end after it starts");
  const eventId = `${NEW_MEETING_PREFIX}${input.sendId}`;
  return queue(store, {
    sendId: input.sendId,
    teamsAccountId: calendar.teamsAccountId,
    kind: MEETING_KINDS.create,
    summary: `Invite to ${input.title.trim()}`,
    eventId,
    payload: { target: { eventId }, meeting: { ...input, title: input.title.trim() } },
  });
}

function requireOwnMeeting(store: StoreDb, event: CalendarEventView): string {
  const { teamsAccountId, canChange } = queryMeeting(store.db, event);
  if (teamsAccountId === undefined || !canChange) {
    throw new Error("Only the organiser can change this meeting");
  }
  const last = findLastSend(store.db, event.id);
  const isBusy = last?.state === "pending_undo" || last?.state === "dispatching";
  if (isBusy) throw new Error("The last change is still being sent");
  if (last?.state === "uncertain" && isMove(parseJsonSafe(last.payload_json, undefined))) {
    throw new Error("Airdust cannot tell yet whether Teams moved this. Look in Teams first.");
  }
  return teamsAccountId;
}

const describePeople = (people: ReadonlyArray<{ readonly email: string }>) =>
  people
    .map(({ email }) => email.toLowerCase())
    .toSorted()
    .join();

/** Leaves out everything that already is as asked. Turning all day on or off needs both times. */
function keepDifferences(event: CalendarEventView, change: MeetingChangeInput) {
  const isAllDayChange = change.isAllDay !== undefined && change.isAllDay !== event.isAllDay;
  const invited = event.attendees.filter(({ role }) => role === undefined);
  const isAsked: Record<Exclude<keyof MeetingChangeInput, "sendId" | "eventId">, boolean> = {
    title: change.title !== event.title,
    startAt: isAllDayChange || change.startAt !== event.startAt,
    endAt: isAllDayChange || change.endAt !== event.endAt,
    isAllDay: isAllDayChange,
    locationName: change.locationName?.trim() !== (event.locationName ?? ""),
    description: change.description?.trim() !== event.description.trim(),
    reminderMinutes: change.reminderMinutes !== (event.reminderMinutes ?? null),
    people: describePeople(change.people ?? []) !== describePeople(invited),
  };
  const everything = isAllDayChange
    ? { ...change, startAt: change.startAt ?? event.startAt, endAt: change.endAt ?? event.endAt }
    : change;
  const differences = Object.entries(everything).filter(
    ([field, value]) => value !== undefined && isAsked[field as keyof typeof isAsked],
  );
  if (differences.length === 0) throw new Error("Nothing was changed");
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
  const queued = findQueuedMeeting(store, input.sendId);
  if (queued !== undefined) return queued;
  const change = { ...input, title: input.title?.trim() };
  if (change.title === "") throw new Error("Give the event a title");
  const teamsAccountId = requireOwnMeeting(store, event);
  if (!((change.endAt ?? event.endAt) > (change.startAt ?? event.startAt))) {
    throw new Error("The event has to end after it starts");
  }
  return queue(store, {
    sendId: change.sendId,
    teamsAccountId,
    kind: MEETING_KINDS.change,
    summary: `Change ${change.title ?? event.title}`,
    eventId: event.id,
    payload: { target: describeTarget(event), change: keepDifferences(event, change) },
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
  return queue(store, {
    sendId: input.sendId,
    teamsAccountId: requireOwnMeeting(store, event),
    kind: MEETING_KINDS.cancel,
    summary: `Cancel ${event.title}`,
    eventId: event.id,
    payload: { target: describeTarget(event), comment: input.comment?.trim() ?? "" },
  });
}
