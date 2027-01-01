// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";

import type { WrittenText } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";
import { isValidEmailAddress } from "@airdust/shared/mail/mailAddresses";
import { readMarkdown } from "@airdust/shared/writing/writtenMarkdown";
import { toPlainText } from "@airdust/shared/writing/writtenText";

import {
  type CalendarPart,
  describeCalendarPart,
  toInviteFile,
} from "../../outbox/calendar/mailCalendarPart.ts";
import type { OriginalMail } from "../../outbox/mail/originalMail.ts";
import { renderWrittenMailHtml, stripBccMentions } from "../../outbox/mail/writtenMailHtml.ts";

const ENCODED_WORD_BYTES = 39;
const FILE_NAME_LINE_BYTES = 255;
const MAX_PLAIN_SUBJECT = 900;
const NOT_BASE64_TYPE_RE = /^(?:message|multipart)\//i;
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

interface Rfc822Attachment {
  readonly name: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

/** Structured email inputs for RFC 5322 serialization. */
export interface Rfc822MessageInput {
  readonly from: string;
  readonly to: ReadonlyArray<string>;
  readonly cc?: ReadonlyArray<string> | undefined;
  /** Never written into the message. It only counts as someone the message goes to. */
  readonly bcc?: ReadonlyArray<string> | undefined;
  readonly subject: string;
  /** Read as Markdown unless `written` says how the text is formatted. */
  readonly bodyText: string;
  readonly written?: WrittenText | undefined;
  readonly messageId: string;
  readonly inReplyTo?: string | undefined;
  readonly references?: string | undefined;
  readonly attachments?: ReadonlyArray<Rfc822Attachment> | undefined;
  readonly original?: OriginalMail | undefined;
  readonly calendar?: CalendarPart | undefined;
  readonly date?: Date | undefined;
}

function assertCleanHeaderValue(label: string, value: string): string {
  if (/[\r\n\0]/.test(value)) {
    throw new Error(`Invalid header control character in ${label}`);
  }
  return value.trim();
}

/** Cuts text into pieces of at most `maxBytes`, never inside a character. */
function splitByBytes(text: string, maxBytes: number): Array<string> {
  const pieces = [""];
  for (const character of text) {
    const longer = `${pieces.at(-1) ?? ""}${character}`;
    if (Buffer.byteLength(longer) > maxBytes) pieces.push(character);
    else pieces[pieces.length - 1] = longer;
  }
  return pieces;
}

function encodeWords(text: string): string {
  return splitByBytes(text, ENCODED_WORD_BYTES)
    .map((piece) => `=?UTF-8?B?${Buffer.from(piece, "utf8").toString("base64")}?=`)
    .join("\r\n ");
}

function toOneLine(text: string): string {
  return text.replace(/[\r\n\0]+/g, " ").trim();
}

/** Writes a subject over several lines when needed, since mail servers refuse very long ones. */
function encodeSubject(text: string): string {
  const cleaned = toOneLine(text);
  if (/^[\x20-\x7e]*$/.test(cleaned) && cleaned.length <= MAX_PLAIN_SUBJECT) return cleaned;
  return encodeWords(cleaned);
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

const toBase64Lines = (text: string) => foldBase64(Buffer.from(text, "utf8").toString("base64"));

function buildBodyParts({
  bodyText,
  written,
  to,
  cc,
  bcc,
  original,
  calendar,
}: Rfc822MessageInput): {
  readonly contentTypeHeader: string;
  readonly body: string;
} {
  const safeWritten = stripBccMentions(written, to, cc, bcc);
  const ownText =
    safeWritten === undefined ? bodyText : toPlainText(safeWritten, { withAddresses: true });
  const plainText = [ownText, original?.text ?? ""].filter((text) => text !== "").join("\n\n");
  const renderedHtml = renderWrittenMailHtml(safeWritten ?? readMarkdown(bodyText), original?.html);
  const calendarPart = calendar === undefined ? [] : [describeCalendarPart(calendar)];
  if (renderedHtml === null && calendar === undefined) {
    return {
      contentTypeHeader:
        'Content-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64',
      body: toBase64Lines(plainText),
    };
  }
  const boundary = `airdust-alt-${NodeCrypto.randomBytes(12).toString("hex")}`;
  const parts = [
    ['Content-Type: text/plain; charset="UTF-8"', plainText],
    ...(renderedHtml === null ? [] : [['Content-Type: text/html; charset="UTF-8"', renderedHtml]]),
    ...calendarPart,
  ];
  const multipartBody = [
    ...parts.flatMap(([contentType = "", text = ""]) => [
      `--${boundary}`,
      contentType,
      "Content-Transfer-Encoding: base64",
      "",
      toBase64Lines(text),
    ]),
    `--${boundary}--`,
  ].join("\r\n");
  return {
    contentTypeHeader: `Content-Type: multipart/alternative; boundary="${boundary}"`,
    body: multipartBody,
  };
}

function buildRecipientHeaders(input: Rfc822MessageInput): Array<string> {
  if ([input.to, input.cc, input.bcc].every((list) => list === undefined || list.length === 0)) {
    throw new KnownFailure("At least one recipient is required");
  }
  const to = input.to.map((addr) => assertCleanHeaderValue("To", addr));
  if (to.some((addr) => !isValidEmailAddress(addr))) {
    throw new KnownFailure("Invalid To recipient address");
  }
  const cc = (input.cc ?? []).map((addr) => assertCleanHeaderValue("Cc", addr));
  if (cc.some((addr) => !isValidEmailAddress(addr))) {
    throw new KnownFailure("Invalid Cc recipient address");
  }
  return [
    `To: ${to.length > 0 ? to.join(",\r\n ") : "undisclosed-recipients:;"}`,
    ...(cc.length > 0 ? [`Cc: ${cc.join(",\r\n ")}`] : []),
  ];
}

function percentEncode(text: string): string {
  return encodeURIComponent(text).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** Writes a file name in numbered pieces when it is too long for one line. */
function encodeFileName(name: string): string {
  const pieces = splitByBytes(name, FILE_NAME_LINE_BYTES).map(percentEncode);
  if (pieces.length === 1) return `filename*=UTF-8''${pieces.join("")}`;
  return pieces
    .map((piece, index) => `filename*${index}*=${index === 0 ? "UTF-8''" : ""}${piece}`)
    .join(";\r\n ");
}

function attachmentNameParameters(name: string): {
  readonly type: string;
  readonly disposition: string;
} {
  const isPlain = /^[\x20-\x7e]*$/.test(name) && name.length <= FILE_NAME_LINE_BYTES;
  const quoted = `"${name.replace(/["\\]/g, "_")}"`;
  if (isPlain && quoted === `"${name}"`) {
    return { type: `name=${quoted}`, disposition: `filename=${quoted}` };
  }
  return {
    type: isPlain ? `name=${quoted}` : `name="${encodeWords(name)}"`,
    disposition: encodeFileName(name),
  };
}

function buildAttachmentPart(attachment: Rfc822Attachment, contentId?: string): string {
  const nameParameters = attachmentNameParameters(toOneLine(attachment.name));
  const mimeType = NOT_BASE64_TYPE_RE.test(attachment.mimeType)
    ? "application/octet-stream"
    : attachment.mimeType;
  return [
    `Content-Type: ${mimeType};\r\n ${nameParameters.type}`,
    "Content-Transfer-Encoding: base64",
    ...(contentId === undefined ? [] : [`Content-ID: <${contentId}>`]),
    `Content-Disposition: ${contentId === undefined ? "attachment" : "inline"};\r\n ${nameParameters.disposition}`,
    "",
    foldBase64(Buffer.from(attachment.bytes).toString("base64")),
  ].join("\r\n");
}

type BodyPart = ReturnType<typeof buildBodyParts>;

function joinParts(
  kind: "mixed" | "related",
  first: BodyPart,
  others: ReadonlyArray<string>,
): BodyPart {
  if (others.length === 0) return first;
  const boundary = `airdust-${kind}-${NodeCrypto.randomBytes(12).toString("hex")}`;
  const parts = [`${first.contentTypeHeader}\r\n\r\n${first.body}`, ...others];
  const rootType = kind === "related" ? ' type="multipart/alternative";' : "";
  return {
    contentTypeHeader: `Content-Type: multipart/${kind};${rootType} boundary="${boundary}"`,
    body: `${parts.map((part) => `--${boundary}\r\n${part}\r\n`).join("")}--${boundary}--`,
  };
}

function buildMessageParts(input: Rfc822MessageInput): BodyPart {
  const images = (input.original?.inlineImages ?? []).map((image) =>
    buildAttachmentPart({ ...image, bytes: Buffer.from(image.base64, "base64") }, image.contentId),
  );
  const text = joinParts("related", buildBodyParts(input), images);
  const invite = input.calendar === undefined ? [] : [toInviteFile(input.calendar)];
  const files = [...(input.attachments ?? []), ...invite].map((file) => buildAttachmentPart(file));
  return joinParts("mixed", text, files);
}

function buildThreadingHeaders(input: Rfc822MessageInput): Array<string> {
  const inReplyTo = assertCleanHeaderValue("In-Reply-To", input.inReplyTo ?? "");
  const references = assertCleanHeaderValue("References", input.references ?? inReplyTo);
  return [
    ...(inReplyTo.length > 0 ? [`In-Reply-To: ${inReplyTo}`] : []),
    ...(references.length > 0 ? [`References: ${references.split(/\s+/).join("\r\n ")}`] : []),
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
    `Subject: ${encodeSubject(input.subject)}`,
    `Date: ${formatRfc2822UtcDate(input.date ?? new Date())}`,
    `Message-ID: ${messageId}`,
    ...buildThreadingHeaders(input),
  ];
  const payload = buildMessageParts(input);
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
