import { useState } from "react";

import type { CalendarEventItem } from "./workspaceTypes.ts";

interface ShownEvent {
  readonly isOpen: boolean;
  readonly event: CalendarEventItem | null | undefined;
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
  loadedEvent: CalendarEventItem | null | undefined,
): ShownEvent {
  const [shown, setShown] = useState<ShownEvent>({
    isOpen: false,
    event: undefined,
    openCount: 0,
    contentKey: "",
  });
  const isOpen = isWanted && (loadedEvent !== undefined || shown.isOpen);
  const event = isWanted && loadedEvent !== undefined ? loadedEvent : shown.event;
  if (isOpen === shown.isOpen && event === shown.event) return shown;
  const isOpening = isOpen && !shown.isOpen;
  const openCount = shown.openCount + (isOpening ? 1 : 0);
  const keepsContent = !isOpening && event?.id === undefined;
  const contentKey = keepsContent ? shown.contentKey : `${String(openCount)} ${event?.id ?? ""}`;
  const next = { isOpen, event, openCount, contentKey };
  setShown(next);
  return next;
}
