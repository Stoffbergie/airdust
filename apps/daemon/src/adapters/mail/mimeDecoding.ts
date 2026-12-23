const LINE_FEED = 0x0a;
const CARRIAGE_RETURN = 0x0d;
const HYPHEN = 0x2d;

function decodeWith(bytes: Uint8Array, charset: string, fatal: boolean): string | undefined {
  try {
    return new TextDecoder(charset, { fatal }).decode(bytes);
  } catch {
    return undefined;
  }
}

/**
 * Decodes text in its declared charset. Without a usable one it is read as UTF-8, or as Western
 * text when it is not valid UTF-8, which is what older senders leave out.
 */
export function decodeText(bytes: Uint8Array, charset: string | undefined): string {
  const declared = charset?.trim().toLowerCase();
  if (declared !== undefined && declared !== "us-ascii") {
    const decoded = decodeWith(bytes, declared, false);
    if (decoded !== undefined) return decoded;
  }
  return decodeWith(bytes, "utf-8", true) ?? decodeWith(bytes, "windows-1252", false) ?? "";
}

/** Decodes `%41`-style escapes to bytes. */
export function percentDecode(text: string): Buffer {
  return Buffer.from(
    text.replace(/%([0-9a-f]{2})/gi, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    ),
    "latin1",
  );
}

/** One form for a part's Content-ID and for the `cid:` links to it, which may be escaped. */
export function contentIdKey(id: string): string {
  const bare = percentDecode(id.trim()).toString("latin1").replace(/^<|>$/g, "");
  return bare.toLowerCase();
}

function decodeQuotedPrintable(input: Buffer): Buffer {
  return Buffer.from(
    input
      .toString("latin1")
      .replace(/(?<![ \t])[ \t]+(?=\r?\n)/g, "")
      .replace(/=\r?\n/g, "")
      .replace(/=([0-9a-f]{2})/gi, (_, hex: string) =>
        String.fromCharCode(Number.parseInt(hex, 16)),
      ),
    "latin1",
  );
}

/** Undoes a part's `Content-Transfer-Encoding`. */
export function decodeTransfer(body: Buffer, encoding: string): Buffer {
  if (encoding === "base64") return Buffer.from(body.toString("latin1"), "base64");
  if (encoding === "quoted-printable") return decodeQuotedPrintable(body);
  return body;
}

/** Joins the lines a sending client wrapped (`format=flowed`), keeping quoted lines apart. */
export function unflowText(text: string, removeSpace: boolean): string {
  const paragraphs: Array<string> = [];
  let isOpen = false;
  let openQuote = "";
  for (const line of text.split("\n")) {
    const quote = /^>*/.exec(line)?.[0] ?? "";
    const content = line.slice(quote.length).replace(/^ /, "");
    const last = paragraphs.length - 1;
    const isSignatureLine = content === "-- ";
    const isWrapped = content.endsWith(" ") && !isSignatureLine;
    const kept = isWrapped && removeSpace ? content.slice(0, -1) : content;
    const isContinued = isOpen && quote === openQuote && !isSignatureLine;
    if (isContinued) paragraphs[last] = `${paragraphs[last] ?? ""}${kept}`;
    else paragraphs.push(quote.length > 0 ? `${quote} ${kept}` : kept);
    isOpen = isWrapped;
    openQuote = quote;
  }
  return paragraphs.join("\n");
}

function trimLineEnd(body: Buffer, start: number, end: number): number {
  let trimmed = end;
  if (trimmed > start && body[trimmed - 1] === LINE_FEED) trimmed -= 1;
  if (trimmed > start && body[trimmed - 1] === CARRIAGE_RETURN) trimmed -= 1;
  return trimmed;
}

/**
 * Splits a multipart body into its parts. Only a boundary on a line of its own counts, and a body
 * cut off before its closing boundary still gives its last part.
 */
export function splitMultipart(body: Buffer, boundary: string): Array<Buffer> {
  const marker = Buffer.from(`--${boundary}`, "latin1");
  const parts: Array<Buffer> = [];
  let partStart = -1;
  let found = body.indexOf(marker);
  while (found >= 0) {
    const after = found + marker.length;
    if (found > 0 && body[found - 1] !== LINE_FEED) {
      found = body.indexOf(marker, after);
      continue;
    }
    const lineEnd = body.indexOf(LINE_FEED, after);
    const restOfLine = body.toString("latin1", after, lineEnd < 0 ? body.length : lineEnd);
    if (/^(?:--)?[ \t\r]*$/.test(restOfLine)) {
      if (partStart >= 0) parts.push(body.subarray(partStart, trimLineEnd(body, partStart, found)));
      if (body[after] === HYPHEN || lineEnd < 0) return parts;
      partStart = lineEnd + 1;
    }
    found = body.indexOf(marker, after);
  }
  if (partStart >= 0) parts.push(body.subarray(partStart));
  return parts;
}
