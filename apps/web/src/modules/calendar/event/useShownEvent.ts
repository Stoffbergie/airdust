import { useState } from "react";

import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";

interface ShownEvent {
  readonly isOpen: boolean;
  readonly event: CalendarEventItem | null | undefined;
  readonly eventId: string;
  readonly openCount: number;
  /** Stays the same while one event is open, also once that event is gone from the calendar. */
  readonly contentKey: string;
}

/**
 * What the event drawer holds. It opens once its event is loaded, keeps the event it has until the
 * next one is there, and keeps it while it slides away.
 */
export function useShownEvent(
  isWanted: boolean,
  wantedId: string,
  loadedEvent: CalendarEventItem | null | undefined,
): ShownEvent {
  const [shown, setShown] = useState<ShownEvent>({
    isOpen: false,
    event: undefined,
    eventId: "",
    openCount: 0,
    contentKey: "",
  });
  const isLoaded = isWanted && loadedEvent !== undefined;
  const isOpen = isWanted && (isLoaded || shown.isOpen);
  const event = isLoaded ? loadedEvent : shown.event;
  const eventId = isLoaded ? wantedId : shown.eventId;
  if (isOpen === shown.isOpen && event === shown.event && eventId === shown.eventId) return shown;
  const openCount = shown.openCount + (isOpen && !shown.isOpen ? 1 : 0);
  const contentKey = `${String(openCount)} ${eventId}`;
  const next = { isOpen, event, eventId, openCount, contentKey };
  setShown(next);
  return next;
}
