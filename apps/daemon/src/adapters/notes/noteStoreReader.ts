// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as NodeZlib from "node:zlib";

import { sqlAll } from "../../store/queryRows.ts";

/** Decoded Apple Note extracted read-only from `NoteStore.sqlite` (`ZDATA` gzip + protobuf). */
export interface DecodedAppleNote {
  readonly id: string;
  readonly folderKey: string;
  readonly folderName: string;
  readonly title: string;
  readonly bodyText: string;
  readonly snippet: string;
  readonly updatedAtMs: number;
  readonly locked: boolean;
  readonly checklistDone: number;
  readonly checklistTotal: number;
  readonly unsupportedBlocks: number;
}

const CORE_DATA_EPOCH_MS = Date.UTC(2001, 0, 1);
const DEFAULT_NOTES_DB = NodePath.join(
  NodeOS.homedir(),
  "Library",
  "Group Containers",
  "group.com.apple.notes",
  "NoteStore.sqlite",
);

function readVarint(
  buf: Uint8Array,
  start: number,
): { readonly val: number; readonly next: number } {
  let val = 0;
  let shift = 0;
  let pos = start;
  while (pos < buf.length && shift < 35) {
    const byte = buf[pos] ?? 0;
    val |= (byte & 0x7f) << shift;
    pos += 1;
    if ((byte & 0x80) === 0) {
      break;
    }
    shift += 7;
  }
  return { val, next: pos };
}

function skipField(buf: Uint8Array, wireType: number, pos: number): number {
  if (wireType === 0) return readVarint(buf, pos).next;
  if (wireType === 1) return pos + 8;
  if (wireType === 2) {
    const len = readVarint(buf, pos);
    return len.next + len.val;
  }
  if (wireType === 5) return pos + 4;
  return buf.length;
}

function parseTodoMessage(buf: Uint8Array): boolean {
  let pos = 0;
  while (pos < buf.length) {
    const tag = readVarint(buf, pos);
    const field = tag.val >>> 3;
    const wire = tag.val & 7;
    if (field === 2 && wire === 0) {
      const done = readVarint(buf, tag.next);
      return done.val !== 0;
    }
    pos = skipField(buf, wire, tag.next);
  }
  return false;
}

function parseAttributeRun(buf: Uint8Array): { readonly isTodo: boolean; readonly done: boolean } {
  let pos = 0;
  while (pos < buf.length) {
    const tag = readVarint(buf, pos);
    const field = tag.val >>> 3;
    const wire = tag.val & 7;
    if (field === 2 && wire === 2) {
      const len = readVarint(buf, tag.next);
      const para = buf.subarray(len.next, len.next + len.val);
      let pPos = 0;
      while (pPos < para.length) {
        const pTag = readVarint(para, pPos);
        const pField = pTag.val >>> 3;
        const pWire = pTag.val & 7;
        if (pField === 5 && pWire === 2) {
          const tLen = readVarint(para, pTag.next);
          return {
            isTodo: true,
            done: parseTodoMessage(para.subarray(tLen.next, tLen.next + tLen.val)),
          };
        }
        pPos = skipField(para, pWire, pTag.next);
      }
      pos = len.next + len.val;
    } else {
      pos = skipField(buf, wire, tag.next);
    }
  }
  return { isTodo: false, done: false };
}

function decodeNoteDocumentMessage(doc: Uint8Array): {
  readonly text: string;
  readonly checklistDone: number;
  readonly checklistTotal: number;
  readonly unsupportedBlocks: number;
} {
  let pos = 0;
  let text = "";
  let checklistDone = 0;
  let checklistTotal = 0;
  let unsupportedBlocks = 0;

  while (pos < doc.length) {
    const tag = readVarint(doc, pos);
    const field = tag.val >>> 3;
    const wire = tag.val & 7;
    if (field === 2 && wire === 2) {
      const len = readVarint(doc, tag.next);
      text = Buffer.from(doc.subarray(len.next, len.next + len.val)).toString("utf8");
      pos = len.next + len.val;
    } else if (field === 5 && wire === 2) {
      const len = readVarint(doc, tag.next);
      const run = parseAttributeRun(doc.subarray(len.next, len.next + len.val));
      if (run.isTodo) {
        checklistTotal += 1;
        if (run.done) checklistDone += 1;
      }
      pos = len.next + len.val;
    } else {
      if (wire === 2) unsupportedBlocks += 1;
      pos = skipField(doc, wire, tag.next);
    }
  }
  const objectPlaceholders = (text.match(/\ufffc/g) ?? []).length;
  return {
    text: text.replace(/\ufffc/g, "[attachment]"),
    checklistDone,
    checklistTotal,
    unsupportedBlocks: unsupportedBlocks + objectPlaceholders,
  };
}

/**
 * Decodes a gzipped `com.apple.notes.ICNote` `ZDATA` blob defensively without crashing on unknown
 * tags.
 */
export function decodeAppleNoteZData(zdata: Uint8Array): {
  readonly text: string;
  readonly checklistDone: number;
  readonly checklistTotal: number;
  readonly unsupportedBlocks: number;
} {
  const buf = Buffer.from(zdata.buffer, zdata.byteOffset, zdata.byteLength);
  const raw =
    buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b ? NodeZlib.gunzipSync(buf) : buf;
  let pos = 0;
  while (pos < raw.length) {
    const tag = readVarint(raw, pos);
    const field = tag.val >>> 3;
    const wire = tag.val & 7;
    if (field === 2 && wire === 2) {
      const len = readVarint(raw, tag.next);
      const inner = raw.subarray(len.next, len.next + len.val);
      let iPos = 0;
      while (iPos < inner.length) {
        const iTag = readVarint(inner, iPos);
        if (iTag.val >>> 3 === 3 && (iTag.val & 7) === 2) {
          const dLen = readVarint(inner, iTag.next);
          return decodeNoteDocumentMessage(inner.subarray(dLen.next, dLen.next + dLen.val));
        }
        iPos = skipField(inner, iTag.val & 7, iTag.next);
      }
      return decodeNoteDocumentMessage(inner);
    }
    pos = skipField(raw, wire, tag.next);
  }
  return { text: "", checklistDone: 0, checklistTotal: 0, unsupportedBlocks: 0 };
}

interface RawNoteRow {
  readonly id: string;
  readonly title: string;
  readonly folderName: string;
  readonly modSec: number;
  readonly locked: number;
  readonly zdata: Uint8Array | null;
}

function safeDecodeNoteZData(zdata: Uint8Array): {
  readonly text: string;
  readonly checklistDone: number;
  readonly checklistTotal: number;
  readonly unsupportedBlocks: number;
} {
  try {
    return decodeAppleNoteZData(zdata);
  } catch {
    return { text: "", checklistDone: 0, checklistTotal: 0, unsupportedBlocks: 1 };
  }
}

function mapNoteRow(row: RawNoteRow): DecodedAppleNote {
  const updatedAtMs = CORE_DATA_EPOCH_MS + Math.round(row.modSec * 1000);
  const folderKey = row.folderName.toLowerCase().replace(/\s+/g, "-");
  if (row.locked === 1 || row.zdata === null) {
    return {
      id: row.id,
      folderKey,
      folderName: row.folderName,
      title: row.title,
      bodyText: row.locked === 1 ? "Locked note (encrypted on disk)" : "",
      snippet: row.locked === 1 ? "Locked note" : row.title,
      updatedAtMs,
      locked: row.locked === 1,
      checklistDone: 0,
      checklistTotal: 0,
      unsupportedBlocks: 0,
    };
  }
  const decoded = safeDecodeNoteZData(row.zdata);
  const lines = decoded.text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const snippet = lines.slice(1).join(" · ").slice(0, 140) || lines[0] || row.title;
  return {
    id: row.id,
    folderKey,
    folderName: row.folderName,
    title: row.title,
    bodyText: decoded.text,
    snippet,
    updatedAtMs,
    locked: false,
    checklistDone: decoded.checklistDone,
    checklistTotal: decoded.checklistTotal,
    unsupportedBlocks: decoded.unsupportedBlocks,
  };
}

/** Reads non-deleted Apple Notes strictly read-only from `NoteStore.sqlite`. */
export function readAppleNotes(notesDbPath = DEFAULT_NOTES_DB): Array<DecodedAppleNote> {
  if (!NodeFS.existsSync(notesDbPath)) {
    return [];
  }
  let db: DatabaseSync;
  try {
    db = new DatabaseSync(notesDbPath, { readOnly: true, timeout: 2000 });
  } catch {
    return [];
  }
  try {
    const hasCore =
      db
        .prepare(
          `SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ZICCLOUDSYNCINGOBJECT'`,
        )
        .get() !== undefined &&
      db
        .prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'ZICNOTEDATA'`)
        .get() !== undefined;
    if (!hasCore) {
      return [];
    }
    const rows = sqlAll<RawNoteRow>(
      db,
      `SELECT coalesce(n.ZIDENTIFIER, cast(n.Z_PK as TEXT)) AS id,
              coalesce(n.ZTITLE1, 'Untitled') AS title,
              coalesce(f.ZTITLE2, 'Notes') AS folderName,
              coalesce(n.ZMODIFICATIONDATE1, 0) AS modSec,
              coalesce(n.ZISPASSWORDPROTECTED, 0) AS locked,
              d.ZDATA AS zdata
       FROM ZICCLOUDSYNCINGOBJECT n
       LEFT JOIN ZICCLOUDSYNCINGOBJECT f ON f.Z_PK = n.ZFOLDER
       LEFT JOIN ZICNOTEDATA d ON d.ZNOTE = n.Z_PK
       WHERE n.ZTITLE1 IS NOT NULL AND coalesce(n.ZMARKEDFORDELETION, 0) = 0
       ORDER BY n.ZMODIFICATIONDATE1 DESC
       LIMIT 200`,
    );
    return rows.map(mapNoteRow);
  } catch {
    return [];
  } finally {
    db.close();
  }
}
