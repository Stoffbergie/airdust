// @effect-diagnostics globalDate:off
import { collectText, type CollectedText, readAttribute, walkXml } from "./xmlReader.ts";
import { openZip, type ReadPart } from "./zipFile.ts";

const DAY_MS = 86_400_000;
const MINUTES_PER_DAY = 1440;
/** Day zero of most files, and of those that older versions for the Mac made. */
const DAY_ZERO_MS = Date.UTC(1899, 11, 30);
const MAC_DAY_ZERO_MS = Date.UTC(1904, 0, 1);
/** Formats that Excel has by itself, some of which only write a date in Asian languages. */
const DATE_FORMAT_IDS = [14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 47].concat(
  [27, 28, 29, 30, 31, 32, 33, 34, 35, 36],
  [50, 51, 52, 53, 54, 55, 56, 57, 58],
);
const ELAPSED_FORMAT_ID = 46;
const MAX_COLUMNS = 16_384;
const MAX_FORMAT_LENGTH = 255;
const MAX_CELL_LENGTH = 32_767;
/** Longer than any row somebody reads. Many cells can point to the same long text. */
const MAX_ROW_LENGTH = 200_000;

/** Excel writes some letters as `_x000D_`, which is this much longer than the letter. */
const ESCAPED_LETTER_LENGTH = 7;

const readEscapedLetters = (text: string) =>
  text
    .slice(0, MAX_CELL_LENGTH * ESCAPED_LETTER_LENGTH)
    .replace(/_x([\dA-F]{4})_/gi, (_, code: string) =>
      String.fromCharCode(Number.parseInt(code, 16)),
    );

/** Collects the pieces of a cell, up to the length a cell can have. */
class CellText {
  private pieces: Array<string> = [];
  private length = 0;

  add(read: () => string): void {
    if (this.length >= MAX_CELL_LENGTH) return;
    const piece = readEscapedLetters(read());
    this.pieces.push(piece);
    this.length += piece.length;
  }

  /** Gives the text on one line and starts with the next cell. */
  take(): string {
    const text = this.pieces.join("").slice(0, MAX_CELL_LENGTH).replace(/\s+/g, " ");
    this.pieces = [];
    this.length = 0;
    return text;
  }
}

/** What a number stands for: a moment, or how long something took. */
type TimeKind = "date" | "elapsed";

/** Goes by the letters of a number format, apart from words in it and what fills up the cell. */
function findTimeKind(code: string): TimeKind | undefined {
  const format = code.slice(0, MAX_FORMAT_LENGTH).replace(/"[^"]*"|[\\*_]./g, "");
  if (/\[[hms]+\]/i.test(format)) return "elapsed";
  return /[dhmsy]/i.test(format.replace(/\[[^\]]*\]/g, "")) ? "date" : undefined;
}

/** Lists for each style of a cell whether its number stands for a time. */
async function readTimeStyles(styles: string): Promise<ReadonlyArray<TimeKind | undefined>> {
  const kinds = new Map<number, TimeKind | undefined>(DATE_FORMAT_IDS.map((id) => [id, "date"]));
  kinds.set(ELAPSED_FORMAT_ID, "elapsed");
  const timeStyles: Array<TimeKind | undefined> = [];
  let isInCellFormats = false;
  await walkXml(styles, {
    onOpen: (name, tag) => {
      const id = Number(readAttribute(tag, "numFmtId"));
      if (name === "numFmt") kinds.set(id, findTimeKind(readAttribute(tag, "formatCode") ?? ""));
      if (name === "cellXfs") isInCellFormats = true;
      if (name === "xf" && isInCellFormats) timeStyles.push(kinds.get(id));
    },
    onClose: (name) => {
      if (name === "cellXfs") isInCellFormats = false;
    },
  });
  return timeStyles;
}

/** Reads the texts the cells point to, without the reading aid that Japanese can have above it. */
async function readSharedTexts(xml: string): Promise<ReadonlyArray<string>> {
  const texts: Array<string> = [];
  const cell = new CellText();
  let isInRun = false;
  let isInAid = false;
  await walkXml(xml, {
    onOpen: (name) => {
      if (name === "t") isInRun = true;
      if (name === "rPh") isInAid = true;
    },
    onText: (read) => {
      if (isInRun && !isInAid) cell.add(read);
    },
    onClose: (name) => {
      if (name === "t") isInRun = false;
      if (name === "rPh") isInAid = false;
      if (name === "si") texts.push(cell.take());
    },
  });
  return texts;
}

interface Workbook {
  readonly texts: ReadonlyArray<string>;
  readonly timeStyles: ReadonlyArray<TimeKind | undefined>;
  readonly dayZeroMs: number;
}

function writeDate(value: string, dayZeroMs: number): string {
  const days = Number(value);
  const date = new Date(dayZeroMs + Math.round(days * DAY_MS));
  if (Number.isNaN(date.getTime())) return value;
  const [day = "", time = ""] = date.toISOString().split("T");
  if (days < 1) return time.slice(0, 5);
  return time.startsWith("00:00") ? day : `${day} ${time.slice(0, 5)}`;
}

/** Writes how long something took, as `36:15`. */
function writeElapsed(value: string): string {
  const minutes = Math.round(Number(value) * MINUTES_PER_DAY);
  if (Number.isNaN(minutes)) return value;
  const rest = String(Math.abs(minutes) % 60).padStart(2, "0");
  return `${minutes < 0 ? "-" : ""}${String(Math.floor(Math.abs(minutes) / 60))}:${rest}`;
}

/** The place of a cell in its row, from its name: `C7` is 2. */
function readColumn(tag: string, fallback: number): number {
  const letters = /^[A-Z]{1,3}(?=\d)/.exec(readAttribute(tag, "r") ?? "")?.[0];
  if (letters === undefined) return fallback;
  const number = letters
    .split("")
    .reduce((column, letter) => column * 26 + letter.charCodeAt(0) - 64, 0);
  return number - 1;
}

interface OpenCell {
  readonly column: number;
  readonly type: string;
  readonly style: number;
}

function openCell(tag: string, nextColumn: number): OpenCell {
  return {
    column: readColumn(tag, nextColumn),
    type: readAttribute(tag, "t") ?? "n",
    style: Number(readAttribute(tag, "s") ?? 0),
  };
}

function writeCell({ type, style }: OpenCell, value: string, workbook: Workbook): string {
  if (value === "") return "";
  if (type === "s") return workbook.texts[Number(value)] ?? "";
  if (type === "b") return value === "1" ? "TRUE" : "FALSE";
  if (type !== "n") return value;
  const kind = workbook.timeStyles[style];
  if (kind === "elapsed") return writeElapsed(value);
  return kind === "date" ? writeDate(value, workbook.dayZeroMs) : value;
}

/** Writes the rows of a sheet that have something in them, with a tab between the cells. */
async function writeSheet(xml: string, workbook: Workbook, text: CollectedText): Promise<void> {
  let cells: Array<string> = [];
  let rowLength = 0;
  let nextColumn = 0;
  let open: OpenCell | undefined;
  const value = new CellText();
  let isInValue = false;
  let isInAid = false;
  const closeCell = () => {
    if (open === undefined) return;
    const { column } = open;
    const cell = writeCell(open, value.take(), workbook);
    open = undefined;
    nextColumn = column + 1;
    const hasPlace = column >= cells.length && column < MAX_COLUMNS && rowLength < MAX_ROW_LENGTH;
    if (cell === "" || !hasPlace) return;
    rowLength += column - cells.length + cell.length;
    while (cells.length < column) cells.push("");
    cells.push(cell);
    if (rowLength >= MAX_ROW_LENGTH) cells.push("(The rest of this row is left out)");
  };
  await walkXml(xml, {
    onOpen: (name, tag) => {
      if (name === "c") open = openCell(tag, nextColumn);
      if (name === "v" || name === "t") isInValue = true;
      if (name === "rPh") isInAid = true;
    },
    onText: (read) => {
      if (isInValue && !isInAid) value.add(read);
    },
    onClose: (name) => {
      if (name === "v" || name === "t") isInValue = false;
      if (name === "rPh") isInAid = false;
      if (name === "c") closeCell();
      if (name !== "row") return;
      const row = cells.join("\t").trimEnd();
      if (row !== "") text.add(`${row}\n`);
      cells = [];
      rowLength = 0;
      nextColumn = 0;
    },
  });
}

/** Lists the sheets with the part of the file each is in, and says from when days are counted. */
async function readContents(readPart: ReadPart) {
  const xml = await readPart("xl/workbook.xml");
  if (xml === undefined) throw new Error("This is not an Excel file");
  const targets = new Map<string | undefined, string>();
  await walkXml((await readPart("xl/_rels/workbook.xml.rels")) ?? "", {
    onOpen: (_, tag) => targets.set(readAttribute(tag, "Id"), readAttribute(tag, "Target") ?? ""),
  });
  const sheets: Array<{ readonly name: string; readonly part: string }> = [];
  let dayZeroMs = DAY_ZERO_MS;
  await walkXml(xml, {
    onOpen: (name, tag) => {
      const countsFrom1904 = /^(?:1|true)$/.test(readAttribute(tag, "date1904") ?? "");
      if (name === "workbookPr" && countsFrom1904) dayZeroMs = MAC_DAY_ZERO_MS;
      if (name !== "sheet") return;
      const target = targets.get(readAttribute(tag, "id")) ?? "";
      const part = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
      sheets.push({ name: readAttribute(tag, "name") ?? "", part });
    },
  });
  return { sheets, dayZeroMs };
}

/** Reads the cells of an Excel file, sheet by sheet, with a tab between those of a row. */
export async function readExcelText(file: Buffer): Promise<string> {
  const readPart = openZip(file);
  const { sheets, dayZeroMs } = await readContents(readPart);
  const workbook = {
    texts: await readSharedTexts((await readPart("xl/sharedStrings.xml")) ?? ""),
    timeStyles: await readTimeStyles((await readPart("xl/styles.xml")) ?? ""),
    dayZeroMs,
  };
  const text = await collectText(async (collected) => {
    for (const { name, part } of sheets) {
      collected.add(`\nSheet: ${name}\n`);
      const sheet = await readPart(part);
      if (sheet === undefined) collected.add("(This sheet is missing in the file)\n");
      else await writeSheet(sheet, workbook, collected);
    }
  });
  return text.trim();
}
