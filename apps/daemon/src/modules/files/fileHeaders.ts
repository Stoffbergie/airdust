// @effect-diagnostics nodeBuiltinImport:off
import * as NodeBuffer from "node:buffer";

import { FILE_CUT_HEADER, isPdfType, isTextType } from "@airdust/shared/files/fileTypes";

/** What the window can show or play by itself. A drawing in text is not among them. */
const SHOWN_TYPES = /^(?:image\/(?:png|jpe?g|gif|webp|avif)|video\/[\w.-]+|audio\/[\w.-]+)$/;

export function isShownByWindow(mimeType: string): boolean {
  return SHOWN_TYPES.test(mimeType);
}

/** What the window can only show once all of it is here: a PDF, or text shown as nothing else. */
export function isReadByWindow(mimeType: string): boolean {
  return isPdfType(mimeType) || isTextType(mimeType);
}

const IMAGE_EXTENSION_RE = /\.(?:png|jpe?g|gif|webp|bmp|svg|avif|heic|ico|tiff?)$/i;

/** Gives the name of a picture the ending that fits what it is. */
export function namePicture(name: string, mimeType: string): string {
  const extension = mimeType
    .slice("image/".length)
    .replace("jpeg", "jpg")
    .replace("svg+xml", "svg");
  return `${name.replace(IMAGE_EXTENSION_RE, "")}.${extension}`;
}

const PDF_START = "%PDF-";
const PDF_END = "%%EOF";
/** Readers accept a PDF header or trailer within 1 KB of the start or end of the file. */
const PDF_MARKER_WINDOW = 1024;

/** Whether the window may show a file itself. What calls itself a PDF has to be one. */
export function canShowInline(mimeType: string, bytes: Buffer): boolean {
  if (!isPdfType(mimeType)) return isShownByWindow(mimeType) || isReadByWindow(mimeType);
  const tailStart = Math.max(0, bytes.length - PDF_MARKER_WINDOW);
  return (
    bytes.subarray(0, PDF_MARKER_WINDOW).includes(PDF_START) &&
    bytes.subarray(tailStart).includes(PDF_END)
  );
}

/** Leaves out the last letter, which the end of a cut text may have halved. */
function withoutLastLetter(bytes: Buffer): Buffer {
  const lastLetter = bytes.findLastIndex((byte) => byte < 0x80 || byte >= 0xc0);
  return bytes.subarray(0, Math.max(0, lastLetter));
}

/** How the letters of a text are written. Excel on Windows does not use Unicode for a CSV. */
export function findCharset(bytes: Buffer): string {
  const start = bytes.toString("hex", 0, 2);
  if (start === "fffe") return "utf-16le";
  if (start === "feff") return "utf-16be";
  return NodeBuffer.isUtf8(bytes) ? "utf-8" : "windows-1252";
}

function findShownType(mimeType: string, bytes: Buffer = Buffer.alloc(0), isCut = false): string {
  if (isPdfType(mimeType)) return "application/pdf";
  if (!isReadByWindow(mimeType)) return mimeType;
  return `text/plain; charset=${findCharset(isCut ? withoutLastLetter(bytes) : bytes)}`;
}

/** The PDF viewer of the browser refuses a sandboxed file. It runs no scripts of a PDF itself. */
function buildFilePolicy(isShownPdf: boolean): string {
  return isShownPdf ? "default-src 'none'; frame-ancestors 'self'" : "default-src 'none'; sandbox";
}

/**
 * Headers for a file somebody sent. Only what the caller found safe is shown in the window,
 * anything else is a download, and nothing in it can run.
 */
export function buildFileHeaders(file: {
  readonly filename: string;
  readonly mimeType: string;
  readonly isInline: boolean;
  /** Needed for a text that is shown, to say how its letters are written. */
  readonly bytes?: Buffer;
  /** Whether `bytes` is only the start of the file. */
  readonly isCut?: boolean;
}): Record<string, string> {
  const { filename, mimeType, isInline, bytes, isCut = false } = file;
  const isShownPdf = isInline && isPdfType(mimeType);
  const asciiFallback = filename.replace(/[^A-Za-z0-9._-]/g, "_") || "attachment";
  const encoded = encodeURIComponent(filename.toWellFormed());
  return {
    "content-type": isInline ? findShownType(mimeType, bytes, isCut) : "application/octet-stream",
    "content-disposition": isInline
      ? `inline; filename="${asciiFallback}"`
      : `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`,
    "content-security-policy": buildFilePolicy(isShownPdf),
    "x-content-type-options": "nosniff",
    "x-airdust-filename": encoded,
    ...(isCut ? { [FILE_CUT_HEADER]: "1" } : {}),
    "cache-control": isInline ? "private, max-age=300" : "no-store",
  };
}
