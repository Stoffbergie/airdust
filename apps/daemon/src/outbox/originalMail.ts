import { formatMailAddresses } from "@airdust/shared/mailAddresses";

import { htmlToParagraphs } from "../adapters/formats/htmlText.ts";
// @effect-diagnostics globalDate:off
import { readMailAttachmentBytes, readShownMessage } from "../adapters/mail/attachmentReader.ts";
import type { ParsedEmlxAttachment, ParsedEmlxMessage } from "../adapters/mail/emlxParser.ts";
import { decodeMimeHeaderWord } from "../adapters/mail/mailSyncHelpers.ts";
import { sanitizeMailHtml } from "../adapters/mail/sanitizeMailHtml.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { headerAddresses } from "./mailParties.ts";
import { type OutgoingFile, readOutgoingFiles, saveOutgoingFile } from "./outgoingFiles.ts";
import { escapeHtml } from "./writtenHtml.ts";
import { renderPlainText } from "./writtenMailHtml.ts";

const QUOTE_STYLE = "margin:0 0 0 0.8ex;border-left:1px solid #ccc;padding-left:1ex";

/** Styles of the quoted message would also change the new text above it. */
const STYLE_BLOCK_RE = /<style\b[\s\S]*?<\/style>/gi;

/** An earlier message, written out the way it goes below the new text. */
export interface OriginalMail {
  readonly text: string;
  readonly html: string;
  readonly inlineImages?: ReadonlyArray<InlineImage> | undefined;
}

/** A picture that is a part of the mail and shown in its HTML. */
export interface InlineImage {
  readonly contentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly base64: string;
}

interface ForwardedMail {
  readonly subject: string;
  readonly original: OriginalMail;
  readonly attachments: ReadonlyArray<ParsedEmlxAttachment>;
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

function readBody(
  parsed: ParsedEmlxMessage,
  keptImages?: ReadonlyMap<string, string>,
): OriginalMail {
  const text = parsed.textBody || htmlToParagraphs(parsed.htmlBody).join("\n");
  const html = sanitizeMailHtml(parsed.htmlBody, keptImages);
  const hasContent = html.includes("<img") || htmlToParagraphs(html).length > 0;
  return { text, html: hasContent ? html : renderPlainText(text) };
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

function readInlineImages(
  store: StoreDb,
  itemId: string,
  attachments: ReadonlyArray<ParsedEmlxAttachment>,
): Array<InlineImage & { readonly partId: string }> {
  return attachments.flatMap(({ contentId, mimeType, partId }) => {
    if (contentId === undefined || !/^[^<>\s]+$/.test(contentId)) return [];
    if (!mimeType.startsWith("image/")) return [];
    const image = readMailAttachmentBytes(store, itemId, partId);
    if (image === undefined) return [];
    const base64 = image.bytes.toString("base64");
    return [{ contentId, partId, name: image.filename, mimeType, base64 }];
  });
}

/** The ways the text of a mail may write the name of one of its pictures. */
function nameImage(contentId: string): Array<[string, string]> {
  const names = [contentId, contentId.toLowerCase(), encodeURIComponent(contentId).toLowerCase()];
  return names.map((name) => [name, `cid:${contentId}`]);
}

/** Writes out a received message for forwarding, or returns nothing when it is not on this Mac. */
export function readForwardedMail(store: StoreDb, itemId: string): ForwardedMail | undefined {
  const parsed = readShownMessage(store, itemId);
  if (parsed === undefined) return undefined;
  const { headers } = parsed;
  const hasText = `${parsed.textBody}${parsed.htmlBody}`.trim() !== "";
  const hasFile = parsed.attachments.some(({ isDownloaded }) => isDownloaded);
  if (parsed.isPartial && !hasText && (parsed.isTextOmitted || !hasFile)) return undefined;
  const subject = decodeMimeHeaderWord(headers.get("subject") ?? "");
  const details = [
    ["From", formatMailAddresses(headerAddresses(headers, "from"))],
    ["Subject", subject],
    ["Date", formatSentDate(headers.get("date"))],
    ["To", formatMailAddresses(headerAddresses(headers, "to"))],
    ["Cc", formatMailAddresses(headerAddresses(headers, "cc"))],
  ].filter(([, value]) => value !== undefined && value !== "");
  const intro = [
    "Begin forwarded message:",
    "",
    ...details.map(([label, value]) => `${label}: ${value}`),
  ];
  const images = readInlineImages(store, itemId, parsed.attachments);
  const body = readBody(parsed, new Map(images.flatMap(({ contentId }) => nameImage(contentId))));
  const shown = images.filter(({ contentId }) => body.html.includes(`cid:${contentId}`));
  const shownParts = new Set(shown.map(({ partId }) => partId));
  return {
    subject,
    original: {
      text: `${intro.join("\n")}\n\n${body.text}`,
      html: `<div>${intro.map(escapeHtml).join("<br>")}</div><br><div>${body.html}</div>`,
      inlineImages: shown,
    },
    attachments: parsed.attachments.filter(({ partId }) => !shownParts.has(partId)),
  };
}

/** Keeps the original with the outgoing files, so it can still be sent once the mail has moved. */
export function saveOriginalMail(dataDir: string, original: OriginalMail): OutgoingFile {
  return saveOutgoingFile(dataDir, {
    name: "The original message",
    mimeType: "application/json",
    bytes: new TextEncoder().encode(JSON.stringify(original)),
  });
}

/**
 * Keeps the quote for a reply the same way. A reply is worth more than its quote, so it goes
 * without one when that cannot be saved.
 */
export function saveQuote(
  store: StoreDb,
  dataDir: string,
  itemId: string,
): OutgoingFile | undefined {
  try {
    const quote = quoteOriginalMail(store, itemId);
    return quote && saveOriginalMail(dataDir, quote);
  } catch {
    return undefined;
  }
}

function readSavedFile(dataDir: string, file: OutgoingFile): OriginalMail {
  const [saved] = readOutgoingFiles(dataDir, [file]);
  return JSON.parse(new TextDecoder().decode(saved?.bytes)) as OriginalMail;
}

function readIfSaved(dataDir: string, file: OutgoingFile | undefined): OriginalMail | undefined {
  try {
    return file && readSavedFile(dataDir, file);
  } catch {
    return undefined;
  }
}

/**
 * Loads what goes below the new text: the signature and then the earlier message. A forward needs
 * its original, a reply can do without its quote, and any mail without its signature.
 */
export function readMailBelow(
  dataDir: string,
  mail: {
    readonly signature?: OutgoingFile | undefined;
    readonly original?: OutgoingFile | undefined;
    readonly quote?: OutgoingFile | undefined;
  },
): OriginalMail | undefined {
  const original =
    mail.original === undefined
      ? readIfSaved(dataDir, mail.quote)
      : readSavedFile(dataDir, mail.original);
  const signature = readIfSaved(dataDir, mail.signature);
  if (signature === undefined || original === undefined) return signature ?? original;
  return {
    text: [signature.text, original.text].filter((text) => text !== "").join("\n\n"),
    html: `<div>${signature.html}</div><br>${original.html}`,
    inlineImages: [...(signature.inlineImages ?? []), ...(original.inlineImages ?? [])],
  };
}
