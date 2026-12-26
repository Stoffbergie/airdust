import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { MeetingChangeInput, MeetingPerson, NewMeetingInput } from "@airdust/contracts";
import { replaceNotes } from "@airdust/shared/calendarLinks";

import { toEditedTimes, toEventSpan } from "../calendarEventTimes.ts";
import { WAITING_FOR_NETWORK } from "../heldMailActions.ts";
import { undoTime } from "../undoTime.ts";
import { toastRpcError } from "../workspaceActionHelpers.ts";
import type { CalendarEventItem, CalendarEventMutationInput } from "../workspaceTypes.ts";
import {
  describePlace,
  type EventForm,
  listInvited,
  listRooms,
  startEventForm,
} from "./eventForm.ts";

/** Everything besides the form that decides how it is saved. */
export interface SaveOptions {
  readonly event: CalendarEventItem | undefined;
  /** Whether it has to be added to a calendar, also when an older version kept it in Airdust. */
  readonly isNew: boolean;
  /** One for as long as the form is open, so that pressing twice invites everyone once. */
  readonly sendId: string;
  /** Whether this goes through Teams, because other people hear about it or it has a call. */
  readonly isMeeting: boolean;
  readonly withCall: boolean;
  readonly useUtc: boolean;
}

interface QueuedInvite {
  readonly outboxId: string;
  readonly state: string;
  readonly sendsAt?: number;
  readonly eventId?: string | undefined;
}

function listPeople({ people, place }: EventForm): ReadonlyArray<MeetingPerson> {
  const roomEmail = place?.kind === "room" ? place.email?.toLowerCase() : undefined;
  const invited = people
    .filter(({ email }) => email.toLowerCase() !== roomEmail)
    .map(({ name, email }) => ({ name, email }));
  if (roomEmail === undefined || place?.email === undefined) return invited;
  return [...invited, { name: place.name, email: place.email, isRoom: true }];
}

function buildMeeting(form: EventForm, options: SaveOptions): NewMeetingInput {
  return {
    sendId: options.sendId,
    calendarAccountId: form.accountId,
    title: form.title.trim(),
    ...toEventSpan(form.times, options.useUtc),
    locationName: describePlace(form.place),
    description: form.notes,
    reminderMinutes: form.reminderMinutes,
    people: listPeople(form),
    withCall: options.withCall,
    ...(options.isNew &&
      options.event?.id.startsWith("ev-local-") && { replacesEventId: options.event.id }),
  };
}

/** Only what differs from the event as it is now, so that nothing else is written over. */
function listChanges(form: EventForm, event: CalendarEventItem, useUtc: boolean) {
  const before = startEventForm({ kind: "existing", event }, useUtc);
  const isMoved = JSON.stringify(toEditedTimes(event, useUtc)) !== JSON.stringify(form.times);
  const isElsewhere = JSON.stringify(before.place) !== JSON.stringify(form.place);
  return {
    ...(form.title.trim() !== event.title && { title: form.title.trim() }),
    ...(isMoved && toEventSpan(form.times, useUtc)),
    ...(isElsewhere && { locationName: describePlace(form.place) }),
    ...(form.reminderMinutes !== before.reminderMinutes && {
      reminderMinutes: form.reminderMinutes,
    }),
    ...(form.notes !== before.notes && { description: form.notes }),
  };
}

function hasOtherPeople(form: EventForm, event: CalendarEventItem): boolean {
  const toList = (emails: ReadonlyArray<string>) =>
    emails
      .map((email) => email.toLowerCase())
      .toSorted()
      .join(" ");
  const roomEmail = form.place?.kind === "room" ? form.place.email?.toLowerCase() : undefined;
  const isNewRoom =
    roomEmail !== undefined &&
    !listRooms(event).some((room) => room.email.toLowerCase() === roomEmail);
  const now = toList(form.people.map(({ email }) => email));
  return isNewRoom || now !== toList(listInvited(event).map(({ email }) => email));
}

/** The rooms that stood for the old place and are given back now that the event moved. */
function listReleased(
  { place }: EventForm,
  before: EventForm["place"],
  event: CalendarEventItem,
): ReadonlyArray<string> {
  const kept = place?.email?.toLowerCase();
  const keptName = place?.name.toLowerCase();
  const oldEmail = before?.email?.toLowerCase();
  const oldNames = new Set(
    (event.locationName ?? "")
      .toLowerCase()
      .split(/[;,]+/)
      .map((part) => part.trim())
      .filter(Boolean),
  );
  return listRooms(event)
    .filter(({ name, email }) => {
      const lowerEmail = email.toLowerCase();
      const lowerName = name.toLowerCase();
      const isOldPlace =
        oldEmail !== undefined
          ? lowerEmail === oldEmail
          : lowerName !== "" && oldNames.has(lowerName);
      if (!isOldPlace) return false;
      return kept === undefined ? lowerName !== keptName : lowerEmail !== kept;
    })
    .map(({ email }) => email);
}

function buildMeetingChange(
  form: EventForm,
  event: CalendarEventItem,
  options: SaveOptions,
): MeetingChangeInput {
  const before = startEventForm({ kind: "existing", event }, options.useUtc);
  const changes = listChanges(form, event, options.useUtc);
  const released =
    changes.locationName === undefined ? [] : listReleased(form, before.place, event);
  return {
    sendId: options.sendId,
    eventId: event.id,
    ...changes,
    ...(hasOtherPeople(form, event) && { people: listPeople(form) }),
    ...(released.length > 0 && { releasedRooms: released }),
  };
}

function buildCalendarEvent(form: EventForm, options: SaveOptions): CalendarEventMutationInput {
  const { event } = options;
  return {
    id: event?.id,
    accountId: form.accountId,
    title: form.title.trim(),
    ...toEventSpan(form.times, options.useUtc),
    locationName: describePlace(form.place),
    description: form.notes,
    reminderMinutes: form.reminderMinutes,
    ...(form.repeats !== undefined && { repeats: form.repeats }),
  };
}

function buildCalendarChange(
  form: EventForm,
  event: CalendarEventItem,
  useUtc: boolean,
): CalendarEventMutationInput {
  const changes = listChanges(form, event, useUtc);
  const description = replaceNotes(event.description, form.notes);
  return { id: event.id, ...changes, ...(changes.description !== undefined && { description }) };
}

async function takeBack(outboxId: string): Promise<void> {
  try {
    const { isTakenBack } = await callDaemonRpc<{ readonly isTakenBack: boolean }>(
      "meetings.takeBack",
      { outboxId },
    );
    toast(isTakenBack ? "Nothing was sent" : "This was already sent");
  } catch (err) {
    toastRpcError(err, "Could not take it back");
  }
}

function announce({ outboxId, state, sendsAt }: QueuedInvite, label: string): void {
  if (state === "staged_no_send") {
    toast("Kept here. Sending is off, so nobody was invited");
    return;
  }
  if (state === "confirmed" || state === "dispatching") {
    toast("Already sent");
    return;
  }
  if (state === "failed") {
    throw new Error("Sending failed. Check the outbox before trying again");
  }
  if (state === "uncertain") {
    throw new Error("Airdust cannot tell whether this was sent. Look in Teams first.");
  }
  if (state !== "pending_undo") {
    throw new Error("A newer change already took the place of this one");
  }
  toast(sendsAt === undefined ? WAITING_FOR_NETWORK : label, {
    ...undoTime(sendsAt),
    action: { label: "Undo", onAction: () => void takeBack(outboxId) },
  });
}

async function saveMeeting(form: EventForm, options: SaveOptions): Promise<string> {
  const { event, sendId } = options;
  if (options.isNew || event === undefined) {
    const meeting = buildMeeting(form, options);
    const queued = await callDaemonRpc<QueuedInvite>("meetings.create", { ...meeting });
    announce(queued, meeting.people.length > 0 ? "Sending invite…" : "Adding to calendar…");
    return queued.eventId ?? `teams-new-${sendId}`;
  }
  const change = buildMeetingChange(form, event, options);
  if (Object.keys(change).length > 2) {
    announce(
      await callDaemonRpc<QueuedInvite>("meetings.change", { ...change }),
      "Sending changes…",
    );
  }
  return event.id;
}

async function saveInCalendar(form: EventForm, options: SaveOptions): Promise<string | undefined> {
  const { event, isNew } = options;
  const change =
    isNew || event === undefined
      ? buildCalendarEvent(form, options)
      : buildCalendarChange(form, event, options.useUtc);
  const hasNothingNew = Object.keys(change).length === 1 && event?.onlyInAirdust !== true;
  if (event !== undefined && hasNothingNew) return event.id;
  const { eventId } = await callDaemonRpc<{ readonly eventId?: string }>("calendar.upsertEvent", {
    ...change,
    ...(isNew && { cancelSendId: options.sendId }),
  });
  toast(isNew ? "Added to your calendar" : "Changes saved");
  return eventId;
}

async function keepAttached(
  eventId: string | undefined,
  items: EventForm["attached"],
): Promise<void> {
  if (items === undefined) return;
  if (eventId === undefined) {
    if (items.length > 0) toast.error("The event is saved, but what you added to it was not kept");
    return;
  }
  try {
    await callDaemonRpc("calendar.setAttached", { eventId, items });
  } catch (err) {
    toastRpcError(err, "The event is saved, but what you added to it was not kept");
  }
}

/**
 * Saves the form, in the calendar itself or through Teams. Says why and returns false otherwise. An
 * event that is saved never has to be saved again for what was added to it.
 */
export async function saveEventForm(form: EventForm, options: SaveOptions): Promise<boolean> {
  try {
    const eventId = await (options.isMeeting ? saveMeeting : saveInCalendar)(form, options);
    await keepAttached(eventId, form.attached);
    return true;
  } catch (err) {
    toastRpcError(err, "The event could not be saved");
    return false;
  }
}
