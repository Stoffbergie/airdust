// @effect-diagnostics globalDate:off
import { readShownMessage } from "../adapters/mail/attachmentReader.ts";
import type { ParsedEmlxMessage } from "../adapters/mail/emlxParser.ts";
import { htmlToParagraphs } from "../adapters/mail/htmlText.ts";
import { sanitizeMailHtml } from "../adapters/mail/sanitizeMailHtml.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { escapeHtml, renderPlainText } from "./markdownMailHtml.ts";
import { type OutgoingFile, readOutgoingFiles, saveOutgoingFile } from "./outgoingFiles.ts";
import { headerAddresses } from "./replyContext.ts";

const QUOTE_STYLE = "margin:0 0 0 0.8ex;border-left:1px solid #ccc;padding-left:1ex";

/** Styles of the quoted message would also change the new text above it. */
const STYLE_BLOCK_RE = /<style\b[\s\S]*?<\/style>/gi;

/** The message being answered, written out the way it goes below the new text. */
export interface OriginalMail {
  readonly text: string;
  readonly html: string;
}

function formatSentDate(header: string | undefined): string | undefined {
  const date = new Date(header ?? "");
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function readBody(parsed: ParsedEmlxMessage): OriginalMail {
  const text = parsed.textBody || htmlToParagraphs(parsed.htmlBody).join("\n");
  const html = sanitizeMailHtml(parsed.htmlBody);
  return { text, html: html || renderPlainText(text) };
}

/** Quotes a received message for a reply, or returns nothing when there is no text to quote. */
function quoteOriginalMail(store: StoreDb, itemId: string): OriginalMail | undefined {
  const parsed = readShownMessage(store, itemId);
  if (parsed === undefined) return undefined;
  const { headers } = parsed;
  const from = headerAddresses(headers, "from")[0];
  const sender = from === undefined ? "" : `${from.name} <${from.address}>`.trim();
  const sentDate = formatSentDate(headers.get("date"));
  const intro = sentDate === undefined ? `${sender} wrote:` : `On ${sentDate}, ${sender} wrote:`;
  const body = readBody(parsed);
  if (body.text.trim() === "" && !body.html.includes("<img")) return undefined;
  const quotedHtml = body.html.replace(STYLE_BLOCK_RE, "");
  const quotedLines = body.text.split(/\r?\n/).map((line) => `> ${line}`.trimEnd());
  return {
    text: `${intro}\n${quotedLines.join("\n")}`,
    html: `<div>${escapeHtml(intro)}</div><blockquote type="cite" style="${QUOTE_STYLE}">${quotedHtml}</blockquote>`,
  };
}

/**
 * Keeps the quote for a reply with the outgoing files, so it can still be sent once the mail has
 * moved. A reply is worth more than its quote, so it goes without one when that cannot be saved.
 */
export function saveQuote(
  store: StoreDb,
  dataDir: string,
  itemId: string,
): OutgoingFile | undefined {
  try {
    const quote = quoteOriginalMail(store, itemId);
    if (quote === undefined) return undefined;
    return saveOutgoingFile(dataDir, {
      name: "The original message",
      mimeType: "application/json",
      bytes: new TextEncoder().encode(JSON.stringify(quote)),
    });
  } catch {
    return undefined;
  }
}

/** Loads a quote kept by `saveQuote`, if it is still there. */
export function readQuote(
  dataDir: string,
  file: OutgoingFile | undefined,
): OriginalMail | undefined {
  if (file === undefined) return undefined;
  try {
    const [saved] = readOutgoingFiles(dataDir, [file]);
    return JSON.parse(new TextDecoder().decode(saved?.bytes)) as OriginalMail;
  } catch {
    return undefined;
  }
}
