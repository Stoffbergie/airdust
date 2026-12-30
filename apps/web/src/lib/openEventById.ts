import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { CalendarEventView } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/knownFailure";

import { toDateKey } from "./calendarDates.ts";
import { showFailure } from "./notices.ts";
import type { useWorkspaceUiState } from "./useWorkspaceUiState.ts";

/** Shows one event above its day, or says that it is gone. */
export async function openEventById(
  ui: ReturnType<typeof useWorkspaceUiState>,
  eventId: string,
  useUtc: boolean,
): Promise<void> {
  try {
    const event = await callDaemonRpc<CalendarEventView | null>("calendar.getEvent", { eventId });
    if (event === null) throw new KnownFailure("This event is no longer in your calendar");
    ui.clearNewEvent();
    ui.setSelectedDateKey(toDateKey(event.startAt, useUtc));
    ui.setSelectedEventId(event.id);
    ui.setActiveModal("calendar-event");
  } catch (error) {
    showFailure(error, "Could not open this event");
  }
}
