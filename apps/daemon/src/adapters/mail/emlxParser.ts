// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";

/** Zero-copy parsed email attachment slice from an `.emlx` file. */
export interface ParsedEmlxAttachment {
  readonly partId: string;
  readonly filename: string;
  readonly mimeType: string;
  readonly encoding: string;
  readonly contentId?: string | undefined;
  readonly isInline: boolean;
  readonly sizeBytes: number;
  readonly isDownloaded: boolean;
  readonly rawSlice: Buffer;
}

/** Parsed RFC 822 message extracted lazily from an Apple Mail `.emlx` or `.partial.emlx` file. */
export interface ParsedEmlxMessage {
  readonly messageId: string;
  readonly subject: string;
  readonly from: string;
  readonly to: ReadonlyArray<string>;
  readonly cc: ReadonlyArray<string>;
  readonly textBody: string;
  readonly htmlBody: string;
  readonly isPartial: boolean;
  readonly attachments: ReadonlyArray<ParsedEmlxAttachment>;
}

function parseHeaders(headerBlock: string): Map<string, string> {
  const map = new Map<string, string>();
  const unfolded = headerBlock.replace(/\r?\n[ \t]+/g, " ");
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) {
      continue;
    }
    map.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
  }
  return map;
}

function splitAddresses(raw: string | undefined): Array<string> {
  if (raw === undefined || raw.trim().length === 0) {
    return [];
  }
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function extractBoundary(contentType: string): string | undefined {
  const match = /boundary\s*=\s*"?([^";\r\n]+)"?/i.exec(contentType);
  return match?.[1]?.trim();
}

function extractCharset(contentType: string): string {
  const match = /charset\s*=\s*"?([^";\r\n]+)"?/i.exec(contentType);
  return match?.[1]?.trim().toLowerCase() ?? "utf-8";
}

function extractFilename(headers: Map<string, string>): string | undefined {
  const disp = headers.get("content-disposition") ?? "";
  const ct = headers.get("content-type") ?? "";
  const match =
    /filename\s*=\s*"?([^";\r\n]+)"?/i.exec(disp) ?? /name\s*=\s*"?([^";\r\n]+)"?/i.exec(ct);
  return match?.[1]?.trim();
}

function splitHeaderAndBody(buf: Buffer): { readonly head: string; readonly body: Buffer } {
  const crlf = buf.indexOf("\r\n\r\n");
  if (crlf >= 0) {
    return { head: buf.subarray(0, crlf).toString("utf8"), body: buf.subarray(crlf + 4) };
  }
  const lf = buf.indexOf("\n\n");
  if (lf >= 0) {
    return { head: buf.subarray(0, lf).toString("utf8"), body: buf.subarray(lf + 2) };
  }
  return { head: buf.toString("utf8"), body: Buffer.alloc(0) };
}

function decodeQuotedPrintable(input: Buffer): Buffer {
  const raw = input.toString("latin1").replace(/=\r?\n/g, "");
  const bytes: Array<number> = [];
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] === "=" && i + 2 < raw.length && /^[0-9A-Fa-f]{2}$/.test(raw.slice(i + 1, i + 3))) {
      bytes.push(parseInt(raw.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(raw.charCodeAt(i));
    }
  }
  return Buffer.from(bytes);
}

function decodePartText(body: Buffer, headers: Map<string, string>): string {
  const enc = (headers.get("content-transfer-encoding") ?? "").trim().toLowerCase();
  let decodedBytes = body;
  if (enc === "base64") {
    decodedBytes = Buffer.from(body.toString("ascii").replace(/\s+/g, ""), "base64");
  } else if (enc === "quoted-printable") {
    decodedBytes = decodeQuotedPrintable(body);
  }
  const charset = extractCharset(headers.get("content-type") ?? "");
  try {
    return new TextDecoder(charset).decode(decodedBytes).trim();
  } catch {
    return decodedBytes.toString("utf8").trim();
  }
}

function estimateBase64Bytes(slice: Buffer): number {
  const trimmed = slice.toString("ascii").replace(/\s+/g, "");
  return Math.floor((trimmed.length * 3) / 4);
}

function isInlineAttachment(disp: string, mimeType: string, contentId?: string): boolean {
  if (disp.startsWith("attachment")) return false;
  if (disp.startsWith("inline")) return true;
  return mimeType.startsWith("image/") && contentId !== undefined;
}

function extractAttachmentPart(
  partId: string,
  headers: Map<string, string>,
  partBody: Buffer,
): ParsedEmlxAttachment {
  const ct = (headers.get("content-type") ?? "text/plain").toLowerCase();
  const disp = (headers.get("content-disposition") ?? "").toLowerCase();
  const filename = extractFilename(headers);
  const enc = (headers.get("content-transfer-encoding") ?? "").toLowerCase();
  const appleLen = Number(headers.get("x-apple-content-length") ?? "0");
  const isOmitted = appleLen > 0 && partBody.toString("ascii").trim().length === 0;
  let sizeBytes = partBody.length;
  if (isOmitted) {
    sizeBytes = appleLen;
  } else if (enc === "base64") {
    sizeBytes = estimateBase64Bytes(partBody);
  }
  const mimeType = ct.split(";")[0]?.trim() ?? "application/octet-stream";
  const contentId = headers.get("content-id")?.replace(/^<|>$/g, "");
  return {
    partId,
    filename: filename ?? `attachment-${partId}`,
    mimeType,
    encoding: enc.trim(),
    contentId,
    isInline: isInlineAttachment(disp, mimeType, contentId),
    sizeBytes,
    isDownloaded: !isOmitted,
    rawSlice: partBody,
  };
}

/** Decodes a lazy parsed `.emlx` attachment slice according to its transfer encoding. */
export function decodeAttachmentBytes(att: ParsedEmlxAttachment): Buffer {
  if (att.encoding === "base64") {
    return Buffer.from(att.rawSlice.toString("ascii").replace(/\s+/g, ""), "base64");
  }
  if (att.encoding === "quoted-printable") {
    return decodeQuotedPrintable(att.rawSlice);
  }
  return att.rawSlice;
}

interface MultipartAcc {
  textBody: string;
  htmlBody: string;
  readonly attachments: Array<ParsedEmlxAttachment>;
}

function isAttachmentPart(
  ct: string,
  disp: string,
  headers: Map<string, string>,
  bodyLen: number,
): boolean {
  if (disp.startsWith("attachment") || extractFilename(headers) !== undefined) return true;
  return ct.startsWith("image/") && headers.get("content-id") !== undefined && bodyLen > 0;
}

function applyMultipartPart(acc: MultipartAcc, partId: string, slice: Buffer, depth: number): void {
  const { head, body: partBody } = splitHeaderAndBody(slice);
  const headers = parseHeaders(head);
  const rawCt = headers.get("content-type") ?? "text/plain";
  const ct = rawCt.toLowerCase();
  const disp = (headers.get("content-disposition") ?? "").toLowerCase();

  if (ct.startsWith("multipart/") && depth < 6) {
    const nestedBoundary = extractBoundary(rawCt);
    if (nestedBoundary !== undefined) {
      parseMultipartInto(acc, partBody, {
        boundary: nestedBoundary,
        prefix: `${partId}.`,
        depth: depth + 1,
      });
      return;
    }
  }
  if (isAttachmentPart(ct, disp, headers, partBody.length)) {
    acc.attachments.push(extractAttachmentPart(partId, headers, partBody));
    return;
  }
  if (ct.startsWith("text/plain") && acc.textBody.length === 0) {
    acc.textBody = decodePartText(partBody, headers);
  } else if (ct.startsWith("text/html") && acc.htmlBody.length === 0) {
    acc.htmlBody = decodePartText(partBody, headers);
  }
}

function stripBoundaryEol(body: Buffer, start: number, next: number): number {
  let end = next;
  if (end > start && body[end - 1] === 0x0a) {
    end -= 1;
    if (end > start && body[end - 1] === 0x0d) {
      end -= 1;
    }
  }
  return end;
}

function parseMultipartInto(
  acc: MultipartAcc,
  body: Buffer,
  opts: { readonly boundary: string; readonly prefix: string; readonly depth: number },
): void {
  const delimiter = Buffer.from(`--${opts.boundary}`);
  let cursor = body.indexOf(delimiter);
  let partIdx = 0;

  while (cursor >= 0 && partIdx < 64) {
    const start = cursor + delimiter.length;
    if (body[start] === 0x2d && body[start + 1] === 0x2d) {
      break;
    }
    const next = body.indexOf(delimiter, start);
    if (next < 0) {
      break;
    }
    partIdx += 1;
    const partEnd = stripBoundaryEol(body, start, next);
    applyMultipartPart(
      acc,
      `${opts.prefix}${String(partIdx)}`,
      body.subarray(start, partEnd),
      opts.depth,
    );
    cursor = next;
  }
}

function buildMessageEnvelope(headers: Map<string, string>, isPartial: boolean) {
  return {
    messageId: headers.get("message-id") ?? "",
    subject: headers.get("subject") ?? "",
    from: headers.get("from") ?? "",
    to: splitAddresses(headers.get("to")),
    cc: splitAddresses(headers.get("cc")),
    isPartial,
  };
}

/** Parses an Apple Mail `.emlx` / `.partial.emlx` buffer without eagerly decoding attachments. */
export function parseEmlxBuffer(raw: Buffer, isPartial = false): ParsedEmlxMessage {
  const nl = raw.indexOf(0x0a);
  const declaredLen = nl > 0 ? Number(raw.subarray(0, nl).toString("ascii").trim()) : 0;
  const rfc822 =
    declaredLen > 0 && nl + 1 + declaredLen <= raw.length
      ? raw.subarray(nl + 1, nl + 1 + declaredLen)
      : raw;
  const { head, body } = splitHeaderAndBody(rfc822);
  const headers = parseHeaders(head);
  const ct = headers.get("content-type") ?? "text/plain";
  const boundary = extractBoundary(ct);
  const base = buildMessageEnvelope(headers, isPartial);

  if (boundary !== undefined) {
    const acc: MultipartAcc = { textBody: "", htmlBody: "", attachments: [] };
    parseMultipartInto(acc, body, { boundary, prefix: "", depth: 0 });
    return {
      ...base,
      textBody: acc.textBody,
      htmlBody: acc.htmlBody,
      attachments: acc.attachments,
    };
  }

  const bodyText = decodePartText(body, headers);
  const isHtml = ct.toLowerCase().includes("text/html");
  return {
    ...base,
    textBody: isHtml ? "" : bodyText,
    htmlBody: isHtml ? bodyText : "",
    attachments: [],
  };
}

/** Lazily reads and parses an `.emlx` or `.partial.emlx` file from disk. */
export function readEmlxFile(filePath: string): ParsedEmlxMessage | undefined {
  if (!NodeFS.existsSync(filePath)) {
    return undefined;
  }
  const raw = NodeFS.readFileSync(filePath);
  return parseEmlxBuffer(raw, filePath.endsWith(".partial.emlx"));
}
