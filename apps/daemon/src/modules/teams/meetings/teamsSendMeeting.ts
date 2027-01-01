// @effect-diagnostics globalDate:off
import * as Schema from "effect/Schema";

import type { MeetingAnswer } from "@airdust/contracts";

import { asRecord, asString } from "../../../formats/jsonValue.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { adoptCalendarIds } from "../../calendar/store/arrivedMeetings.ts";
import { moveAttachedItems } from "../../calendar/store/CalendarAttachedItems.ts";
import { deleteLocalCalendarEvent } from "../../calendar/store/CalendarMutations.ts";
import {
  AnswerPayload,
  CancelPayload,
  ChangePayload,
  CreatePayload,
  type MeetingTarget,
} from "../../calendar/store/meetingPayload.ts";
import { classifyChatSendError } from "../../chat/messages/chatSendFailure.ts";
import type { PacedOutboxRow, OutboxDeliveryOutcome } from "../../outbox/outboxPolicy.ts";
import type { SendCheck } from "../../outbox/sendPermission.ts";
import { parseTeamsAccountId } from "../signIn/tokenCrypto.ts";
import { isTeamsSessionUnlocked } from "../signIn/tokenStore.ts";
import { ensureTeamsSession, requestTeams, type TeamsApiDeps } from "../teamsApi.ts";
import {
  describeMade,
  findTeamsEvent,
  parseTeamsEvent,
  type TeamsCalendarEvent,
} from "./teamsCalendar.ts";
import {
  deliver,
  isDeliveryEnd,
  type MeetingSend,
  prepare,
  refuse,
  remember,
  requireAllowed,
  write,
} from "./teamsMeetingDelivery.ts";
import {
  buildChangedEvent,
  buildNewEvent,
  describeOrganizer,
  describeProposal,
  readTeamsZone,
} from "./teamsMeetingRequests.ts";
import { CAN_SEND_SERIES } from "./teamsSeries.ts";

const isAnswer = Schema.is(AnswerPayload);
const isCreate = Schema.is(CreatePayload);
const isChange = Schema.is(ChangePayload);
const isCancel = Schema.is(CancelPayload);

function toPathId(objectId: string): string {
  if (/(?:^|\/)\.\.?(?:\/|$)/.test(objectId)) throw refuse("not_found");
  return encodeURIComponent(objectId).replaceAll("%2F", "/").replaceAll("%3D", "=");
}

/** Finds the event in Teams and keeps its id, so that a check afterwards knows it was there. */
async function requireTeamsEvent(
  send: MeetingSend,
  target: MeetingTarget,
): Promise<TeamsCalendarEvent> {
  const event = await prepare(findTeamsEvent(send.session, target, send.deps));
  if (event === undefined || event.isCancelled) throw refuse("not_found");
  remember(send, "target.objectId", event.objectId);
  return event;
}

/** Reads all of an event, with the notes and people that a list leaves out. */
async function readWholeEvent(
  send: MeetingSend,
  target: MeetingTarget,
): Promise<TeamsCalendarEvent> {
  const { objectId } = await requireTeamsEvent(send, target);
  const read = requestTeams(
    send.session,
    {
      operation: "event",
      url: `${send.session.middleTier}/v2.0/me/calendars/events/${toPathId(objectId)}`,
      signIn: "people",
    },
    send.deps,
  ).then(async (response) => {
    const data = asRecord(await response.json());
    return parseTeamsEvent(data["value"] ?? data);
  });
  const event = await prepare(read);
  if (event.objectId === "" || Number.isNaN(event.startAt)) throw refuse("refused");
  if (!event.isOrganizer) throw refuse("not_organizer");
  return event;
}

const ANSWER_PATHS: Record<MeetingAnswer, string> = {
  accepted: "accept",
  maybe: "tentativelyAccept",
  declined: "decline",
};

/** Another time also goes in words, so the organiser reads it whatever their calendar shows. */
async function sendAnswer(send: MeetingSend, payload: AnswerPayload): Promise<string> {
  const { target, answer, proposed } = payload;
  if (target.endAt < Date.now()) throw refuse("over");
  const event = await requireTeamsEvent(send, target);
  const isForSeries =
    payload.isForSeries === true &&
    asString(event.raw["eventType"]) === "Occurrence" &&
    event.seriesId !== "";
  const objectId = isForSeries ? event.seriesId : event.objectId;
  remember(send, "isForSeries", isForSeries);
  const comment = [payload.comment, proposed === undefined ? "" : describeProposal(proposed)]
    .filter((text) => text !== "")
    .join("\n");
  const toSlot = (ms: number) => ({
    dateTime: new Date(ms).toISOString().slice(0, 19),
    timeZone: "UTC",
  });
  const request = {
    operation: "answer",
    method: "POST",
    path: `beta/me/calendarEvents/${encodeURIComponent(objectId)}/${ANSWER_PATHS[answer]}`,
    body: { comment, sendResponse: true },
  } as const;
  if (proposed === undefined) {
    await deliver(send, request);
    return objectId;
  }
  const proposedNewTime = { start: toSlot(proposed.startAt), end: toSlot(proposed.endAt) };
  await deliver(send, { ...request, body: { ...request.body, proposedNewTime } }).catch(
    (err: unknown) => {
      const isUnknownField = isDeliveryEnd(err) && err.reason === "error:http_400";
      if (!isUnknownField) throw err;
      return deliver(send, request);
    },
  );
  return objectId;
}

/** Makes the link of the call. Nobody hears of it until the event with the link is saved. */
async function makeCall(send: MeetingSend, title: string): Promise<Record<string, unknown>> {
  const url = `${send.session.middleTier}/beta/me/calendarEvents/privateMeeting/schedulingService/create`;
  const response = await prepare(
    requestTeams(
      send.session,
      {
        operation: "call",
        url,
        method: "POST",
        signIn: "people",
        body: { meetingType: "Scheduled", isStreamEnabled: false, subject: title },
        beforeAttempt: () => requireAllowed(send),
      },
      send.deps,
    ).then((answer) => answer.json()),
  );
  const call = asRecord(asRecord(response)["value"]);
  if (asString(asRecord(call["links"])["join"]) === "") throw refuse("refused");
  remember(send, "call", call);
  return call;
}

function finishCreatedEvent(
  send: MeetingSend,
  payload: CreatePayload,
  made: ReturnType<typeof describeMade>,
): void {
  remember(send, "made", made);
  if (made.icalUid) moveAttachedItems(send.store.db, payload.target.eventId, made.icalUid);
  if (payload.meeting.replacesEventId?.startsWith("ev-local-")) {
    deleteLocalCalendarEvent(send.store, payload.meeting.replacesEventId);
  }
  adoptCalendarIds(send.store.db);
}

async function sendNewMeeting(send: MeetingSend, payload: CreatePayload): Promise<string> {
  const { meeting } = payload;
  if (meeting.repeats !== undefined && !CAN_SEND_SERIES) throw refuse("refused");
  if (meeting.endAt < Date.now()) throw refuse("over");
  const zone = await readTeamsZone(send.session, send.deps);
  const needsClock = meeting.isAllDay || meeting.repeats !== undefined;
  if (needsClock && !zone.isLocal) throw refuse("refused");
  const calendarEvent = write(() => buildNewEvent(send.session, meeting, zone));
  const call = meeting.withCall ? (payload.call ?? (await makeCall(send, meeting.title))) : null;
  const joinUrl = asString(asRecord(call?.["links"])["join"]);
  const answer = await deliver(send, {
    operation: "new meeting",
    method: "POST",
    path: `v2.0/me/calendars/default/events?isOnlineMeeting=${String(meeting.withCall)}`,
    body: {
      calendarEvent,
      ...(call === null ? {} : { schedulingServiceEvent: call }),
    },
  });
  const event = parseTeamsEvent(answer["value"] ?? answer);
  finishCreatedEvent(send, payload, describeMade(event, event.joinUrl || joinUrl));
  return event.objectId;
}

/**
 * Teams leaves the people out when nobody else is invited. Then the event goes back with only the
 * organiser, as a new one does. When others are invited it is not written back without them.
 */
function requirePeople(
  send: MeetingSend,
  event: TeamsCalendarEvent,
  target: MeetingTarget,
): TeamsCalendarEvent {
  if (Array.isArray(event.raw["attendees"])) return event;
  if (target.isAlone !== true) throw refuse("refused");
  return { ...event, raw: { ...event.raw, attendees: [describeOrganizer(send.session)] } };
}

/** The whole event goes back, so it is read as the last thing before that. */
async function sendChange(send: MeetingSend, payload: ChangePayload): Promise<string> {
  const zone = await readTeamsZone(send.session, send.deps);
  const isAllDay = payload.change.isAllDay ?? payload.target.isAllDay;
  if (isAllDay && !zone.isLocal) throw refuse("refused");
  const whole = await readWholeEvent(send, payload.target);
  const event = requirePeople(send, whole, payload.target);
  const updatedCalendarEvent = write(() => buildChangedEvent(event, payload.change, zone));
  const isOnline = String(event.raw["isOnlineMeeting"] === true);
  await deliver(send, {
    operation: "change",
    method: "PUT",
    path: `v2.0/me/calendars/events/${toPathId(event.objectId)}?isOnlineMeeting=${isOnline}`,
    body: { updatedCalendarEvent },
  });
  return event.objectId;
}

function readConversationId(event: TeamsCalendarEvent): string {
  try {
    return asString(asRecord(JSON.parse(asString(event.raw["skypeTeamsData"])))["cid"]);
  } catch {
    return "";
  }
}

async function sendCancel(send: MeetingSend, payload: CancelPayload): Promise<string> {
  const event = await readWholeEvent(send, payload.target);
  const attendees = event.raw["attendees"];
  const isInvited = (person: Record<string, unknown>) =>
    asString(person["type"]) !== "Organizer" &&
    asString(person["address"]).toLowerCase() !== event.organizerAddress;
  const path = `v2.0/me/calendars/events/${toPathId(event.objectId)}`;
  const isAlone = Array.isArray(attendees) && !attendees.map(asRecord).some(isInvited);
  if (isAlone) {
    await deliver(send, { operation: "delete", method: "DELETE", path });
    return event.objectId;
  }
  const conversationId = readConversationId(event);
  await deliver(send, {
    operation: "cancel",
    method: "PUT",
    path: `${path}/cancel`,
    body: {
      ...(conversationId === "" ? {} : { conversationId }),
      ...(payload.comment === "" ? {} : { cancellationMessage: payload.comment }),
    },
  });
  return event.objectId;
}

function runSend(send: MeetingSend, payload: Record<string, unknown>): Promise<string> {
  if (isAnswer(payload)) return sendAnswer(send, payload);
  if (isCreate(payload)) return sendNewMeeting(send, payload);
  if (isChange(payload)) return sendChange(send, payload);
  if (isCancel(payload)) return sendCancel(send, payload);
  return Promise.reject(refuse("refused"));
}

/**
 * Answers, makes, changes or cancels a meeting in the calendar of the one Teams account it belongs
 * to. Only `outboxDispatcher.ts` may call this.
 */
export async function sendTeamsMeeting(
  store: StoreDb,
  row: PacedOutboxRow,
  findRefusal: SendCheck,
  deps?: TeamsApiDeps,
): Promise<OutboxDeliveryOutcome> {
  try {
    const identity = parseTeamsAccountId(row.accountId);
    if (identity === undefined || !isTeamsSessionUnlocked()) throw refuse("signed_out");
    requireAllowed({ store, accountId: row.accountId, findRefusal });
    const session = await prepare(ensureTeamsSession(identity.tenantId, identity.oid, deps));
    const objectId = await runSend(
      {
        store,
        outboxId: row.id,
        accountId: row.accountId,
        session,
        findRefusal,
        takeTurn: row.takeTurn,
        deps,
      },
      row.payload,
    );
    return { status: "confirmed", providerRef: `teams-event:${objectId}` };
  } catch (err) {
    if (isDeliveryEnd(err)) {
      return { status: err.status, reason: err.reason, retryAfterMs: err.retryAfterMs };
    }
    return classifyChatSendError(err);
  }
}
