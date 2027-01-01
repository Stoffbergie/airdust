// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import { htmlToParagraphs } from "../adapters/formats/htmlText.ts";
import { contentIdKey } from "../adapters/formats/mimeDecoding.ts";
import { decodeAttachmentBytes, parseEmlxBuffer } from "../adapters/mail/emlxParser.ts";
import { sanitizeMailHtml } from "../adapters/mail/sanitizeMailHtml.ts";
import { readSignatureFile } from "../adapters/mail/signatureFiles.ts";
import { type InlineImage, type OriginalMail, saveOriginalMail } from "./originalMail.ts";
import type { OutgoingFile } from "./outgoingFiles.ts";
import { renderPlainText } from "./writtenMailHtml.ts";

/** How PNG, JPEG, GIF and WebP pictures start, the kinds that every mail app shows. */
const PICTURE_BASE64_RE = /^(?:iVBORw0KGgo|\/9j\/|R0lGOD|UklGR)/;
/** Styles for a whole mail would also change the new text above the signature. */
const STYLE_BLOCK_RE = /<style\b[\s\S]*?<\/style>/gi;
const DATA_PICTURE_RE = /data:(image\/[\w.+-]+);base64,([\w+/=\s]+)/gi;
const LINK_RE = /<a\b[^>]*?\shref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g;

/** A signature as Apple Mail has it, with its pictures inside the HTML. */
export interface MailSignature {
  readonly text: string;
  readonly html: string;
}

/** Whether a mail goes with a signature, and the one it goes with. */
export interface SignedMail {
  /** Not set when there was none to show. */
  readonly withSignature?: boolean | undefined;
  readonly signature?: OutgoingFile | undefined;
}

/** Adds the address of each link behind its words, for the plain text of a mail. */
function withLinkAddresses(html: string): string {
  return html.replace(LINK_RE, (link: string, href: string, label: string) => {
    const address = href.replace(/^(?:https?:\/\/|mailto:|tel:)/, "").replace(/\/$/, "");
    return address === "" || label.includes(address) ? link : `${label} &lt;${href}&gt;`;
  });
}

/** The words of a signature for the plain text of a mail, with the empty lines between them. */
function toPlainText(html: string): string {
  const parts = withLinkAddresses(html).split(/<br\b[^>]*>/);
  const lines = parts.map((part) => htmlToParagraphs(`${part}|`).join("\n").replace(/ ?\|$/, ""));
  return lines.join("\n").trim();
}

function parseSignature(raw: Buffer): MailSignature | undefined {
  const { textBody, htmlBody, attachments } = parseEmlxBuffer(raw);
  const pictures = attachments.flatMap((file) => {
    const base64 = decodeAttachmentBytes(file).toString("base64");
    if (!file.mimeType.startsWith("image/") || !PICTURE_BASE64_RE.test(base64)) return [];
    return [
      [contentIdKey(file.contentId ?? ""), `data:${file.mimeType};base64,${base64}`],
    ] as const;
  });
  const html = sanitizeMailHtml(htmlBody, new Map(pictures)).replace(STYLE_BLOCK_RE, "");
  const text = html === "" ? textBody : toPlainText(html);
  if (text === "" && !html.includes("<img")) return undefined;
  return { text, html: html || renderPlainText(text) };
}

/**
 * Reads the signature Apple Mail uses for an account. Whatever is wrong with Mail's files, the
 * answer is only that there is none.
 */
export function readMailSignature(accountId: string): MailSignature | undefined {
  try {
    const raw = readSignatureFile(accountId);
    return raw && parseSignature(raw);
  } catch {
    return undefined;
  }
}

/** Many mail apps show no pictures that are part of the HTML, so they go as parts of the mail. */
function withPictureParts({ text, html }: MailSignature): OriginalMail {
  const inlineImages: Array<InlineImage> = [];
  const linkedHtml = html.replace(DATA_PICTURE_RE, (_data, mimeType: string, base64: string) => {
    const contentId = `signature-${NodeCrypto.randomUUID()}@airdust.local`;
    const name = `signature.${mimeType.slice("image/".length)}`;
    inlineImages.push({ contentId, name, mimeType, base64 });
    return `cid:${contentId}`;
  });
  return { text, html: linkedHtml, inlineImages };
}

/**
 * Keeps the signature with a mail that is being queued. A mail is worth more than its signature, so
 * it goes without one when that cannot be saved.
 */
export function signMail(
  { dataDir, mode }: { readonly dataDir: string; readonly mode: "live" | "local-fixtures" },
  accountId: string,
  withSignature: unknown,
): SignedMail {
  if (withSignature === false) return { withSignature };
  if (withSignature !== true || mode !== "live") return {};
  try {
    const signature = readMailSignature(accountId);
    const saved = signature && saveOriginalMail(dataDir, withPictureParts(signature));
    return { withSignature, signature: saved };
  } catch {
    return { withSignature };
  }
}
