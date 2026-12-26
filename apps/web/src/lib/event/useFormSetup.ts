// @effect-diagnostics globalTimers:off
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type {
  CalendarAttachedItem,
  CalendarPlaceView,
  MailCalendarView,
  MeetingCalendarView,
  MeetingView,
} from "@airdust/contracts";

/** What the form asks for once, when it opens. */
export interface FormSetup {
  /** The calendars that invite people through Teams, and those that do it by mail. */
  readonly calendars: ReadonlyArray<MeetingCalendarView>;
  readonly mailCalendars: ReadonlyArray<MailCalendarView>;
  readonly places: ReadonlyArray<CalendarPlaceView>;
  /** What can be done with the edited event for the people in it. */
  readonly meeting?: MeetingView | undefined;
  readonly attached: ReadonlyArray<CalendarAttachedItem>;
}

const PLACES_RETRY_MS = 5000;

interface CoreSetup {
  readonly calendars: ReadonlyArray<MeetingCalendarView>;
  readonly mailCalendars: ReadonlyArray<MailCalendarView>;
  readonly meeting?: MeetingView | undefined;
  readonly attached: ReadonlyArray<CalendarAttachedItem>;
}

async function loadCoreSetup(
  eventId: string | undefined,
  loadMeeting: boolean,
): Promise<CoreSetup> {
  const eventInput = { eventId };
  const [calendars, mailCalendars, meeting, attached] = await Promise.all([
    callDaemonRpc<ReadonlyArray<MeetingCalendarView>>("meetings.listCalendars"),
    callDaemonRpc<ReadonlyArray<MailCalendarView>>("meetings.listMailCalendars"),
    eventId === undefined || !loadMeeting
      ? undefined
      : callDaemonRpc<MeetingView>("meetings.get", eventInput),
    eventId === undefined
      ? []
      : callDaemonRpc<ReadonlyArray<CalendarAttachedItem>>("calendar.listAttached", eventInput),
  ]);
  return { calendars, mailCalendars, meeting, attached };
}

function useFormPlaces(): ReadonlyArray<CalendarPlaceView> {
  const [state, setState] = useState<{
    readonly places?: ReadonlyArray<CalendarPlaceView> | undefined;
    readonly hasFailed: boolean;
  }>({ hasFailed: false });
  useEffect(() => {
    if (state.places !== undefined) return;
    if (state.hasFailed) {
      const retryNow = () => setState({ hasFailed: false });
      const timer = setTimeout(retryNow, PLACES_RETRY_MS);
      window.addEventListener("online", retryNow, { once: true });
      return () => {
        clearTimeout(timer);
        window.removeEventListener("online", retryNow);
      };
    }
    let isCurrent = true;
    void callDaemonRpc<ReadonlyArray<CalendarPlaceView>>("calendar.listPlaces")
      .then((places) => {
        if (isCurrent) setState({ places, hasFailed: false });
      })
      .catch(() => {
        if (isCurrent) setState({ hasFailed: true });
      });
    return () => {
      isCurrent = false;
    };
  }, [state.places, state.hasFailed]);
  return state.places ?? [];
}

/**
 * Loads the calendars that can invite people, the places of earlier events and what is attached. An
 * event cannot be saved until setup loads, so invites are never dropped silently.
 */
export function useFormSetup(eventId: string | undefined, loadMeeting = eventId !== undefined) {
  const [state, setState] = useState<{
    readonly core?: CoreSetup | undefined;
    readonly hasFailed: boolean;
  }>({ hasFailed: false });
  const places = useFormPlaces();
  useEffect(() => {
    if (state.core !== undefined || state.hasFailed) return;
    let isCurrent = true;
    void loadCoreSetup(eventId, loadMeeting)
      .then((loaded) => {
        if (isCurrent) setState({ core: loaded, hasFailed: false });
      })
      .catch(() => {
        if (isCurrent) setState({ hasFailed: true });
      });
    return () => {
      isCurrent = false;
    };
  }, [eventId, loadMeeting, state.core, state.hasFailed]);
  return {
    setup: state.core === undefined ? undefined : { ...state.core, places },
    hasFailed: state.hasFailed,
    retry: () => setState({ hasFailed: false }),
  };
}
