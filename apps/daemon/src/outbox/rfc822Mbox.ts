// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";

import { renderMailHtmlFromMarkdown } from "./markdownMailHtml.ts";

const EMAIL_ADDRESS_RE = /^[^\s@<>",;\r\n]+@[^\s@<>",;\r\n][^\s@<>",;\r\n.]*\.[^\s@<>",;\r\n]+$/;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const LINE_FEED = 0x0a;
const CARRIAGE_RETURN = 0x0d;
const GREATER_THAN = 0x3e;
const FROM_SPACE = new TextEncoder().encode("From ");
const ESCAPE = new TextEncoder().encode(">");
const NEWLINE = new TextEncoder().encode("\n");

/** Structured plain-text email inputs for RFC 5322 serialization. */
export interface Rfc822MessageInput {
  readonly from: string;
  readonly to: ReadonlyArray<string>;
  readonly cc?: ReadonlyArray<string> | undefined;
  /** Never written into the message. It only counts as someone the message goes to. */
  readonly bcc?: ReadonlyArray<string> | undefined;
  readonly subject: string;
  readonly bodyText: string;
  readonly messageId: string;
  readonly inReplyTo?: string | undefined;
  readonly references?: string | undefined;
  readonly date?: Date | undefined;
}

function assertCleanHeaderValue(label: string, value: string): string {
  if (/[\r\n\0]/.test(value)) {
    throw new Error(`Invalid header control character in ${label}`);
  }
  return value.trim();
}

/** Validates a bare RFC 5322 email address without angle brackets or header breaks. */
export function isValidEmailAddress(address: string): boolean {
  return EMAIL_ADDRESS_RE.test(address.trim());
}

function encodeSubjectHeader(subject: string): string {
  const cleaned = subject.replace(/[\r\n\0]+/g, " ").trim();
  if (/^[\x20-\x7e]*$/.test(cleaned)) {
    return cleaned;
  }
  return `=?UTF-8?B?${Buffer.from(cleaned, "utf8").toString("base64")}?=`;
}

function formatRfc2822UtcDate(date: Date): string {
  const dow = WEEKDAYS[date.getUTCDay()] ?? "Mon";
  const day = String(date.getUTCDate()).padStart(2, "0");
  const mon = MONTHS[date.getUTCMonth()] ?? "Jan";
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  const ss = String(date.getUTCSeconds()).padStart(2, "0");
  return `${dow}, ${day} ${mon} ${String(date.getUTCFullYear())} ${hh}:${mm}:${ss} +0000`;
}

function foldBase64(b64: string): string {
  const lines: Array<string> = [];
  for (let i = 0; i < b64.length; i += 76) {
    lines.push(b64.slice(i, i + 76));
  }
  return lines.join("\r\n");
}

function buildBodyParts(bodyText: string): {
  readonly contentTypeHeader: string;
  readonly body: string;
} {
  const plainB64 = foldBase64(Buffer.from(bodyText, "utf8").toString("base64"));
  const renderedHtml = renderMailHtmlFromMarkdown(bodyText);
  if (renderedHtml === null) {
    return {
      contentTypeHeader:
        'Content-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64',
      body: plainB64,
    };
  }
  const htmlB64 = foldBase64(Buffer.from(renderedHtml, "utf8").toString("base64"));
  const boundary = `airdust-alt-${NodeCrypto.randomBytes(12).toString("hex")}`;
  const multipartBody = [
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    plainB64,
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    htmlB64,
    `--${boundary}--`,
  ].join("\r\n");
  return {
    contentTypeHeader: `Content-Type: multipart/alternative; boundary="${boundary}"`,
    body: multipartBody,
  };
}

function buildRecipientHeaders(input: Rfc822MessageInput): Array<string> {
  if ([input.to, input.cc, input.bcc].every((list) => list === undefined || list.length === 0)) {
    throw new Error("At least one recipient is required");
  }
  const to = input.to.map((addr) => assertCleanHeaderValue("To", addr));
  if (to.some((addr) => !isValidEmailAddress(addr))) {
    throw new Error("Invalid To recipient address");
  }
  const cc = (input.cc ?? []).map((addr) => assertCleanHeaderValue("Cc", addr));
  if (cc.some((addr) => !isValidEmailAddress(addr))) {
    throw new Error("Invalid Cc recipient address");
  }
  return [
    `To: ${to.length > 0 ? to.join(", ") : "undisclosed-recipients:;"}`,
    ...(cc.length > 0 ? [`Cc: ${cc.join(", ")}`] : []),
  ];
}

/** Builds a safe CRLF-delimited RFC 5322 UTF-8 message (plain text or multipart/alternative HTML). */
export function buildRfc822PlainTextMessage(input: Rfc822MessageInput): Uint8Array {
  const from = assertCleanHeaderValue("From", input.from);
  if (!isValidEmailAddress(from)) {
    throw new Error(`Invalid sender address: ${from}`);
  }
  const recipients = buildRecipientHeaders(input);
  const messageId = assertCleanHeaderValue("Message-ID", input.messageId);
  if (!/^<[^<>\s]+>$/.test(messageId)) {
    throw new Error("Message-ID must be enclosed in angle brackets");
  }
  const headers: Array<string> = [
    `From: ${from}`,
    ...recipients,
    `Subject: ${encodeSubjectHeader(input.subject)}`,
    `Date: ${formatRfc2822UtcDate(input.date ?? new Date())}`,
    `Message-ID: ${messageId}`,
  ];
  if (input.inReplyTo !== undefined && input.inReplyTo.trim().length > 0) {
    const cleanReply = assertCleanHeaderValue("In-Reply-To", input.inReplyTo);
    const references = assertCleanHeaderValue("References", input.references ?? cleanReply);
    headers.push(
      `In-Reply-To: ${cleanReply}`,
      `References: ${references.split(/\s+/).join("\r\n ")}`,
    );
  }
  const payload = buildBodyParts(input.bodyText);
  headers.push("MIME-Version: 1.0", payload.contentTypeHeader);
  return new TextEncoder().encode(`${headers.join("\r\n")}\r\n\r\n${payload.body}\r\n`);
}

function separatorLine(date: Date): string {
  const weekday = WEEKDAYS[date.getUTCDay()] ?? "Mon";
  const month = MONTHS[date.getUTCMonth()] ?? "Jan";
  const day = String(date.getUTCDate()).padStart(2, "0");
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  const ss = String(date.getUTCSeconds()).padStart(2, "0");
  return `From MAILER-DAEMON ${weekday} ${month} ${day} ${hh}:${mm}:${ss} ${String(date.getUTCFullYear())}`;
}

function needsFromEscape(line: Uint8Array): boolean {
  let offset = 0;
  while (offset < line.length && line[offset] === GREATER_THAN) offset += 1;
  if (line.length - offset < FROM_SPACE.length) return false;
  return FROM_SPACE.every((byte, idx) => line[offset + idx] === byte);
}

function concatBytes(pieces: ReadonlyArray<Uint8Array>): Uint8Array {
  const total = pieces.reduce((sum, piece) => sum + piece.length, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const piece of pieces) {
    merged.set(piece, offset);
    offset += piece.length;
  }
  return merged;
}

/** Wraps an RFC 5322 message in an mboxrd package file with `From ` line escaping. */
export function toMbox(message: Uint8Array, date: Date): Uint8Array {
  const pieces: Array<Uint8Array> = [new TextEncoder().encode(`${separatorLine(date)}\n`)];
  let lineStart = 0;
  while (lineStart < message.length) {
    const lf = message.indexOf(LINE_FEED, lineStart);
    const nextStart = lf === -1 ? message.length : lf + 1;
    let lineEnd = lf === -1 ? message.length : lf;
    if (lineEnd > lineStart && message[lineEnd - 1] === CARRIAGE_RETURN) lineEnd -= 1;
    const line = message.subarray(lineStart, lineEnd);
    if (needsFromEscape(line)) pieces.push(ESCAPE);
    pieces.push(line, NEWLINE);
    lineStart = nextStart;
  }
  pieces.push(NEWLINE);
  return concatBytes(pieces);
}
