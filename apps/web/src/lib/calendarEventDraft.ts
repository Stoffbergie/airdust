import { type EventSpan, toEditedTimes, toEventSpan } from "./calendarEventTimes.ts";
import type {
  AccountSummary,
  CalendarEventItem,
  CalendarEventMutationInput,
} from "./workspaceTypes.ts";

/** What the event form holds. */
interface EventDraft {
  readonly title: string;
  readonly locationName: string;
  readonly description: string;
  readonly times: EventSpan;
}

/** Whether events can be added to a calendar. */
export function isWritableCalendar(account: AccountSummary): boolean {
  return account.source === "calendar" && account.enabled && account.readOnly !== true;
}

/** Everything a new event needs. */
export function buildNewEvent(
  draft: EventDraft,
  accountId: string,
  useUtc: boolean,
): CalendarEventMutationInput {
  return {
    accountId,
    title: draft.title.trim(),
    locationName: draft.locationName.trim(),
    description: draft.description,
    ...toEventSpan(draft.times, useUtc),
  };
}

/** Only what differs from the event as it is now. */
export function buildEventChange(
  event: CalendarEventItem,
  draft: EventDraft,
  useUtc: boolean,
): CalendarEventMutationInput {
  const original = toEditedTimes(event, useUtc);
  const timesChanged = JSON.stringify(original) !== JSON.stringify(draft.times);
  const title = draft.title.trim();
  return {
    id: event.id,
    ...(title !== event.title ? { title } : {}),
    ...(draft.locationName !== (event.locationName ?? "")
      ? { locationName: draft.locationName.trim() }
      : {}),
    ...(draft.description !== event.description ? { description: draft.description } : {}),
    ...(timesChanged ? toEventSpan(draft.times, useUtc) : {}),
  };
}
