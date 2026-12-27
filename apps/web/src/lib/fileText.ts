// @effect-diagnostics globalFetch:off
import { toFileUrl } from "./messageFiles.ts";

const MAX_ROWS = 1000;
const MAX_CELLS = 20_000;
const MAX_TEXT_LENGTH = 500_000;
const MAX_TABLE_LENGTH = 2_000_000;

/** Reads UTF-16 and UTF-8, and else the letters Excel on Windows writes. */
function decodeText(bytes: ArrayBuffer): string {
  const [first, second] = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (first === 0xff && second === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Ends every line the same way. Old Mac files have only a carriage return there. */
function unifyLineEnds(text: string): string {
  return text.replace(/\r+\n?/g, (ends) => (ends.endsWith("\n") ? "\n" : "\n".repeat(ends.length)));
}

/** Reads the text of a file, or nothing when it cannot be shown. */
export async function readFileText(itemId: string, partId: string): Promise<string | null> {
  const response = await fetch(toFileUrl(itemId, partId, "whole"));
  return response.ok ? decodeText(await response.arrayBuffer()) : null;
}

/** Leaves out the end of a text too long to show. */
export function cutText(
  text: string,
  maxLength = MAX_TEXT_LENGTH,
): { readonly shown: string; readonly isCut: boolean } {
  const shown = unifyLineEnds(text.slice(0, maxLength));
  return { shown, isCut: text.length > maxLength };
}

function findSeparator(text: string): string {
  const [firstLine = ""] = text.split("\n", 1);
  const counted = [",", ";", "\t"].map((mark) => ({ mark, count: firstLine.split(mark).length }));
  return counted.reduce((most, next) => (next.count > most.count ? next : most)).mark;
}

interface TableCell {
  /** Where it starts in the text, which no other cell does. */
  readonly at: number;
  readonly text: string;
}

/** Splits comma, semicolon or tab separated text into its first rows. */
export function readTable(fileText: string): {
  readonly rows: ReadonlyArray<ReadonlyArray<TableCell>>;
  readonly isCut: boolean;
} {
  const { shown: text, isCut } = cutText(fileText, MAX_TABLE_LENGTH);
  const separator = findSeparator(text);
  const part = new RegExp(
    `(?:"([^"]*(?:""[^"]*)*)"|([^${separator}\\n]*))(${separator}|\\n|$)`,
    "gy",
  );
  const rows: Array<Array<TableCell>> = [];
  let row: Array<TableCell> = [];
  let readTo = 0;
  let cellCount = 0;
  while (readTo < text.length && rows.length < MAX_ROWS && cellCount < MAX_CELLS) {
    const match = part.exec(text);
    if (match === null) break;
    readTo = part.lastIndex;
    row.push({ at: match.index, text: match[1]?.replaceAll('""', '"') ?? match[2] ?? "" });
    if (match[3] === separator) continue;
    rows.push(row);
    cellCount += row.length;
    row = [];
  }
  if (row.length > 0) rows.push(row);
  return { rows, isCut: isCut || readTo < text.length };
}
