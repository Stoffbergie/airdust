import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import type { CalendarEventItem } from "./workspaceTypes.ts";

export type LobbyEventState =
  | { readonly status: "loading"; readonly event?: undefined }
  | { readonly status: "missing"; readonly event?: undefined }
  | { readonly status: "loaded"; readonly event: CalendarEventItem };

interface LoadedLobbyEvent {
  readonly eventId: string;
  readonly revision: number;
  readonly state: LobbyEventState;
}

/** Loads the event of a call and keeps it current with `revision`. */
export function useLobbyEvent(eventId: string, revision: number): LobbyEventState {
  const [loaded, setLoaded] = useState<LoadedLobbyEvent>();
  useEffect(() => {
    let isCurrent = true;
    void callDaemonRpc<CalendarEventItem | null>("calendar.getEvent", { eventId })
      .then((event) => {
        if (!isCurrent) return;
        const state: LobbyEventState =
          event === null ? { status: "missing" } : { status: "loaded", event };
        setLoaded({ eventId, revision, state });
      })
      .catch(() => {
        void 0;
      });
    return () => {
      isCurrent = false;
    };
  }, [eventId, revision]);
  return loaded?.eventId === eventId ? loaded.state : { status: "loading" };
}
