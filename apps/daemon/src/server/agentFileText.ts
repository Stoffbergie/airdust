import { isPdfType, isTextType, readFileType } from "@airdust/shared/fileTypes";

import { readExcelText } from "../adapters/documents/excelText.ts";
import { readPdfText } from "../adapters/documents/pdfText.ts";
import { readWordText } from "../adapters/documents/wordText.ts";
import { decodeText } from "../adapters/formats/mimeDecoding.ts";
import type { FileText } from "../store/scopedAttachments.ts";
import { findCharset } from "./fileHeaders.ts";

const MEGABYTE = 1024 * 1024;
const OFFICE_FILE = "application/vnd.openxmlformats-officedocument.";
const EXTENSION_READERS = [
  [/\.docx$/i, `${OFFICE_FILE}wordprocessingml.document`, readWordText],
  [/\.xlsx$/i, `${OFFICE_FILE}spreadsheetml.sheet`, readExcelText],
] as const;

interface ReadableFile {
  readonly name: string;
  readonly mimeType: string;
  /** How its letters are written, when a mail says so. */
  readonly charset?: string | undefined;
}

/** How to read the text of a kind of file, and how large it may be. */
export interface TextReader {
  readonly maxBytes: number;
  readonly readText: (bytes: Buffer) => Promise<FileText>;
}

/** Goes by the bytes, and by what the mail says for letters that they do not tell. */
function toText(bytes: Buffer, charset: string | undefined): string {
  const found = findCharset(bytes);
  return found === "windows-1252"
    ? decodeText(bytes, charset ?? found)
    : new TextDecoder(found).decode(bytes);
}

/** Office puts a file with a password in an older kind of file, under this name. */
const LOCKED_CONTENT = Buffer.from("EncryptedPackage", "utf16le");
const OLDER_FILE_START = Buffer.from("d0cf11e0a1b11ae1", "hex");

function isLockedOfficeFile(bytes: Buffer): boolean {
  const start = bytes.subarray(0, OLDER_FILE_START.length);
  return start.equals(OLDER_FILE_START) && bytes.includes(LOCKED_CONTENT);
}

function isTooLarge(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ERR_BUFFER_TOO_LARGE";
}

async function readDocument(read: () => Promise<string | undefined>): Promise<FileText> {
  try {
    const text = await read();
    if (text === undefined) return { problem: "hasPassword" };
    return text === "" ? { problem: "onlyPictures" } : { text: text.toWellFormed() };
  } catch (error) {
    return { problem: isTooLarge(error) ? "tooLarge" : "damaged" };
  }
}

/** Finds how to read the text of a file, or nothing for one that has none. */
export function findTextReader(file: ReadableFile): TextReader | undefined {
  const type = readFileType(file);
  const office = EXTENSION_READERS.find(
    ([extension, officeType]) => extension.test(file.name) || type === officeType,
  );
  if (office !== undefined) {
    const [, , read] = office;
    return {
      maxBytes: 25 * MEGABYTE,
      readText: async (bytes) =>
        isLockedOfficeFile(bytes) ? { problem: "hasPassword" } : readDocument(() => read(bytes)),
    };
  }
  if (isPdfType(type) || /\.pdf$/i.test(file.name)) {
    const readText = async (bytes: Buffer) => readDocument(() => readPdfText(bytes));
    return { maxBytes: 25 * MEGABYTE, readText };
  }
  if (isTextType(type)) {
    const readText = async (bytes: Buffer) => ({ text: toText(bytes, file.charset) });
    return { maxBytes: 5 * MEGABYTE, readText };
  }
  return undefined;
}
