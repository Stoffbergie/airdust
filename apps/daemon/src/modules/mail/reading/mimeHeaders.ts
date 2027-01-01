import { decodeText, percentDecode } from "../../../formats/mimeDecoding.ts";
import { decodeMimeHeaderWord } from "../../../formats/mimeHeaderWords.ts";

/** Header fields of one MIME part by lower-case name; the first of a repeated field wins. */
export type MimeHeaders = ReadonlyMap<string, string>;

/** A header such as `Content-Type`: its value and its parameters, decoded for display. */
export interface ParameterHeader {
  readonly value: string;
  readonly parameters: ReadonlyMap<string, string>;
}

const PARAMETER_RE = /;\s*([^\s=;*]+)(?:\*(\d+))?(\*)?\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^;]*))/gs;

/** Splits a MIME part into its header fields and its body. */
export function splitHeadersAndBody(part: Buffer): {
  readonly headers: MimeHeaders;
  readonly body: Buffer;
} {
  const separator = /^\r?\n|\r?\n\r?\n/.exec(part.toString("latin1", 0, findHeaderEnd(part) + 4));
  if (separator === null) return { headers: parseHeaders(part), body: Buffer.alloc(0) };
  return {
    headers: parseHeaders(part.subarray(0, separator.index)),
    body: part.subarray(separator.index + separator[0].length),
  };
}

function findHeaderEnd(part: Buffer): number {
  const ends = [part.indexOf("\r\n\r\n"), part.indexOf("\n\n")].filter((index) => index >= 0);
  return ends.length > 0 ? Math.min(...ends) : part.length;
}

function parseHeaders(block: Buffer): MimeHeaders {
  const headers = new Map<string, string>();
  const unfolded = decodeText(block, undefined).replace(/\r?\n(?=[ \t])/g, "");
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(":");
    const name = line.slice(0, colon).trim().toLowerCase();
    if (colon > 0 && !headers.has(name)) headers.set(name, line.slice(colon + 1).trim());
  }
  return headers;
}

interface ParameterPiece {
  readonly section: number;
  readonly isEncoded: boolean;
  readonly text: string;
}

function decodePieces(pieces: ReadonlyArray<ParameterPiece>): string {
  const sorted = pieces.toSorted((a, b) => a.section - b.section);
  if (!sorted.some((piece) => piece.isEncoded)) {
    return decodeMimeHeaderWord(sorted.map((piece) => piece.text).join(""));
  }
  const first = sorted[0]?.isEncoded === true ? sorted[0].text : "";
  const prefix = /^([^']*)'[^']*'/.exec(first);
  const bytes = sorted.map((piece, index) => {
    const text = index === 0 && prefix !== null ? piece.text.slice(prefix[0].length) : piece.text;
    return piece.isEncoded ? percentDecode(text) : Buffer.from(text, "utf8");
  });
  return decodeText(Buffer.concat(bytes), prefix?.[1] || "utf-8");
}

function readPieces(text: string): Map<string, Array<ParameterPiece>> {
  const piecesByKey = new Map<string, Array<ParameterPiece>>();
  for (const [, name = "", section, star, quoted, plain = ""] of text.matchAll(PARAMETER_RE)) {
    const isExtended = section !== undefined || star !== undefined;
    const key = `${name.toLowerCase()}${isExtended ? "*" : ""}`;
    const piece = {
      section: Number(section ?? "0"),
      isEncoded: star !== undefined,
      text: quoted?.replace(/\\(.)/gs, "$1") ?? plain.trim(),
    };
    const pieces = piecesByKey.get(key) ?? [];
    pieces.push(piece);
    piecesByKey.set(key, pieces);
  }
  return piecesByKey;
}

/**
 * Parses a header with parameters, joining parameters split over several pieces (RFC 2231) and
 * decoding the names of files in other alphabets.
 */
export function parseParameterHeader(raw: string | undefined): ParameterHeader {
  const text = raw ?? "";
  const parameters = new Map<string, string>();
  for (const [key, pieces] of readPieces(text)) {
    const name = key.replace("*", "");
    if (key !== name || !parameters.has(name)) parameters.set(name, decodePieces(pieces));
  }
  const value = (text.split(";")[0] ?? "").replace(/\([^()]*\)/g, "");
  return { value: value.trim().toLowerCase(), parameters };
}

/** An encoded word, a bracketed address, a comment, or one plain run of text. */
const UNQUOTED_TOKEN_RE =
  /=\?[^?\s]+\?[bq]\?[^?]*\?=|<[^<>]*>|\((?:[^()]|\([^()]*\))*\)|[^"<(,;:=]+|./gis;
/** The same, or a quoted string, up to the end when its quote is never closed. */
const ADDRESS_TOKEN_RE = new RegExp(
  `"(?:\\\\.?|[^"\\\\])*("|$)|${UNQUOTED_TOKEN_RE.source}`,
  UNQUOTED_TOKEN_RE.flags,
);

/** Cuts an address header into tokens. A quote that is never closed is plain text. */
function readAddressTokens(header: string): Array<string> {
  const tokens: Array<string> = [];
  for (const match of header.matchAll(ADDRESS_TOKEN_RE)) {
    if (match[1] === "") {
      return [...tokens, ...(header.slice(match.index).match(UNQUOTED_TOKEN_RE) ?? [])];
    }
    tokens.push(match[0]);
  }
  return tokens;
}

interface AddressEntry {
  name: string;
  written: string;
  hasAtSign: boolean;
  bracketed: string | undefined;
}

function startAddressEntry(): AddressEntry {
  return { name: "", written: "", hasAtSign: false, bracketed: undefined };
}

function formatAddressEntry(entry: AddressEntry): string {
  const address = (entry.bracketed ?? entry.written).trim();
  const name = entry.bracketed === undefined ? "" : decodeMimeHeaderWord(entry.name).trim();
  return address.length > 0 && name.length > 0 ? `${name} <${address}>` : address;
}

function addToAddressEntry(entry: AddressEntry, token: string): void {
  const isWhole = token.length > 1;
  if (isWhole && token.startsWith("(")) return;
  if (isWhole && token.startsWith("<")) {
    entry.bracketed ??= token.slice(1, -1);
    return;
  }
  const isQuoted = isWhole && token.startsWith('"');
  entry.name += isQuoted ? token.slice(1, -1).replace(/\\(.)/gs, "$1") : token;
  entry.written += token;
  entry.hasAtSign ||= token.includes("@");
}

/** Splits an address header into readable `Name <address>` entries, one per recipient. */
export function parseAddressHeader(raw: string | undefined): Array<string> {
  const entries: Array<AddressEntry> = [];
  let entry = startAddressEntry();
  for (const token of readAddressTokens(raw ?? "")) {
    const endsGroupName = token === ":" && !entry.hasAtSign;
    if (token === "," || token === ";") entries.push(entry);
    if (token === "," || token === ";" || endsGroupName) entry = startAddressEntry();
    else addToAddressEntry(entry, token);
  }
  return [...entries, entry].map(formatAddressEntry).filter((address) => address.length > 0);
}
