// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";

import { decodeEntities, htmlToParagraphs, withoutComments } from "../../../formats/htmlText.ts";
import {
  contentIdKey,
  decodeText,
  decodeTransfer,
  splitMultipart,
  unflowText,
} from "../../../formats/mimeDecoding.ts";
import { decodeMimeHeaderWord } from "../../../formats/mimeHeaderWords.ts";
import { findAttachmentSidecar } from "./attachmentSidecar.ts";
import {
  type MimeHeaders,
  type ParameterHeader,
  parseAddressHeader,
  parseParameterHeader,
  splitHeadersAndBody,
} from "./mimeHeaders.ts";

/** Zero-copy parsed email attachment slice from an `.emlx` file. */
export interface ParsedEmlxAttachment {
  readonly partId: string;
  readonly filename: string;
  readonly mimeType: string;
  readonly charset?: string | undefined;
  readonly encoding: string;
  readonly contentId?: string | undefined;
  readonly isInline: boolean;
  readonly sizeBytes: number;
  readonly isDownloaded: boolean;
  readonly rawSlice: Buffer;
  readonly sidecarPath?: string | undefined;
}

/** Parsed RFC 822 message extracted lazily from an Apple Mail `.emlx` or `.partial.emlx` file. */
export interface ParsedEmlxMessage {
  readonly headers: MimeHeaders;
  readonly messageId: string;
  readonly subject: string;
  readonly from: string;
  readonly to: ReadonlyArray<string>;
  readonly cc: ReadonlyArray<string>;
  readonly textBody: string;
  readonly htmlBody: string;
  readonly isPartial: boolean;
  /** Whether the file says that there is text which Apple Mail has not downloaded. */
  readonly isTextOmitted: boolean;
  readonly attachments: ReadonlyArray<ParsedEmlxAttachment>;
}

const MAX_DEPTH = 20;
const MAX_PARTS = 512;
const DEFAULT_FILE_NAMES: ReadonlyMap<string, string> = new Map([
  ["text/calendar", "invite.ics"],
  ["message/rfc822", "message.eml"],
  ["message/delivery-status", "delivery-status.txt"],
]);

interface MimePart {
  readonly id: string;
  readonly headers: MimeHeaders;
  readonly type: ParameterHeader;
  readonly disposition: ParameterHeader;
  readonly encoding: string;
  readonly body: Buffer;
}

/** The text a part is read as; `html` is empty when it has no HTML form. */
interface ReadableBody {
  readonly text: string;
  readonly html: string;
  readonly isOmitted?: boolean;
}

const NOTHING_TO_READ: ReadableBody = { text: "", html: "" };

function toMimePart(id: string, raw: Buffer): MimePart {
  const { headers, body } = splitHeadersAndBody(raw);
  return {
    id,
    headers,
    type: parseParameterHeader(headers.get("content-type") || "text/plain"),
    disposition: parseParameterHeader(headers.get("content-disposition")),
    encoding: (headers.get("content-transfer-encoding") ?? "").trim().toLowerCase(),
    body,
  };
}

function fileNameOf(part: MimePart): string | undefined {
  return part.disposition.parameters.get("filename") || part.type.parameters.get("name");
}

/** A mail in one piece is read whatever its kind of text or its name; an invite stays a file. */
function isReadAsText(part: MimePart, isWholeMail: boolean): boolean {
  const { value } = part.type;
  if (part.disposition.value === "attachment") return false;
  if (isWholeMail) return /^(?:text|multipart)(?:\/|$)/.test(value) && value !== "text/calendar";
  const isBodyType = value === "text/plain" || value === "text/html";
  return isBodyType && fileNameOf(part) === undefined;
}

function charsetOf(part: MimePart, bytes: Buffer): string | undefined {
  const declared = part.type.parameters.get("charset");
  if (declared !== undefined || part.type.value !== "text/html") return declared;
  const start = withoutComments(bytes.toString("latin1", 0, 2048));
  return /<meta\s(?:[^>]*[\s;"'])?charset\s*=\s*["']?([\w-]+)/i.exec(start)?.[1];
}

/** The size of a part that Apple Mail has not downloaded, or 0 when it is here. */
function omittedLengthOf(part: MimePart): number {
  return isBlank(part.body) ? Number(part.headers.get("x-apple-content-length") ?? "0") : 0;
}

function readText(part: MimePart): ReadableBody {
  if (omittedLengthOf(part) > 0) return { ...NOTHING_TO_READ, isOmitted: true };
  const bytes = decodeTransfer(part.body, part.encoding);
  const text = decodeText(bytes, charsetOf(part, bytes)).replace(/\r\n?/g, "\n");
  if (part.type.value === "text/html") return { text: "", html: text.trim() };
  const isFlowed = part.type.parameters.get("format")?.toLowerCase() === "flowed";
  const removeSpace = part.type.parameters.get("delsp")?.toLowerCase() === "yes";
  return { text: (isFlowed ? unflowText(text, removeSpace) : text).trim(), html: "" };
}

function defaultFileName(part: MimePart): string {
  if (part.type.value === "message/rfc822") {
    const subject = splitHeadersAndBody(part.body).headers.get("subject");
    if (subject) return `${decodeMimeHeaderWord(subject)}.eml`;
  }
  return DEFAULT_FILE_NAMES.get(part.type.value) ?? `attachment-${part.id}`;
}

function isBlank(body: Buffer): boolean {
  return body.length <= 64 && body.toString("latin1").trim().length === 0;
}

function toAttachment(part: MimePart): ParsedEmlxAttachment {
  const omittedLength = omittedLengthOf(part);
  const isOmitted = omittedLength > 0;
  return {
    partId: part.id,
    filename: fileNameOf(part) ?? defaultFileName(part),
    mimeType: part.type.value,
    charset: part.type.parameters.get("charset"),
    encoding: part.encoding,
    contentId: part.headers.get("content-id")?.replace(/^<|>$/g, ""),
    isInline: false,
    sizeBytes: isOmitted ? omittedLength : decodeTransfer(part.body, part.encoding).length,
    isDownloaded: !isOmitted,
    rawSlice: part.body,
  };
}

function escapeAsHtml(text: string): string {
  const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<div style="white-space: pre-wrap">${escaped}</div>`;
}

function joinBodies(bodies: ReadonlyArray<ReadableBody>): ReadableBody {
  const readable = bodies.filter((body) => body.text.length > 0 || body.html.length > 0);
  if (readable.length <= 1) return readable[0] ?? NOTHING_TO_READ;
  const hasText = readable.some((body) => body.text.length > 0);
  const hasHtml = readable.some((body) => body.html.length > 0);
  return {
    text: hasText
      ? readable.map((body) => body.text || htmlToParagraphs(body.html).join("\n\n")).join("\n\n")
      : "",
    html: hasHtml ? readable.map((body) => body.html || escapeAsHtml(body.text)).join("\n") : "",
  };
}

/** A nameless text part of another type, such as AMP: one more version of the body, not a file. */
function isOtherBodyVersion(part: MimePart): boolean {
  const isText = part.type.value.startsWith("text/") && part.type.value !== "text/calendar";
  return isText && part.disposition.value !== "attachment" && fileNameOf(part) === undefined;
}

/**
 * The pages sent along with a multipart/related mail for its HTML to refer to, each under an id of
 * its own. The mail itself is the page `start` names, or else the first one.
 */
function findResourcePages(
  part: MimePart,
  children: ReadonlyArray<MimePart>,
): ReadonlySet<MimePart> {
  if (part.type.value !== "multipart/related") return new Set();
  const isPage = (child: MimePart) =>
    child.type.value === "text/html" && isReadAsText(child, false);
  const pages = children.filter(
    (child) => isPage(child) || child.type.value.startsWith("multipart/"),
  );
  const start = contentIdKey(part.type.parameters.get("start") ?? "");
  const hasStartId = (page: MimePart) =>
    start !== "" && contentIdKey(page.headers.get("content-id") ?? "") === start;
  const root = pages.find(hasStartId) ?? pages[0];
  return new Set(
    pages.filter((page) => page !== root && isPage(page) && page.headers.has("content-id")),
  );
}

function readMultipart(
  part: MimePart,
  boundary: string,
  attachments: Array<ParsedEmlxAttachment>,
  depth: number,
): ReadableBody {
  const prefix = depth === 0 ? "" : `${part.id}.`;
  const children = splitMultipart(part.body, boundary)
    .slice(0, MAX_PARTS)
    .map((raw, index) => toMimePart(`${prefix}${String(index + 1)}`, raw));
  const resourcePages = findResourcePages(part, children);
  const bodies = children.map((child) => {
    if (!resourcePages.has(child)) return readPart(child, attachments, depth + 1);
    attachments.push(toAttachment(child));
    return NOTHING_TO_READ;
  });
  const isOmitted = bodies.some((body) => body.isOmitted);
  if (part.type.value !== "multipart/alternative") return { ...joinBodies(bodies), isOmitted };
  return {
    isOmitted,
    text: bodies.find((body) => body.text.length > 0)?.text ?? "",
    html: bodies.findLast((body) => body.html.length > 0)?.html ?? "",
  };
}

function readPart(
  part: MimePart,
  attachments: Array<ParsedEmlxAttachment>,
  depth: number,
): ReadableBody {
  const boundary = part.type.parameters.get("boundary");
  if (part.type.value.startsWith("multipart/") && boundary !== undefined) {
    return depth < MAX_DEPTH ? readMultipart(part, boundary, attachments, depth) : NOTHING_TO_READ;
  }
  if (isReadAsText(part, depth === 0)) return readText(part);
  if (!isOtherBodyVersion(part)) attachments.push(toAttachment(part));
  return NOTHING_TO_READ;
}

function readInviteId(att: ParsedEmlxAttachment): string | undefined {
  const unfolded = decodeAttachmentBytes(att)
    .toString("utf8")
    .replace(/\r?\n[ \t]/g, "");
  return /^UID:(.+)$/im.exec(unfolded)?.[1]?.trim();
}

/** An invite is often sent twice: as a nameless body part and as a file. The file is enough. */
function withoutRepeatedInvite(
  attachments: ReadonlyArray<ParsedEmlxAttachment>,
): ReadonlyArray<ParsedEmlxAttachment> {
  const isNamedInvite = (att: ParsedEmlxAttachment) =>
    att.mimeType === "application/ics" || /\.ics$/i.test(att.filename);
  const invites = attachments.filter(isNamedInvite);
  if (invites.length < 2) return attachments;
  const extra = invites.find((att) => att.mimeType === "text/calendar");
  const id = extra && readInviteId(extra);
  const isRepeated = invites.some((att) => att !== extra && readInviteId(att) === id);
  return id !== undefined && isRepeated ? attachments.filter((att) => att !== extra) : attachments;
}

const PICTURE_LINK_RE =
  /(?:(?<![\w-])(?:src|background)\s*=|url\()\s*(?:["']\s*)?cid:(<?[^"'\s)<>]+)/gi;

/** Pictures the HTML shows in place. Anything else, however it was marked, stays a file. */
function markShownPictures(
  attachments: ReadonlyArray<ParsedEmlxAttachment>,
  html: string,
): ReadonlyArray<ParsedEmlxAttachment> {
  if (attachments.every((att) => att.contentId === undefined)) return attachments;
  const links = decodeEntities(withoutComments(html)).matchAll(PICTURE_LINK_RE);
  const shown = new Set(Array.from(links, ([, id = ""]) => contentIdKey(id)));
  return attachments.map((att) => {
    const isShown = att.contentId !== undefined && shown.has(contentIdKey(att.contentId));
    return isShown && att.mimeType.startsWith("image/") ? { ...att, isInline: true } : att;
  });
}

function messageBytes(raw: Buffer): Buffer {
  const lineEnd = raw.indexOf(0x0a);
  const declared = Number(raw.toString("latin1", 0, Math.max(0, lineEnd)).trim());
  if (!Number.isInteger(declared) || declared <= 0) return raw;
  return raw.subarray(lineEnd + 1, lineEnd + 1 + declared);
}

/** Parses an Apple Mail `.emlx` / `.partial.emlx` buffer without eagerly decoding attachments. */
export function parseEmlxBuffer(raw: Buffer, isPartial = false): ParsedEmlxMessage {
  const root = toMimePart("1", messageBytes(raw));
  const attachments: Array<ParsedEmlxAttachment> = [];
  const { text, html, isOmitted = false } = readPart(root, attachments, 0);
  return {
    headers: root.headers,
    messageId: root.headers.get("message-id") ?? "",
    subject: root.headers.get("subject") ?? "",
    from: root.headers.get("from") ?? "",
    to: parseAddressHeader(root.headers.get("to")),
    cc: parseAddressHeader(root.headers.get("cc")),
    textBody: text,
    htmlBody: html,
    isPartial,
    isTextOmitted: isOmitted,
    attachments: markShownPictures(withoutRepeatedInvite(attachments), html),
  };
}

/** Reads a parsed attachment's bytes from the message file or from where Apple Mail saved them. */
export function decodeAttachmentBytes(att: ParsedEmlxAttachment): Buffer {
  if (att.sidecarPath !== undefined) return NodeFS.readFileSync(att.sidecarPath);
  return decodeTransfer(att.rawSlice, att.encoding);
}

function withSidecar(emlxPath: string, att: ParsedEmlxAttachment): ParsedEmlxAttachment {
  if (!isBlank(att.rawSlice)) return att;
  const sidecarPath = findAttachmentSidecar(emlxPath, att);
  if (sidecarPath === undefined) {
    return emlxPath.endsWith(".partial.emlx") ? { ...att, isDownloaded: false } : att;
  }
  const sizeBytes = NodeFS.statSync(sidecarPath).size;
  return { ...att, isDownloaded: true, sidecarPath, sizeBytes };
}

function readFileIfPossible(filePath: string): Buffer | undefined {
  try {
    return NodeFS.readFileSync(filePath);
  } catch {
    return undefined;
  }
}

/** Reads and parses an `.emlx` or `.partial.emlx` file, unless it is missing or cannot be opened. */
export function readEmlxFile(filePath: string): ParsedEmlxMessage | undefined {
  const contents = readFileIfPossible(filePath);
  if (contents === undefined) return undefined;
  const parsed = parseEmlxBuffer(contents, filePath.endsWith(".partial.emlx"));
  return { ...parsed, attachments: parsed.attachments.map((att) => withSidecar(filePath, att)) };
}
