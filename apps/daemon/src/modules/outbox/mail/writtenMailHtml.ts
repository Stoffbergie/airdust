import type { WrittenText } from "@airdust/contracts";
import { readTypedRecipients } from "@airdust/shared/mail/mailAddresses";
import { isPlainWritten, toPlainText } from "@airdust/shared/writing/writtenText";

import { escapeHtml, type HtmlFlavor, renderWrittenHtml } from "../writtenHtml.ts";

const QUOTE_STYLE =
  "margin:0 0 12px;padding-left:12px;border-left:3px solid #d4d4d8;color:#52525b;";

function toMailtoHref(address: string): string {
  return `mailto:${address.replace(/[%#?&\s<>"]/g, (character) => encodeURIComponent(character))}`;
}

const MAIL_FLAVOR: HtmlFlavor = {
  textTag: 'div style="margin:0 0 12px;"',
  quoteTag: `blockquote style="${QUOTE_STYLE}"`,
  renderTarget: ({ href, mentionId }, html) => {
    const target = mentionId?.includes("@") === true ? toMailtoHref(mentionId) : href;
    if (target === undefined) return html;
    return `<a href="${escapeHtml(target)}" rel="noopener noreferrer">${html}</a>`;
  },
};

/** Shows text in HTML with its own spaces, indents and empty lines. */
export function renderPlainText(text: string): string {
  return `<div style="margin:0 0 12px;white-space:pre-wrap;">${escapeHtml(text)}</div>`;
}

function extractLowerAddresses(entries: ReadonlyArray<string> | undefined): ReadonlyArray<string> {
  if (entries === undefined || entries.length === 0) return [];
  return entries.flatMap((entry) =>
    readTypedRecipients(entry).flatMap(({ person }) =>
      person === undefined ? [] : [person.address.toLowerCase()],
    ),
  );
}

/** Removes mention links for recipients who only appear in Bcc so their addresses stay hidden. */
export function stripBccMentions(
  written: WrittenText | undefined,
  to: ReadonlyArray<string>,
  cc: ReadonlyArray<string> | undefined,
  bcc: ReadonlyArray<string> | undefined,
): WrittenText | undefined {
  if (written === undefined || bcc === undefined || bcc.length === 0) return written;
  const visible = new Set([...extractLowerAddresses(to), ...extractLowerAddresses(cc)]);
  const hidden = new Set(extractLowerAddresses(bcc).filter((address) => !visible.has(address)));
  if (hidden.size === 0) return written;
  return written.map((block) => ({
    ...block,
    spans: block.spans.flatMap((span) => {
      if (span.mentionId === undefined || !hidden.has(span.mentionId.toLowerCase())) return [span];
      const lowerText = span.text.toLowerCase();
      for (const address of hidden) {
        if (lowerText.includes(address)) return [];
      }
      const { mentionId: _hidden, ...plain } = span;
      return [plain];
    }),
  }));
}

/**
 * Renders a message to HTML with `originalHtml` below it, or returns `null` when plain text says it
 * all.
 */
export function renderWrittenMailHtml(written: WrittenText, originalHtml = ""): string | null {
  const isPlain = isPlainWritten(written);
  if (isPlain && originalHtml === "") return null;
  const html = isPlain
    ? renderPlainText(toPlainText(written))
    : renderWrittenHtml(written, MAIL_FLAVOR);
  return `<!doctype html><html><body style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;font-size:14px;line-height:1.5;">${html}${originalHtml}</body></html>`;
}
