import { createContext } from "react";

import type { EventFormTarget } from "./eventForm.ts";
import type { EventFormContext } from "./useEventForm.ts";

/** What an event form needs from the app when it opens somewhere else than in the calendar. */
export interface EventFormApp {
  readonly context: EventFormContext;
  readonly canWrite: boolean;
  readonly onAllowWriteback: () => Promise<boolean>;
  /** Switches a calendar on, so that what was added to it can be seen. */
  readonly onShowCalendar: (accountId: string) => void;
  /** Goes on in the large form, and says in which calendar the event was saved there. */
  readonly onOpenLarge: (target: EventFormTarget, onSaved: (accountId: string) => void) => void;
}

export const EventFormAppContext = createContext<EventFormApp | undefined>(undefined);
