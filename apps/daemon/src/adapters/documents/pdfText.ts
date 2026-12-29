// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";

import { parseJsonSafe } from "../../store/queryRows.ts";

const MAX_TEXT_BYTES = 20 * 1024 * 1024;
const TIMEOUT_MS = 30_000;

/** MacOS reads the file itself. It runs apart, so that a damaged one cannot stop Airdust. */
const READ_PDF = `
ObjC.import("PDFKit");
const file = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
const pdf = $.PDFDocument.alloc.initWithData(file);
const pages = [];
const isLocked = !pdf.isNil() && pdf.isLocked;
if (!pdf.isNil() && !isLocked) {
  for (let i = 0; i < pdf.pageCount; i += 1) pages.push(ObjC.unwrap(pdf.pageAtIndex(i).string) || "");
}
JSON.stringify({ isLocked, pages });`;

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
  const { isLocked, pages } = parseJsonSafe<{
    readonly isLocked: boolean;
    readonly pages: ReadonlyArray<string>;
  }>(await runReader(file), { isLocked: false, pages: [] });
  if (isLocked) return undefined;
  if (pages.length === 0) throw new Error("This PDF is damaged");
  const hasText = pages.some((text) => text.trim() !== "");
  if (!hasText || pages.length === 1) return hasText ? (pages[0] ?? "").trim() : "";
  return pages.map((text, index) => `Page ${String(index + 1)}\n${text.trim()}`).join("\n\n");
}
