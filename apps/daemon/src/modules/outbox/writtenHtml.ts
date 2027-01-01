import type { WrittenSpan, WrittenText } from "@airdust/contracts";
import { groupWritten, linkAddresses, type WrittenRun } from "@airdust/shared/writing/writtenText";

/** How one app wants the parts of a message that apps write differently. */
export interface HtmlFlavor {
  readonly textTag: string;
  readonly quoteTag: string;
  /** Wraps the words of a mention or link, whose text is escaped already. */
  readonly renderTarget: (span: WrittenSpan, html: string) => string;
}

/** Escapes text for use in HTML content or attributes. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** HTML shows a tab or several spaces in a row as one space, and none at the start of a line. */
function renderText(spans: ReadonlyArray<WrittenSpan>, index: number): string {
  const html = escapeHtml(spans[index]?.text ?? "")
    .replaceAll("\t", "    ")
    .replaceAll("\n", "<br>");
  const isSpaceNext = /^[ \t]/.test(spans[index + 1]?.text ?? "");
  const spaced = html
    .replaceAll(isSpaceNext ? / (?= |$)/g : / (?= )/g, "&nbsp;")
    .replaceAll("<br> ", "<br>&nbsp;");
  const startsLine = index === 0 || spans[index - 1]?.text.endsWith("\n") === true;
  return startsLine ? spaced.replace(/^ /, "&nbsp;") : spaced;
}

function addStyle({ underline, italic, bold }: WrittenSpan, html: string): string {
  let styled = html;
  if (underline === true) styled = `<u>${styled}</u>`;
  if (italic === true) styled = `<em>${styled}</em>`;
  return bold === true ? `<strong>${styled}</strong>` : styled;
}

/** Keeps the words of one link in one link, also when only some of them are bold. */
function renderLine(spans: ReadonlyArray<WrittenSpan>, flavor: HtmlFlavor): string {
  let line = "";
  let linkWords = "";
  spans.forEach((span, index) => {
    const text = renderText(spans, index);
    if (span.href === undefined || span.mentionId !== undefined) {
      line += addStyle(span, flavor.renderTarget(span, text));
      return;
    }
    linkWords += addStyle(span, text);
    if (span.href === spans[index + 1]?.href) return;
    line += flavor.renderTarget(span, linkWords);
    linkWords = "";
  });
  return line;
}

function closeTag(openTag: string): string {
  return `</${openTag.split(" ")[0] ?? openTag}>`;
}

/** HTML does not show a last line with nothing on it, unless a line break follows. */
function renderRun({ kind, lines, start = 1 }: WrittenRun, flavor: HtmlFlavor): string {
  const rendered = lines.map((spans) => renderLine(spans, flavor));
  if (kind === "item" || kind === "number") {
    const entries = rendered.map((line) => `<li>${line}</li>`).join("");
    if (kind === "item") return `<ul>${entries}</ul>`;
    return start === 1 ? `<ol>${entries}</ol>` : `<ol start="${String(start)}">${entries}</ol>`;
  }
  const tag = kind === "quote" ? flavor.quoteTag : flavor.textTag;
  const lastLine = rendered.at(-1) === "" ? "<br>" : "";
  return `<${tag}>${rendered.join("<br>")}${lastLine}${closeTag(tag)}`;
}

/** Renders a message to HTML with only the tags for what was written, and nothing else as markup. */
export function renderWrittenHtml(written: WrittenText, flavor: HtmlFlavor): string {
  return groupWritten(linkAddresses(written))
    .map((run) => renderRun(run, flavor))
    .join("");
}
