import { useCallback, useState } from "react";

import type { NoteSummaryView } from "./workspaceTypes.ts";

export const SHOW_ALL = "All";

/** The notes a search found, also by words further down in their text. */
export interface NoteMatches {
  readonly query: string;
  readonly notes: ReadonlyArray<NoteSummaryView>;
  readonly ids: ReadonlySet<string>;
}

/** What is typed, found, picked and open in Notes. */
export interface NotesPlace {
  readonly query: string;
  readonly matches: NoteMatches | null;
  readonly folder: string;
  readonly openId: string | null;
}

/** What is picked in Reminders. */
export interface RemindersPlace {
  readonly list: string;
  readonly showCompleted: boolean;
}

/** Keeps where the person was in Notes and Reminders while another section is open. */
export function useLibraryPlaces() {
  const [notesPlace, setNotesPlace] = useState<NotesPlace>({
    query: "",
    matches: null,
    folder: SHOW_ALL,
    openId: null,
  });
  const [remindersPlace, setRemindersPlace] = useState<RemindersPlace>({
    list: SHOW_ALL,
    showCompleted: false,
  });
  const changeNotesPlace = useCallback(
    (patch: Partial<NotesPlace>) => setNotesPlace((prev) => ({ ...prev, ...patch })),
    [],
  );
  const changeRemindersPlace = useCallback(
    (patch: Partial<RemindersPlace>) => setRemindersPlace((prev) => ({ ...prev, ...patch })),
    [],
  );
  return { notesPlace, changeNotesPlace, remindersPlace, changeRemindersPlace };
}
