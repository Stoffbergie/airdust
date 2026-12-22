// @effect-diagnostics nodeBuiltinImport:off
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import { decodeNoteContent, type NoteAttachmentRef } from "./noteContent.ts";
import { decodeNoteTable } from "./noteTable.ts";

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
  readonly bodyText: string;
  readonly snippet: string;
  readonly checklistDone: number;
  readonly checklistTotal: number;
}

/** Every current note, with the bodies of those that were asked for. */
export interface AppleNotesReadout {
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

interface AttachmentRow {
  readonly pk: number;
  readonly id: string;
  readonly title: string | null;
}

const CORE_DATA_EPOCH_MS = Date.UTC(2001, 0, 1);
const MAX_SNIPPET_LENGTH = 140;
const TABLE_UTI = "com.apple.notes.table";
/** Where Apple Notes keeps its store. */
export const DEFAULT_NOTES_DB = NodePath.join(
  NodeOS.homedir(),
  "Library",
  "Group Containers",
  "group.com.apple.notes",
  "NoteStore.sqlite",
);

function readColumnNames(db: DatabaseSync): ReadonlySet<string> {
  const rows = sqlAll<{ readonly name: string }>(db, `PRAGMA table_info(ZICCLOUDSYNCINGOBJECT)`);
  return new Set(rows.map((row) => row.name));
}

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
            f.ZIDENTIFIER AS folderId,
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

function firstPresent(expressions: ReadonlyArray<string>): string {
  return `coalesce(${[...expressions, "NULL", "NULL"].join(", ")})`;
}

/** Attachment names live in different columns per kind of attachment and macOS version. */
function loadAttachments(
  db: DatabaseSync,
  columns: ReadonlySet<string>,
): ReadonlyMap<string, AttachmentRow> {
  const kinds = ["ZTYPEUTI", "ZTYPEUTI1"].filter((name) => columns.has(name));
  if (kinds.length === 0) return new Map();
  const titles = ["ZALTTEXT", "ZTITLE", "ZFILENAME"].filter((name) => columns.has(name));
  const canReadMedia = columns.has("ZMEDIA") && columns.has("ZFILENAME");
  const names = [...titles.map((name) => `a.${name}`), ...(canReadMedia ? ["m.ZFILENAME"] : [])];
  const mediaJoin = canReadMedia ? `LEFT JOIN ZICCLOUDSYNCINGOBJECT m ON m.Z_PK = a.ZMEDIA` : "";
  const rows = sqlAll<AttachmentRow>(
    db,
    `SELECT a.Z_PK AS pk, a.ZIDENTIFIER AS id,
            ${firstPresent(names.map((name) => `nullif(trim(${name}), '')`))} AS title
     FROM ZICCLOUDSYNCINGOBJECT a ${mediaJoin}
     WHERE a.ZIDENTIFIER IS NOT NULL
       AND ${firstPresent(kinds.map((name) => `a.${name}`))} IS NOT NULL`,
  );
  return new Map(rows.map((row) => [row.id, row]));
}

function readTableText(
  db: DatabaseSync,
  columns: ReadonlySet<string>,
  attachmentPk: number,
): string | undefined {
  const source = ["ZMERGEABLEDATA1", "ZMERGEABLEDATA"].filter((name) => columns.has(name));
  if (source.length === 0) return "";
  const row = sqlGet<{ readonly data: Uint8Array | null }>(
    db,
    `SELECT ${firstPresent(source)} AS data FROM ZICCLOUDSYNCINGOBJECT WHERE Z_PK = ?`,
    attachmentPk,
  );
  if (row === undefined || row.data === null) return undefined;
  try {
    return decodeNoteTable(row.data);
  } catch {
    return undefined;
  }
}

/**
 * Describes attachments for the notes being read, or returns undefined for one that is not in the
 * store yet. Their rows are only loaded when one needs them.
 */
function createAttachmentDescriber(db: DatabaseSync, columns: ReadonlySet<string>) {
  let attachments: ReadonlyMap<string, AttachmentRow> | undefined;
  return (ref: NoteAttachmentRef): string | undefined => {
    attachments ??= loadAttachments(db, columns);
    const attachment = attachments.get(ref.id);
    if (attachment === undefined) return undefined;
    if (ref.typeUti === TABLE_UTI) {
      const tableText = readTableText(db, columns, attachment.pk);
      return tableText === "" ? "[table]" : tableText;
    }
    if (attachment.title === null) return "[attachment]";
    return ref.typeUti.startsWith("com.apple.notes.inlinetextattachment")
      ? attachment.title
      : `[${attachment.title}]`;
  };
}

function removeTitleLine(text: string, title: string): string {
  const [firstLine = "", ...rest] = text.split("\n");
  return firstLine.trim() === title.trim() ? rest.join("\n").replace(/^\n+/, "") : text;
}

function decodeNoteRow(
  db: DatabaseSync,
  row: NoteRow,
  describeAttachment: (ref: NoteAttachmentRef) => string | undefined,
): DecodedAppleNote {
  const summary = toSummary(row);
  const empty = {
    ...summary,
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
  const describeOrMark = (ref: NoteAttachmentRef): string => {
    const description = describeAttachment(ref);
    if (description !== undefined) return description;
    isAttachmentMissing = true;
    return ref.typeUti === TABLE_UTI ? "[table]" : "[attachment]";
  };
  try {
    const { text, checklistDone, checklistTotal } = decodeNoteContent(data, describeOrMark);
    const bodyText = removeTitleLine(text, row.title);
    const lines = bodyText.split("\n").map((line) => line.trim());
    const snippet = lines.filter((line) => line.length > 0).join(" · ");
    return {
      ...summary,
      bodyText,
      snippet: snippet.slice(0, MAX_SNIPPET_LENGTH),
      checklistDone,
      checklistTotal,
      isBodyMissing: false,
      isAttachmentMissing,
    };
  } catch {
    return { ...empty, isBodyMissing: true };
  }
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
    const columns = readColumnNames(db);
    const rows = listNoteRows(db, columns);
    const describeAttachment = createAttachmentDescriber(db, columns);
    return {
      notes: rows.map(toSummary),
      changed: rows
        .filter((row) => needsBody(toSummary(row)))
        .map((row) => decodeNoteRow(db, row, describeAttachment)),
    };
  } finally {
    db.close();
  }
}
