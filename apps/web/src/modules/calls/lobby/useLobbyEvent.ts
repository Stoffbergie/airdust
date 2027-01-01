import { useEffect, useEffectEvent, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";

import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";

export type LobbyEventState =
  /** There is no event, or it could not be read. */
  | { readonly status: "none"; readonly event?: undefined }
  | { readonly status: "loading"; readonly event?: undefined }
  | { readonly status: "missing"; readonly event?: undefined }
  | { readonly status: "loaded"; readonly event: CalendarEventItem };

interface LoadedLobbyEvent {
  readonly eventId: string;
  readonly revision: number;
  readonly state: LobbyEventState;
}

/** Loads the event of a call and keeps it current with `revision`. */
export function useLobbyEvent(eventId: string | undefined, revision: number): LobbyEventState {
  const [loaded, setLoaded] = useState<LoadedLobbyEvent>();
  useEffect(() => {
    if (eventId === undefined) return;
    let isCurrent = true;
    void callDaemonRpc<CalendarEventItem | null>("calendar.getEvent", { eventId })
      .then((event) => {
        if (!isCurrent) return;
        const state: LobbyEventState =
          event === null ? { status: "missing" } : { status: "loaded", event };
        setLoaded({ eventId, revision, state });
      })
      .catch(() => {
        if (!isCurrent) return;
        const unread: LoadedLobbyEvent = { eventId, revision, state: { status: "none" } };
        setLoaded((before) => (before?.eventId === eventId ? before : unread));
      });
    return () => {
      isCurrent = false;
    };
  }, [eventId, revision]);
  if (eventId === undefined) return { status: "none" };
  return loaded?.eventId === eventId ? loaded.state : { status: "loading" };
}

/** Gives a function that does `act` at once, or as soon as the event has been read. */
export function useOnceRead({ status }: LobbyEventState, act: () => void): () => void {
  const [isWaiting, setIsWaiting] = useState(false);
  const isReading = status === "loading";
  const actNow = useEffectEvent(act);
  useEffect(() => {
    if (isWaiting && !isReading) actNow();
  }, [isWaiting, isReading]);
  return isReading ? () => setIsWaiting(true) : act;
}
