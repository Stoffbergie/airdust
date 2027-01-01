import { useCallback, useState } from "react";

export const SHOW_ALL = "All";

/** What is picked in Reminders. */
export interface RemindersPlace {
  readonly list: string;
  readonly showCompleted: boolean;
}

/** Keeps where the person was in Notes and Reminders while another section is open. */
export function useLibraryPlaces() {
  const [openNoteId, setOpenNoteId] = useState<string | null>(null);
  const [remindersPlace, setRemindersPlace] = useState<RemindersPlace>({
    list: SHOW_ALL,
    showCompleted: false,
  });
  const changeRemindersPlace = useCallback(
    (patch: Partial<RemindersPlace>) => setRemindersPlace((prev) => ({ ...prev, ...patch })),
    [],
  );
  return { openNoteId, setOpenNoteId, remindersPlace, changeRemindersPlace };
}
