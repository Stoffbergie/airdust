import type { CalendarEventView } from "@airdust/contracts";

import { readFirstName } from "../../chat/store/list/ChatListQuery.ts";

function formatLength(minutes: number): string {
  if (minutes < 60) return `${String(minutes)} min`;
  const rest = minutes % 60;
  return `${String(Math.floor(minutes / 60))} h${rest === 0 ? "" : ` ${String(rest)}`}`;
}

/** What a list says after the title of an event, such as `Joris, 45 min`. */
export function describeEvent(
  event: Pick<
    CalendarEventView,
    "isAllDay" | "isCancelled" | "durationMinutes" | "organizerName" | "organizerEmail"
  >,
  ownAddresses: ReadonlySet<string>,
): string {
  const { organizerName = "", organizerEmail = "" } = event;
  const isOwn = ownAddresses.has(organizerEmail.toLowerCase());
  const parts = [
    isOwn ? "" : readFirstName(organizerName),
    event.isAllDay ? "All day" : formatLength(event.durationMinutes),
    event.isCancelled ? "Cancelled" : "",
  ];
  return parts.filter((part) => part !== "").join(", ");
}
