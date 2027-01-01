// @effect-diagnostics globalFetch:off
import { FILE_CUT_HEADER } from "@airdust/shared/files/fileTypes";

import { toFileUrl } from "../chat/messages/messageFiles.ts";

const MAX_ROWS = 1000;
const MAX_CELLS = 20_000;
const MAX_TEXT_LENGTH = 500_000;
const MAX_TABLE_LENGTH = 2_000_000;

/** Ends every line the same way. Old Mac files have only a carriage return there. */
function unifyLineEnds(text: string): string {
  return text.replace(/\r+\n?/g, (ends) => (ends.endsWith("\n") ? "\n" : "\n".repeat(ends.length)));
}

function createDecoder({ headers }: Response): TextDecoder {
  const [, charset] = /charset=([\w-]+)/.exec(headers.get("content-type") ?? "") ?? [];
  return new TextDecoder(charset);
}

interface ReadFileText {
  readonly text?: string;
  readonly isRefused: boolean;
}

/** Reads the text of a file, or says whether it was refused when there is none. */
export async function readFileText(
  itemId: string,
  partId: string,
  signal: AbortSignal,
): Promise<ReadFileText> {
  const response = await fetch(toFileUrl(itemId, partId, "whole"), { signal });
  if (!response.ok) return { isRefused: response.status === 403 };
  const text = createDecoder(response).decode(await response.arrayBuffer());
  return { text, isRefused: false };
}

/** The first part of a text file. */
export interface FileStart {
  readonly text: string;
  readonly isCut: boolean;
}

/** Leaves out the end of a text too long to show. */
export function cutText(
  text: string,
  maxLength = MAX_TEXT_LENGTH,
): { readonly shown: string; readonly isCut: boolean } {
  const start = text.slice(0, maxLength).replace(/[\uD800-\uDBFF]$/, "");
  const shown = unifyLineEnds(start);
  return { shown, isCut: text.length > maxLength };
}

const QUOTED_CELL = /(?<=^|[,;\t\n])"[^"]*(?:""[^"]*)*"/g;

function findSeparator(text: string): string {
  const [firstLine = ""] = text.replace(QUOTED_CELL, "").split("\n", 1);
  const counted = [",", ";", "\t"].map((mark) => ({ mark, count: firstLine.split(mark).length }));
  return counted.reduce((most, next) => (next.count > most.count ? next : most)).mark;
}

interface TableCell {
  /** Where it starts in the text, which no other cell does. */
  readonly at: number;
  readonly text: string;
}

function endLastLine(text: string): string {
  return text === "" || text.endsWith("\n") ? text : `${text}\n`;
}

function cutTable(fileText: string, isStart: boolean) {
  const cut = cutText(fileText, MAX_TABLE_LENGTH);
  const isCut = isStart || cut.isCut;
  return { text: isCut ? cut.shown : endLastLine(cut.shown), isCut };
}

/** One cell and what ends it. In a cut text, a quoted cell without its end is not read at all. */
function buildCellPattern(separator: string, isCut: boolean): RegExp {
  const quoted = `"([^"]*(?:""[^"]*)*)"`;
  const withoutEnd = isCut ? `(?!"[^"]*(?:""[^"]*)*$)` : "";
  const plain = `${withoutEnd}([^${separator}\\n]*)`;
  return new RegExp(`(?:${quoted}|${plain})(${separator}|\\n)`, "gy");
}

/** Splits comma, semicolon or tab separated text into its first rows. */
export function readTable(
  fileText: string,
  isStart = false,
): {
  readonly rows: ReadonlyArray<ReadonlyArray<TableCell>>;
  readonly isCut: boolean;
} {
  const { text, isCut } = cutTable(fileText, isStart);
  const separator = findSeparator(text);
  const part = buildCellPattern(separator, isCut);
  const rows: Array<Array<TableCell>> = [];
  let row: Array<TableCell> = [];
  let readTo = 0;
  let cellCount = 0;
  while (readTo < text.length && rows.length < MAX_ROWS && cellCount < MAX_CELLS) {
    const match = part.exec(text);
    if (match === null) break;
    readTo = part.lastIndex;
    row.push({ at: match.index, text: match[1]?.replaceAll('""', '"') ?? match[2] ?? "" });
    cellCount += 1;
    if (match[3] === separator) continue;
    rows.push(row);
    row = [];
  }
  const isOnlyRow = rows.length === 0 && row.length > 0;
  return { rows: isOnlyRow ? [row] : rows, isCut: isCut || readTo < text.length };
}

/** A text file whose start is shown. */
export interface StartedFile {
  readonly itemId: string;
  readonly partId: string;
  readonly isTable: boolean;
}

/**
 * Reads the start of a file, or nothing of one that is refused or has no rows or lines. Throws when
 * the file may be there the next time.
 */
export async function readFileStart(file: StartedFile): Promise<FileStart | undefined> {
  const response = await fetch(toFileUrl(file.itemId, file.partId, "start"));
  if (response.status >= 500) throw new Error("The file could not be read now");
  if (!response.ok) return undefined;
  const bytes = await response.arrayBuffer();
  const isCut = response.headers.has(FILE_CUT_HEADER);
  const text = createDecoder(response).decode(bytes, { stream: isCut });
  const isEmpty = text.trim() === "" || (file.isTable && readTable(text, isCut).rows.length === 0);
  return isEmpty ? undefined : { text, isCut };
}
