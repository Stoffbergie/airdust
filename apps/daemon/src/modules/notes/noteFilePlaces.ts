import { localFixturePaths } from "../../madeUpData/fixtureBuilder.ts";
import { DEFAULT_NOTES_DB } from "./noteStoreReader.ts";

/** Where the files of notes are: those of Apple Notes, and those of notes made in Airdust. */
export interface NoteFilePlaces {
  readonly notesDbPath: string;
  readonly dataDir: string;
}

/** Finds where the files of notes are, which for sample notes is inside the data folder. */
export function findNoteFilePlaces(options: {
  readonly dataDir: string;
  readonly mode: "live" | "local-fixtures";
}): NoteFilePlaces {
  const { dataDir, mode } = options;
  const notesDbPath =
    mode === "local-fixtures" ? localFixturePaths(dataDir).notesDbPath : DEFAULT_NOTES_DB;
  return { dataDir, notesDbPath };
}
