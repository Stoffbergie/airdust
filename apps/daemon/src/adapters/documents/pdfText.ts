// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";

import { parseJsonSafe } from "../../store/queryRows.ts";

const MAX_TEXT_BYTES = 20 * 1024 * 1024;
/** The command line waits 30 seconds for a whole answer. */
const TIMEOUT_MS = 20_000;
const MAX_TEXT_LENGTH = 2_000_000;

/** MacOS reads the file itself. It runs apart, so that a damaged one cannot stop Airdust. */
const READ_PDF = `
ObjC.import("PDFKit");
const file = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
const pdf = $.PDFDocument.alloc.initWithData(file);
const pages = [];
let length = 0;
const isLocked = !pdf.isNil() && pdf.isLocked;
if (!pdf.isNil() && !isLocked) {
  for (let i = 0; i < pdf.pageCount && length < ${String(MAX_TEXT_LENGTH)}; i += 1) {
    const text = ObjC.unwrap(pdf.pageAtIndex(i).string) || "";
    pages.push(text.slice(0, ${String(MAX_TEXT_LENGTH)} - length));
    length += text.length;
  }
}
const isCut = !pdf.isNil() && !isLocked && (length > ${String(MAX_TEXT_LENGTH)} || pages.length < pdf.pageCount);
JSON.stringify({ isLocked, isCut, pages });`;

function runReader(file: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = NodeChildProcess.execFile(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", READ_PDF],
      { maxBuffer: MAX_TEXT_BYTES, timeout: TIMEOUT_MS },
      (error, stdout) => (error === null ? resolve(stdout) : reject(error)),
    );
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(file);
  });
}

/** Reads the text of a PDF, page by page. Nothing when it asks for a password. */
export async function readPdfText(file: Buffer): Promise<string | undefined> {
  const { isLocked, isCut, pages } = parseJsonSafe<{
    readonly isLocked: boolean;
    readonly isCut: boolean;
    readonly pages: ReadonlyArray<string>;
  }>(await runReader(file), { isLocked: false, isCut: false, pages: [] });
  if (isLocked) return undefined;
  if (pages.length === 0) throw new Error("This PDF is damaged");
  if (pages.every((text) => text.trim() === "")) return "";
  const isOnePage = pages.length === 1;
  const written = pages.map((text, index) =>
    isOnePage ? text.trim() : `Page ${String(index + 1)}\n${text.trim()}`,
  );
  return [...written, ...(isCut ? ["(The rest of this file is left out)"] : [])].join("\n\n");
}
