import type {
  Availability,
  CalendarEvent,
  Conversation,
  IncomingMessageNotice,
} from "@teamdust/contracts";

/** Returns true when the user is currently inside a non-all-day, non-declined calendar meeting. */
export function isInActiveMeeting(events: ReadonlyArray<CalendarEvent>, nowMs: number): boolean {
  for (const event of events) {
    if (event.isAllDay) continue;
    if (event.responseStatus === "declined") continue;
    const startMs = Date.parse(event.startAt);
    const endMs = Date.parse(event.endAt);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
    if (startMs <= nowMs && nowMs < endMs) return true;
  }
  return false;
}

/**
 * Decides whether a candidate incoming message should break through mute and focus rules.
 * While in a call, active meeting, or Do Not Disturb, suppresses routine pings
 * but still lets direct @mentions and favorite conversations break through.
 */
export function shouldDeliverDesktopNotification(input: {
  readonly conversation: Conversation | undefined;
  readonly incoming: IncomingMessageNotice;
  readonly inCall: boolean;
  readonly inMeeting: boolean;
  readonly availability: Availability;
}): boolean {
  if (input.conversation?.muted) return false;

  const inFocusMode = input.inCall || input.inMeeting || input.availability === "DoNotDisturb";
  if (!inFocusMode) return true;

  return input.incoming.mentionsSelf === true || input.conversation?.favorite === true;
}
