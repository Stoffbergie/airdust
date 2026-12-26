// @effect-diagnostics nodeBuiltinImport:off
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import { createAttachmentReader, readObjectColumns, TABLE_UTI } from "./noteAttachments.ts";
import { decodeNoteContent, type NoteAttachmentContent } from "./noteContent.ts";
import type { NoteAttachmentRef } from "./noteRuns.ts";

/** What the note list knows about a note before its body is read. */
export interface AppleNoteSummary {
  readonly id: string;
  readonly folderKey: string;
  readonly folderName: string;
  readonly title: string;
  readonly updatedAtMs: number;
  readonly locked: boolean;
}

/**
 * Apple Note read from `NoteStore.sqlite`. A locked note never has a body. `isBodyMissing` means
 * Notes has not saved the text yet or it could not be read this time, and `isAttachmentMissing` the
 * same for something inside the text.
 */
export interface DecodedAppleNote extends AppleNoteSummary {
  readonly isBodyMissing: boolean;
  readonly isAttachmentMissing: boolean;
  /** The lines of the note, or empty when its body could not be read. */
  readonly blocksJson: string;
  readonly bodyText: string;
  readonly snippet: string;
  readonly checklistDone: number;
  readonly checklistTotal: number;
}

/** A folder in Apple Notes, including empty folders. */
export interface AppleNoteFolder {
  readonly key: string;
  readonly name: string;
  readonly accountName?: string | undefined;
}

/** Every current note, with the bodies of those that were asked for. */
export interface AppleNotesReadout {
  readonly folders: ReadonlyArray<AppleNoteFolder>;
  readonly notes: ReadonlyArray<AppleNoteSummary>;
  readonly changed: ReadonlyArray<DecodedAppleNote>;
}

interface NoteRow {
  readonly pk: number;
  readonly id: string;
  readonly title: string;
  readonly folderId: string | null;
  readonly folderName: string;
  readonly modSec: number;
  readonly locked: number;
}

const CORE_DATA_EPOCH_MS = Date.UTC(2001, 0, 1);
/** Where Apple Notes keeps its store. */
export const DEFAULT_NOTES_DB = NodePath.join(
  NodeOS.homedir(),
  "Library",
  "Group Containers",
  "group.com.apple.notes",
  "NoteStore.sqlite",
);

/** Lists notes, leaving out Recently Deleted and the drafts Quick Note keeps hidden. */
function listNoteRows(db: DatabaseSync, columns: ReadonlySet<string>): Array<NoteRow> {
  const hidden = [
    ...(columns.has("ZFOLDERTYPE") ? [`coalesce(f.ZFOLDERTYPE, 0) = 1`] : []),
    `coalesce(f.ZIDENTIFIER, '') LIKE 'TrashFolder%'`,
    ...(columns.has("ZISSYSTEMPAPER")
      ? [`(n.ZFOLDER IS NULL AND coalesce(n.ZISSYSTEMPAPER, 0) = 1)`]
      : []),
  ];
  return sqlAll<NoteRow>(
    db,
    `SELECT n.Z_PK AS pk,
            coalesce(n.ZIDENTIFIER, cast(n.Z_PK as TEXT)) AS id,
            n.ZTITLE1 AS title,
            coalesce(f.ZIDENTIFIER, cast(f.Z_PK as TEXT)) AS folderId,
            coalesce(f.ZTITLE2, 'Notes') AS folderName,
            coalesce(n.ZMODIFICATIONDATE1, 0) AS modSec,
            coalesce(n.ZISPASSWORDPROTECTED, 0) AS locked
     FROM ZICCLOUDSYNCINGOBJECT n
     LEFT JOIN ZICCLOUDSYNCINGOBJECT f ON f.Z_PK = n.ZFOLDER
     WHERE n.ZTITLE1 IS NOT NULL AND coalesce(n.ZMARKEDFORDELETION, 0) = 0
       AND NOT (${hidden.join(" OR ")})
     ORDER BY n.ZMODIFICATIONDATE1 DESC`,
  );
}

function toSummary(row: NoteRow): AppleNoteSummary {
  return {
    id: row.id,
    folderKey: `folder:${row.folderId ?? ""}`,
    folderName: row.folderName,
    title: row.title,
    updatedAtMs: CORE_DATA_EPOCH_MS + Math.round(row.modSec * 1000),
    locked: row.locked === 1,
  };
}

function decodeNoteRow(
  db: DatabaseSync,
  row: NoteRow,
  readAttachment: (ref: NoteAttachmentRef) => NoteAttachmentContent | undefined,
): DecodedAppleNote {
  const summary = toSummary(row);
  const empty = {
    ...summary,
    blocksJson: "",
    bodyText: "",
    snippet: "",
    checklistDone: 0,
    checklistTotal: 0,
    isAttachmentMissing: false,
  };
  if (summary.locked) return { ...empty, snippet: "Locked note", isBodyMissing: false };
  const data = sqlGet<{ readonly data: Uint8Array | null }>(
    db,
    `SELECT ZDATA AS data FROM ZICNOTEDATA WHERE ZNOTE = ?`,
    row.pk,
  )?.data;
  if (data === undefined || data === null) return { ...empty, isBodyMissing: true };
  let isAttachmentMissing = false;
  const readOrMark = (ref: NoteAttachmentRef): NoteAttachmentContent => {
    const content = readAttachment(ref);
    if (content !== undefined) return content;
    isAttachmentMissing = true;
    return { text: ref.typeUti === TABLE_UTI ? "[table]" : "[attachment]" };
  };
  try {
    const { blocks, text, ...progress } = decodeNoteContent(data, row.title, readOrMark);
    return {
      ...summary,
      ...progress,
      blocksJson: JSON.stringify(blocks),
      bodyText: text,
      isBodyMissing: false,
      isAttachmentMissing,
    };
  } catch {
    return { ...empty, isBodyMissing: true };
  }
}

function listFolders(db: DatabaseSync, columns: ReadonlySet<string>): Array<AppleNoteFolder> {
  const hidden = [
    ...(columns.has("ZFOLDERTYPE") ? [`coalesce(f.ZFOLDERTYPE, 0) = 1`] : []),
    `coalesce(f.ZIDENTIFIER, '') LIKE 'TrashFolder%'`,
  ];
  const hasAccount = columns.has("ZACCOUNT") && columns.has("ZNAME");
  const accountSelect = hasAccount ? `, a.ZNAME AS accountName` : `, NULL AS accountName`;
  const accountJoin = hasAccount ? `LEFT JOIN ZICCLOUDSYNCINGOBJECT a ON a.Z_PK = f.ZACCOUNT` : ``;
  return sqlAll<{
    readonly folderId: string | null;
    readonly name: string;
    readonly accountName: string | null;
  }>(
    db,
    `SELECT coalesce(f.ZIDENTIFIER, cast(f.Z_PK as TEXT)) AS folderId, f.ZTITLE2 AS name${accountSelect}
     FROM ZICCLOUDSYNCINGOBJECT f ${accountJoin}
     WHERE f.ZTITLE2 IS NOT NULL AND coalesce(f.ZMARKEDFORDELETION, 0) = 0
       AND NOT (${hidden.join(" OR ")})`,
  ).map((row) => ({
    key: `folder:${row.folderId ?? ""}`,
    name: row.name,
    accountName: row.accountName ?? undefined,
  }));
}

/**
 * Lists Apple Notes read-only and reads the bodies `needsBody` asks for. Throws when the store
 * cannot be read, so that a failed read is never mistaken for deleted notes.
 */
export function readAppleNotes(
  needsBody: (note: AppleNoteSummary) => boolean,
  notesDbPath: string,
): AppleNotesReadout {
  const db = new DatabaseSync(notesDbPath, { readOnly: true, timeout: 2000 });
  try {
    const columns = readObjectColumns(db);
    const folders = listFolders(db, columns);
    const rows = listNoteRows(db, columns);
    const readAttachment = createAttachmentReader(db, columns);
    return {
      folders,
      notes: rows.map(toSummary),
      changed: rows
        .filter((row) => needsBody(toSummary(row)))
        .map((row) => decodeNoteRow(db, row, readAttachment)),
    };
  } finally {
    db.close();
  }
}

/**
 * Finds the names of the folders in which Apple Notes keeps the originals of attachments. One that
 * has no original, such as a drawing, is not in the answer.
 */
export function findNoteMediaIds(
  notesDbPath: string,
  attachmentIds: ReadonlyArray<string>,
): ReadonlyMap<string, string> {
  const mediaIds = new Map<string, string>();
  if (attachmentIds.length === 0) return mediaIds;
  const db = new DatabaseSync(notesDbPath, { readOnly: true, timeout: 2000 });
  try {
    if (!readObjectColumns(db).has("ZMEDIA")) return mediaIds;
    for (const attachmentId of attachmentIds) {
      const media = sqlGet<{ readonly id: string }>(
        db,
        `SELECT m.ZIDENTIFIER AS id FROM ZICCLOUDSYNCINGOBJECT a
         JOIN ZICCLOUDSYNCINGOBJECT m ON m.Z_PK = a.ZMEDIA
         WHERE a.ZIDENTIFIER = ? AND coalesce(a.ZMARKEDFORDELETION, 0) = 0`,
        attachmentId,
      );
      if (media !== undefined) mediaIds.set(attachmentId, media.id);
    }
    return mediaIds;
  } finally {
    db.close();
  }
}
