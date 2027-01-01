const RFC2047_WORD_RE = /=\?([^?]+)\?([bq])\?([^?]*)\?=/gi;
const RFC2047_RUN_RE = /(?:=\?[^?]+\?[bq]\?[^?]*\?=(?:\s+(?==\?))?)+/gi;

function decodeQuotedPrintableBytes(raw: string): Uint8Array {
  const bytes: Array<number> = [];
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === "_") {
      bytes.push(0x20);
    } else if (ch === "=" && i + 2 < raw.length) {
      const hex = Number.parseInt(raw.slice(i + 1, i + 3), 16);
      if (Number.isFinite(hex)) {
        bytes.push(hex);
        i += 2;
      } else {
        bytes.push(ch.charCodeAt(0));
      }
    } else if (ch !== undefined) {
      bytes.push(ch.charCodeAt(0));
    }
  }
  return Uint8Array.from(bytes);
}

function concatUint8Arrays(chunks: ReadonlyArray<Uint8Array>): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

function decodeCharsetBytes(charset: string, chunks: ReadonlyArray<Uint8Array>): string {
  const merged = concatUint8Arrays(chunks);
  try {
    return new TextDecoder(charset, { fatal: false }).decode(merged);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(merged);
  }
}

function parseEncodedWordPart(match: RegExpExecArray): {
  readonly charset: string;
  readonly bytes: Uint8Array;
} {
  const rawCharset = (match[1] ?? "utf-8").trim().toLowerCase();
  const charset = rawCharset === "utf8" ? "utf-8" : rawCharset;
  const encoding = (match[2] ?? "").toLowerCase();
  const payload = match[3] ?? "";
  const bytes =
    encoding === "b"
      ? Uint8Array.from(Buffer.from(payload, "base64"))
      : decodeQuotedPrintableBytes(payload);
  return { charset, bytes };
}

function decodeEncodedWordRun(run: string): string {
  const parts = Array.from(run.matchAll(RFC2047_WORD_RE), parseEncodedWordPart);
  if (parts.length === 0) return run;
  let out = "";
  let currentCharset = parts[0]?.charset ?? "utf-8";
  let chunks: Array<Uint8Array> = [];
  for (const part of parts) {
    if (part.charset !== currentCharset) {
      out += decodeCharsetBytes(currentCharset, chunks);
      currentCharset = part.charset;
      chunks = [];
    }
    chunks.push(part.bytes);
  }
  return out + decodeCharsetBytes(currentCharset, chunks);
}

/** Decodes RFC 2047 MIME encoded-words, joining adjacent same-charset chunks before UTF-8 decoding. */
export function decodeMimeHeaderWord(input: string): string {
  if (!input.includes("=?")) return input;
  return input.replace(RFC2047_RUN_RE, (run) => decodeEncodedWordRun(run));
}
