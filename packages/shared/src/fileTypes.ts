/** How much of a text is read to show its first rows or lines. */
export const FILE_START_BYTES = 32_768;
/** Set on a file of which only the start is sent. */
export const FILE_CUT_HEADER = "x-airdust-cut";

const PDF_TYPES = new Set(["application/pdf", "application/x-pdf"]);
const TEXT_TYPES = new Set([
  "application/csv",
  "application/json",
  "message/delivery-status",
  "text/csv",
  "text/markdown",
  "text/plain",
  "text/tab-separated-values",
  "text/x-markdown",
]);
/** Senders use these when they do not know the type. Windows calls a CSV an Excel file. */
const VAGUE_TYPES = new Set([
  "",
  "application/octet-stream",
  "application/vnd.ms-excel",
  "binary/octet-stream",
]);
const OFFICE_TYPE =
  /^application\/(?:msword|vnd\.(?:ms-(?:excel(?:\.sheet\.macroenabled\.12)?|powerpoint)|openxmlformats-officedocument\..+))$/;
const TYPE_BY_EXTENSION = new Map([
  ["csv", "text/csv"],
  ["json", "application/json"],
  ["log", "text/plain"],
  ["md", "text/markdown"],
  ["pdf", "application/pdf"],
  ["tsv", "text/tab-separated-values"],
  ["txt", "text/plain"],
]);

/** The type of a file in small letters, read from its name when the sender's type is vague. */
export function readFileType(file: { readonly name: string; readonly mimeType: string }): string {
  const [said = ""] = file.mimeType.split(";", 1);
  const type = said.trim().toLowerCase();
  if (!VAGUE_TYPES.has(type)) return type;
  const extension = file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase();
  return TYPE_BY_EXTENSION.get(extension) ?? type;
}

export function isPdfType(type: string): boolean {
  return PDF_TYPES.has(type);
}

/** Text a person reads as it is. A calendar event or a contact is left to its own app. */
export function isTextType(type: string): boolean {
  return TEXT_TYPES.has(type);
}

/** Word, Excel and PowerPoint files, which SharePoint can hand out as a PDF. */
export function isOfficeType(type: string): boolean {
  return OFFICE_TYPE.test(type);
}
