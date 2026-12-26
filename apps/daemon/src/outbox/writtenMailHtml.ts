import type { WrittenText } from "@airdust/contracts";
import { isPlainWritten, toPlainText } from "@airdust/shared/writtenText";

import { escapeHtml, type HtmlFlavor, renderWrittenHtml } from "./writtenHtml.ts";

const QUOTE_STYLE =
  "margin:0 0 12px;padding-left:12px;border-left:3px solid #d4d4d8;color:#52525b;";

const MAIL_FLAVOR: HtmlFlavor = {
  textTag: 'div style="margin:0 0 12px;"',
  quoteTag: `blockquote style="${QUOTE_STYLE}"`,
  renderTarget: ({ href, mentionId }, html) => {
    const target = mentionId?.includes("@") === true ? `mailto:${mentionId}` : href;
    if (target === undefined) return html;
    return `<a href="${escapeHtml(target)}" rel="noopener noreferrer">${html}</a>`;
  },
};

/** Shows text in HTML with its own spaces, indents and empty lines. */
export function renderPlainText(text: string): string {
  return `<div style="margin:0 0 12px;white-space:pre-wrap;">${escapeHtml(text)}</div>`;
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
