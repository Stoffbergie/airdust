import type { CalendarEventView } from "@airdust/contracts";

/** An answer given in another app is not always passed on by Apple Calendar, which then shows a yes. */
export function isAnswerUnknown(
  event: Pick<CalendarEventView, "attendees" | "rsvpStatus">,
): boolean {
  const me = event.attendees.find(({ role }) => role === "You");
  return event.rsvpStatus === "accepted" && me?.responseStatus !== "accepted";
}
