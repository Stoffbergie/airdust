import type { StoreDb } from "../../../../store/StoreDb.ts";
import { type ChangeableEvent, isSameTime } from "../../../calendar/store/changeableEvent.ts";
import type { SeenEvent } from "../../../calendar/store/meetingPayload.ts";
import { describeOwnWhen } from "../../../outbox/calendar/mailMeetingText.ts";
import { insertAgentDraft } from "./agentDraftRow.ts";
import { findWaiting } from "./AgentEventDraft.ts";
import type { DraftEvent } from "./draftEvent.ts";

/** A change to an event, with everything the event has after it. */
export interface EventChange {
  readonly before: ChangeableEvent;
  readonly title: string;
  readonly notes: string;
  readonly event: Pick<DraftEvent, "startAt" | "endAt" | "isAllDay" | "locationName">;
}

/** A change that waits for the person, or why there is none. */
export type EventChangeOutcome =
  | {
      readonly ok: true;
      readonly id: string;
      readonly accountId: string;
      readonly subject: string;
    }
  | { readonly ok: false; readonly problem: "notAllowedHere" | "nothingNew" };

/** Whether a change leaves anything different from the event it was written for. */
export function isNew({
  before,
  title,
  notes,
  event,
}: Omit<EventChange, "before"> & { readonly before: SeenEvent }): boolean {
  return (
    title !== before.title ||
    notes !== before.notes ||
    !isSameTime(event, before) ||
    event.locationName !== before.locationName
  );
}

/** Leaves a change to an event waiting for the person. The event stays as it is before that. */
export function createAgentEventChange(
  store: StoreDb,
  request: EventChange & {
    readonly connectionId: string;
    readonly allowedIds: ReadonlyArray<string>;
  },
): EventChangeOutcome {
  const { connectionId, before, title, notes, event } = request;
  const { calendarId, isRepeating: _isRepeating, ...changes } = before;
  if (!request.allowedIds.includes(calendarId)) return { ok: false, problem: "notAllowedHere" };
  if (!isNew(request)) return { ok: false, problem: "nothingNew" };
  const toJson = "[]";
  const eventJson = JSON.stringify({ ...event, withCall: false, changes });
  const id =
    findWaiting(store, { connectionId, calendarId, title, notes }, { toJson, eventJson }) ??
    insertAgentDraft(store, {
      connectionId,
      accountId: calendarId,
      accountAddress: "",
      subject: title,
      text: notes,
      preview: [describeOwnWhen(event), notes].join("\n").trim(),
      receiver: "Calendar",
      toJson,
      eventJson,
    });
  return { ok: true, id, accountId: calendarId, subject: title };
}
