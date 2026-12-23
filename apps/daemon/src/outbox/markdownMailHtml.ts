const FORMATTING_MARKER_RE =
  /(\*\*[^*\n]+\*\*|(?:^|[\s(])_[^_\n]+_(?:$|[\s).,!?;:])|<u>[^<\n]+<\/u>|\[[^\]\n]+\]\((?:https?:\/\/|mailto:)[^)\s]+\)|(?:^|\n)(?:- |> ))/;

/** Escapes text for use in HTML content or attributes. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatTextSpan(escaped: string): string {
  let out = escaped;
  out = out.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,!?;:])/g, "$1<em>$2</em>");
  out = out.replace(/&lt;u&gt;((?:(?!&lt;\/u&gt;)[^\n])+?)&lt;\/u&gt;/g, "<u>$1</u>");
  return out;
}

const LINK_RE = /\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:)[^)\s]+)\)/g;

function formatInlineMarkdown(escapedLine: string): string {
  let token = "AIRDUSTLINKTOKEN";
  while (escapedLine.includes(token)) {
    token += "X";
  }
  const links: Array<string> = [];
  const masked = escapedLine.replace(LINK_RE, (_match, label: string, url: string) => {
    const idx = links.length;
    links.push(`<a href="${url}" rel="noopener noreferrer">${formatTextSpan(label)}</a>`);
    return `${token}${String(idx)}END`;
  });
  const formatted = formatTextSpan(masked);
  return links.reduce(
    (acc, html, idx) => acc.replace(`${token}${String(idx)}END`, () => html),
    formatted,
  );
}

function flushList(items: Array<string>, blocks: Array<string>): void {
  if (items.length === 0) return;
  blocks.push(`<ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>`);
  items.length = 0;
}

function flushQuote(lines: Array<string>, blocks: Array<string>): void {
  if (lines.length === 0) return;
  blocks.push(
    `<blockquote style="margin:0 0 12px;padding-left:12px;border-left:3px solid #d4d4d8;color:#52525b;">${lines.join("<br>")}</blockquote>`,
  );
  lines.length = 0;
}

function flushParagraph(lines: Array<string>, blocks: Array<string>): void {
  if (lines.length === 0) return;
  blocks.push(`<p style="margin:0 0 12px;">${lines.join("<br>")}</p>`);
  lines.length = 0;
}

/** Shows text in HTML with its own spaces, indents and empty lines. */
export function renderPlainText(text: string): string {
  return `<div style="margin:0 0 12px;white-space:pre-wrap;">${escapeHtml(text)}</div>`;
}

/**
 * Renders composer Markdown (`**bold**`, `_italic_`, `<u>underline</u>`, `- bullets`, `> quotes`,
 * `[label](https://...)`) to sanitized HTML with `originalHtml` below it, or returns `null` when
 * plain text says it all.
 */
export function renderMailHtmlFromMarkdown(bodyText: string, originalHtml = ""): string | null {
  const isPlain = !FORMATTING_MARKER_RE.test(bodyText);
  if (isPlain && originalHtml === "") return null;
  const written = isPlain ? renderPlainText(bodyText) : renderFormattedText(bodyText);
  return `<!doctype html><html><body style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;font-size:14px;line-height:1.5;">${written}${originalHtml}</body></html>`;
}

function renderFormattedText(bodyText: string): string {
  const blocks: Array<string> = [];
  const paragraphLines: Array<string> = [];
  const listItems: Array<string> = [];
  const quoteLines: Array<string> = [];

  for (const rawLine of bodyText.replace(/\r\n?/g, "\n").split("\n")) {
    if (rawLine.trim().length === 0) {
      flushParagraph(paragraphLines, blocks);
      flushList(listItems, blocks);
      flushQuote(quoteLines, blocks);
    } else if (rawLine.startsWith("- ")) {
      flushParagraph(paragraphLines, blocks);
      flushQuote(quoteLines, blocks);
      listItems.push(formatInlineMarkdown(escapeHtml(rawLine.slice(2))));
    } else if (rawLine.startsWith("> ")) {
      flushParagraph(paragraphLines, blocks);
      flushList(listItems, blocks);
      quoteLines.push(formatInlineMarkdown(escapeHtml(rawLine.slice(2))));
    } else {
      flushList(listItems, blocks);
      flushQuote(quoteLines, blocks);
      paragraphLines.push(formatInlineMarkdown(escapeHtml(rawLine)));
    }
  }
  flushParagraph(paragraphLines, blocks);
  flushList(listItems, blocks);
  flushQuote(quoteLines, blocks);

  return blocks.join("");
}
