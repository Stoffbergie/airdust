import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import type { CalendarEventItem } from "./workspaceTypes.ts";

/** Loads the event of a call. Undefined until it is there, also when it does not come. */
export function useLobbyEvent(eventId: string): CalendarEventItem | undefined {
  const [event, setEvent] = useState<CalendarEventItem>();
  useEffect(() => {
    let isCurrent = true;
    void callDaemonRpc<CalendarEventItem | null>("calendar.getEvent", { eventId })
      .then((loaded) => {
        if (isCurrent) setEvent(loaded ?? undefined);
      })
      .catch(() => {
        void 0;
      });
    return () => {
      isCurrent = false;
    };
  }, [eventId]);
  return event;
}
