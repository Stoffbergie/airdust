import type { MacAppModule } from "../appModule.ts";
import { receiveNotePicture, serveNoteFileHttpRequest } from "./noteFileHttp.ts";
import { applyNoteSettings, isNoteFolderIncluded } from "./noteFolders.ts";
import { NOTE_RPC_HANDLERS } from "./noteRpcHandlers.ts";
import { DEFAULT_NOTES_DB } from "./noteStoreReader.ts";
import { removeDeletedNotes } from "./ownNoteFiles.ts";
import { syncChangedNotes, syncNotesFromDisk } from "./syncNotes.ts";

export const notesModule: MacAppModule = {
  id: "notes",
  listDatabases: () => [DEFAULT_NOTES_DB],
  syncChanged: syncChangedNotes,
  syncSamples: (store, { notesDbPath }) => syncNotesFromDisk(store, notesDbPath, true),
  clearUp: removeDeletedNotes,
  rpcHandlers: NOTE_RPC_HANDLERS,
  files: {
    path: "/api/note-files",
    serve: serveNoteFileHttpRequest,
    receive: receiveNotePicture,
  },
  folders: {
    isIncluded: ({ name, key }, { notes }, isFixture) =>
      isNoteFolderIncluded(name, notes, isFixture, key),
    applySettings: applyNoteSettings,
  },
};
