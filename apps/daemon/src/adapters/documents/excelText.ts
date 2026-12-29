// @effect-diagnostics globalDate:off
import { decodeEntities } from "../mail/htmlText.ts";
import { collectText, type CollectedText, readAttribute, walkXml } from "./xmlReader.ts";
import { openZip, type ReadPart } from "./zipFile.ts";

const DAY_MS = 86_400_000;
/** Day zero of most files, and of those that older versions for the Mac made. */
const DAY_ZERO_MS = Date.UTC(1899, 11, 30);
const MAC_DAY_ZERO_MS = Date.UTC(1904, 0, 1);
const DATE_FORMAT_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
const MAX_COLUMNS = 16_384;
const MAX_FORMAT_LENGTH = 255;
const MAX_CELL_LENGTH = 32_767;
/** Longer than any row somebody reads. Many cells can point to the same long text. */
const MAX_ROW_LENGTH = 200_000;

const tidyCell = (text: string) => text.slice(0, MAX_CELL_LENGTH).replace(/\s+/g, " ");

/** Whether the letters of a number format write a date or a time, apart from words in it. */
function writesDate(code: string): boolean {
  const format = code.slice(0, MAX_FORMAT_LENGTH);
  return /[dhmsy]/i.test(format.replace(/"[^"]*"|\[[^\]]*\]|\\./g, ""));
}

/** Lists for each style of a cell whether its number stands for a moment. */
async function readDateStyles(styles: string): Promise<ReadonlyArray<boolean>> {
  const dateIds = new Set(DATE_FORMAT_IDS);
  const dateStyles: Array<boolean> = [];
  let isInCellFormats = false;
  await walkXml(styles, {
    onOpen: (name, tag) => {
      const id = Number(readAttribute(tag, "numFmtId"));
      if (name === "numFmt" && writesDate(readAttribute(tag, "formatCode") ?? "")) dateIds.add(id);
      if (name === "cellXfs") isInCellFormats = true;
      if (name === "xf" && isInCellFormats) dateStyles.push(dateIds.has(id));
    },
    onClose: (name) => {
      if (name === "cellXfs") isInCellFormats = false;
    },
  });
  return dateStyles;
}

/** Reads the texts the cells point to, without the reading aid that Japanese can have above it. */
async function readSharedTexts(xml: string): Promise<ReadonlyArray<string>> {
  const texts: Array<string> = [];
  let runs: Array<string> = [];
  let isInRun = false;
  let isInAid = false;
  await walkXml(xml, {
    onOpen: (name) => {
      if (name === "t") isInRun = true;
      if (name === "rPh") isInAid = true;
    },
    onText: (text) => {
      const isKept = isInRun && !isInAid && runs.length < MAX_CELL_LENGTH;
      if (isKept) runs.push(decodeEntities(text));
    },
    onClose: (name) => {
      if (name === "t") isInRun = false;
      if (name === "rPh") isInAid = false;
      if (name !== "si") return;
      texts.push(tidyCell(runs.join("")));
      runs = [];
    },
  });
  return texts;
}

interface Workbook {
  readonly texts: ReadonlyArray<string>;
  readonly dateStyles: ReadonlyArray<boolean>;
  readonly dayZeroMs: number;
}

function writeDate(value: string, dayZeroMs: number): string {
  const days = Number(value);
  const date = new Date(dayZeroMs + Math.round(days * DAY_MS));
  if (value === "" || Number.isNaN(date.getTime())) return value;
  const [day = "", time = ""] = date.toISOString().split("T");
  if (days < 1) return time.slice(0, 5);
  return time.startsWith("00:00") ? day : `${day} ${time.slice(0, 5)}`;
}

function writeCell(tag: string, value: string, workbook: Workbook): string {
  const type = readAttribute(tag, "t") ?? "n";
  if (type === "s") return workbook.texts[Number(value)] ?? "";
  if (type === "b") return value === "1" ? "TRUE" : "FALSE";
  const isDate = type === "n" && workbook.dateStyles[Number(readAttribute(tag, "s"))] === true;
  return isDate ? writeDate(value, workbook.dayZeroMs) : value;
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

/** Writes the rows of a sheet that have something in them, with a tab between the cells. */
async function writeSheet(xml: string, workbook: Workbook, text: CollectedText): Promise<void> {
  let cells: Array<string> = [];
  let rowLength = 0;
  let cellTag = "";
  let value: Array<string> = [];
  let isInValue = false;
  const closeCell = () => {
    const column = readColumn(cellTag, cells.length);
    if (column >= cells.length && column < MAX_COLUMNS && rowLength < MAX_ROW_LENGTH) {
      while (cells.length < column) cells.push("");
      const cell = writeCell(cellTag, tidyCell(value.join("")), workbook);
      cells.push(cell);
      rowLength += cell.length;
    }
    value = [];
  };
  await walkXml(xml, {
    onOpen: (name, tag) => {
      if (name === "c") cellTag = tag;
      if (name === "v" || name === "t") isInValue = true;
    },
    onText: (part) => {
      if (isInValue && value.length < MAX_CELL_LENGTH) value.push(decodeEntities(part));
    },
    onClose: (name) => {
      if (name === "v" || name === "t") isInValue = false;
      if (name === "c") closeCell();
      if (name !== "row") return;
      const row = cells.join("\t").trimEnd();
      if (row !== "") text.add(`${row}\n`);
      cells = [];
      rowLength = 0;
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
    dateStyles: await readDateStyles((await readPart("xl/styles.xml")) ?? ""),
    dayZeroMs,
  };
  const text = await collectText(async (collected) => {
    for (const { name, part } of sheets) {
      collected.add(`\nSheet: ${name}\n`);
      await writeSheet((await readPart(part)) ?? "", workbook, collected);
    }
  });
  return text.trim();
}
