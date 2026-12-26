import type { DatabaseSync } from "node:sqlite";

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { NoteAttachmentContent } from "./noteContent.ts";
import type { NoteAttachmentRef } from "./noteRuns.ts";
import { decodeNoteTable } from "./noteTable.ts";

/** How Apple Notes marks a table inside a note. */
export const TABLE_UTI = "com.apple.notes.table";
const INLINE_TEXT_UTI = "com.apple.notes.inlinetextattachment";
const WEB_PAGE_UTI = "public.url";
const DRAWING_UTI_PATTERN = /^com\.apple\.(drawing|paper)(\.\d+)?$/;
const PICTURE_UTI_PATTERN =
  /^(public\.(image|jpeg|png|heic|heif|tiff|webp)|com\.compuserve\.gif|org\.webmproject\.webp)$/;

interface AttachmentRow {
  readonly pk: number;
  readonly id: string;
  readonly title: string | null;
  readonly url: string | null;
}

/** Lists the columns of the table that holds folders, notes and attachments, which differ by macOS. */
export function readObjectColumns(db: DatabaseSync): ReadonlySet<string> {
  const rows = sqlAll<{ readonly name: string }>(db, `PRAGMA table_info(ZICCLOUDSYNCINGOBJECT)`);
  return new Set(rows.map((row) => row.name));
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
            ${firstPresent(names.map((name) => `nullif(trim(${name}), '')`))} AS title,
            ${columns.has("ZURLSTRING") ? "a.ZURLSTRING" : "NULL"} AS url
     FROM ZICCLOUDSYNCINGOBJECT a ${mediaJoin}
     WHERE a.ZIDENTIFIER IS NOT NULL
       AND ${firstPresent(kinds.map((name) => `a.${name}`))} IS NOT NULL`,
  );
  return new Map(rows.map((row) => [row.id, row]));
}

function readTable(
  db: DatabaseSync,
  columns: ReadonlySet<string>,
  attachmentPk: number,
): NoteAttachmentContent | undefined {
  const source = ["ZMERGEABLEDATA1", "ZMERGEABLEDATA"].filter((name) => columns.has(name));
  if (source.length === 0) return { text: "[table]" };
  const row = sqlGet<{ readonly data: Uint8Array | null }>(
    db,
    `SELECT ${firstPresent(source)} AS data FROM ZICCLOUDSYNCINGOBJECT WHERE Z_PK = ?`,
    attachmentPk,
  );
  if (row === undefined || row.data === null) return undefined;
  try {
    const rows = decodeNoteTable(row.data);
    return rows.length === 0 ? { text: "[table]" } : { block: { kind: "table", spans: [], rows } };
  } catch {
    return undefined;
  }
}

function describeFile({ typeUti }: NoteAttachmentRef, { id, title }: AttachmentRow) {
  if (DRAWING_UTI_PATTERN.test(typeUti)) {
    return { kind: "picture", spans: [], file: { id, name: title ?? "Drawing" } } as const;
  }
  if (PICTURE_UTI_PATTERN.test(typeUti)) {
    return { kind: "picture", spans: [], file: { id, name: title ?? "Picture" } } as const;
  }
  return { kind: "file", spans: [], file: { id, name: title ?? "Attachment" } } as const;
}

/**
 * Reads attachments for the notes being read, or returns undefined for one that is not in the store
 * yet. Their rows are only loaded when one needs them.
 */
export function createAttachmentReader(db: DatabaseSync, columns: ReadonlySet<string>) {
  let attachments: ReadonlyMap<string, AttachmentRow> | undefined;
  return (ref: NoteAttachmentRef): NoteAttachmentContent | undefined => {
    attachments ??= loadAttachments(db, columns);
    const attachment = attachments.get(ref.id);
    if (attachment === undefined) return undefined;
    if (ref.typeUti === TABLE_UTI) return readTable(db, columns, attachment.pk);
    if (ref.typeUti.startsWith(INLINE_TEXT_UTI)) {
      return { text: attachment.title ?? "[attachment]" };
    }
    if (ref.typeUti === WEB_PAGE_UTI && attachment.url !== null) {
      const { url, title } = attachment;
      return { block: { kind: "text", spans: [{ text: title ?? url, href: url }] } };
    }
    return { block: describeFile(ref, attachment) };
  };
}
