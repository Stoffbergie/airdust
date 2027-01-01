import type {
  CalendarEventView,
  MeetingAnswer,
  MeetingAnswerInput,
  MeetingCancelInput,
  MeetingChangeInput,
  NewMeetingInput,
} from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { parseJsonSafe, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { copyHiddenAttachedItems } from "./CalendarAttachedItems.ts";
import {
  type AnswerPayload,
  CALENDAR_ANSWER_KIND,
  isAnswer,
  isMove,
  MEETING_KINDS,
  NEW_MEETING_PREFIX,
} from "./meetingPayload.ts";
import { findLastSend, queryMeeting, queryMeetingCalendars } from "./MeetingQueries.ts";
import {
  describeTarget,
  findQueuedMeeting,
  keepDifferences,
  queue,
  type QueuedMeeting,
  replacePendingLocalCreate,
  reuseQueuedMeeting,
} from "./meetingQueue.ts";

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
  if (last === undefined || !isAnswer(payload) || payload.answer !== answer) return undefined;
  const stillCounts =
    last.state === "dispatching" ||
    ((last.state === "confirmed" || last.state === "uncertain") &&
      event.rsvpStatus === answer &&
      !queryMeeting(store.db, event).isAnswerUnknown);
  return stillCounts ? { outboxId: last.id, state: last.state } : undefined;
}

function readProposal(input: MeetingAnswerInput): AnswerPayload["proposed"] {
  const { proposedStartAt: startAt, proposedEndAt: endAt, answer } = input;
  if (startAt === undefined && endAt === undefined) return undefined;
  if (startAt === undefined || endAt === undefined) {
    throw new Error("A new time needs a start and an end");
  }
  if (!(endAt > startAt)) throw new KnownFailure("The new time has to end after it starts");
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
  if (!canAnswer) throw new KnownFailure("Answer this invite in Calendar");
  const { answer, comment = "" } = input;
  const proposed = readProposal(input);
  const isPlain = proposed === undefined && comment.trim() === "";
  if (teamsAccountId === undefined && !isPlain) {
    throw new KnownFailure("This calendar only takes a yes, a maybe or a no");
  }
  const same = isPlain ? findSameAnswer(store, event, answer) : undefined;
  if (same !== undefined) return same;
  return queue(store, {
    sendId: input.sendId,
    senderId: teamsAccountId ?? event.accountId,
    kind: teamsAccountId === undefined ? CALENDAR_ANSWER_KIND : MEETING_KINDS.answer,
    replaces: [MEETING_KINDS.answer, CALENDAR_ANSWER_KIND],
    summary: `${ANSWER_SUMMARIES[answer]} ${event.title}`,
    eventId: event.id,
    payload: {
      target: describeTarget(event, store.db),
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
  if (calendar === undefined)
    throw new KnownFailure("This calendar does not belong to a Teams account");
  if (title === "") throw new KnownFailure("Give the event a title");
  if (!(input.endAt > input.startAt))
    throw new KnownFailure("The event has to end after it starts");
  if (input.repeats !== undefined && !calendar.canRepeat) {
    throw new KnownFailure("Airdust can’t invite people to a repeating event yet");
  }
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
      senderId: calendar.teamsAccountId,
      kind: MEETING_KINDS.create,
      summary: `Invite to ${title}`,
      eventId,
      payload,
    });
  });
}

/** Refuses while it is not certain which meeting a change would reach, or when it takes place. */
function refuseInDoubt(last: ReturnType<typeof findLastSend>): void {
  if (last?.state !== "uncertain") return;
  if (last.kind === MEETING_KINDS.create) {
    throw new KnownFailure("Teams has not confirmed this new meeting yet, so nothing was changed");
  }
  if (isMove(parseJsonSafe(last.payload_json, undefined))) {
    throw new KnownFailure("The last change was sent a moment ago. Try again in a minute");
  }
}

function requireOwnMeeting(
  store: StoreDb,
  event: CalendarEventView,
  replacingSendId?: string,
): string {
  const { teamsAccountId, canChange } = queryMeeting(store.db, event);
  if (teamsAccountId === undefined || !canChange) {
    throw new KnownFailure("Only the organiser can change this meeting");
  }
  const last = findLastSend(store.db, event.id, event.isRecurring ? undefined : event);
  const isOwnRetry =
    replacingSendId !== undefined &&
    last?.state === "pending_undo" &&
    findQueuedMeeting(store, replacingSendId)?.outboxId === last.id;
  const isBusy = (!isOwnRetry && last?.state === "pending_undo") || last?.state === "dispatching";
  if (isBusy) throw new KnownFailure("The last change is still being sent");
  refuseInDoubt(last);
  return teamsAccountId;
}

/** Queues a change to a meeting of the account itself. Teams tells everyone who is invited. */
export function stageMeetingChange(
  store: StoreDb,
  event: CalendarEventView,
  input: MeetingChangeInput,
): QueuedMeeting {
  const change = { ...input, title: input.title?.trim() };
  if (change.title === "") throw new KnownFailure("Give the event a title");
  if (!((change.endAt ?? event.endAt) > (change.startAt ?? event.startAt))) {
    throw new KnownFailure("The event has to end after it starts");
  }
  let differences: ReturnType<typeof keepDifferences>;
  try {
    differences = keepDifferences(event, change);
  } catch (error) {
    const existing = findQueuedMeeting(store, input.sendId);
    if (existing?.state === "confirmed") return existing;
    throw error;
  }
  const payload = { target: describeTarget(event, store.db), change: differences };
  const queued = reuseQueuedMeeting(store, input.sendId, payload);
  if (queued !== undefined) return queued;
  const teamsAccountId = requireOwnMeeting(store, event, input.sendId);
  return queue(store, {
    sendId: change.sendId,
    senderId: teamsAccountId,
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
  return queue(store, {
    sendId: input.sendId,
    senderId: requireOwnMeeting(store, event),
    kind: MEETING_KINDS.cancel,
    summary: `Cancel ${event.title}`,
    eventId: event.id,
    payload: { target: describeTarget(event, store.db), comment: input.comment?.trim() ?? "" },
  });
}
