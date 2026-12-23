import { decodeAttachmentBytes, parseEmlxBuffer } from "../adapters/mail/emlxParser.ts";
import { htmlToParagraphs } from "../adapters/mail/htmlText.ts";
import { contentIdKey } from "../adapters/mail/mimeDecoding.ts";
import { sanitizeMailHtml } from "../adapters/mail/sanitizeMailHtml.ts";
import { readSignatureFile } from "../adapters/mail/signatureFiles.ts";
import { renderPlainText } from "./markdownMailHtml.ts";

/** How PNG, JPEG, GIF and WebP pictures start, the kinds that every mail app shows. */
const PICTURE_BASE64_RE = /^(?:iVBORw0KGgo|\/9j\/|R0lGOD|UklGR)/;
/** Styles for a whole mail would also change the new text above the signature. */
const STYLE_BLOCK_RE = /<style\b[\s\S]*?<\/style>/gi;
const LINK_RE = /<a\b[^>]*?\shref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g;

/** A signature as Apple Mail has it, with its pictures inside the HTML. */
export interface MailSignature {
  readonly text: string;
  readonly html: string;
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
