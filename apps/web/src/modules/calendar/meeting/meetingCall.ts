import { createContext, useContext } from "react";

import type { MeetingNowView } from "@airdust/contracts";
import { findVideoCallUrl } from "@airdust/shared/calendar/calendarLinks";

import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";

/** The meetings that are on or about to start, for whatever shows one of them. */
export const MeetingsNowContext = createContext<ReadonlyArray<MeetingNowView> | undefined>(
  undefined,
);

interface MeetingKey extends Pick<MeetingNowView, "eventId" | "startAt"> {
  readonly joinUrl?: string | undefined;
}

/**
 * What is known of the call of a meeting: nothing, that it is not on, since when it is, or when it
 * ended. The same meeting in another calendar has the same link and start.
 */
export function useMeetingCall(meeting: MeetingKey | null | undefined): MeetingNowView["call"] {
  const meetings = useContext(MeetingsNowContext) ?? [];
  if (meeting === null || meeting === undefined) return undefined;
  const { eventId, joinUrl, startAt } = meeting;
  const found =
    meetings.find((other) => other.eventId === eventId) ??
    meetings.find((other) => other.joinUrl === joinUrl && other.startAt === startAt);
  return found?.call;
}

/** What is known of the call of an event in the calendar. */
export function useEventCall(event: CalendarEventItem | undefined): MeetingNowView["call"] {
  return useMeetingCall(
    event && { eventId: event.id, startAt: event.startAt, joinUrl: findVideoCallUrl(event) },
  );
}
