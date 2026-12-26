import type { WrittenSpan, WrittenText } from "@airdust/contracts";
import { groupWritten, linkAddresses, type WrittenRun } from "@airdust/shared/writtenText";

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
  const html = escapeHtml(spans[index]?.text ?? "").replaceAll("\t", "    ");
  const isSpaceNext = /^[ \t]/.test(spans[index + 1]?.text ?? "");
  const spaced = html.replaceAll(isSpaceNext ? / (?= |$)/g : / (?= )/g, "&nbsp;");
  return index === 0 ? spaced.replace(/^ /, "&nbsp;") : spaced;
}

function renderLine(spans: ReadonlyArray<WrittenSpan>, flavor: HtmlFlavor): string {
  return spans
    .map((span, index) => {
      let html = flavor.renderTarget(span, renderText(spans, index));
      if (span.underline === true) html = `<u>${html}</u>`;
      if (span.italic === true) html = `<em>${html}</em>`;
      if (span.bold === true) html = `<strong>${html}</strong>`;
      return html;
    })
    .join("");
}

function closeTag(openTag: string): string {
  return `</${openTag.split(" ")[0] ?? openTag}>`;
}

function renderRun({ kind, lines }: WrittenRun, flavor: HtmlFlavor): string {
  const rendered = lines.map((spans) => renderLine(spans, flavor));
  if (kind === "item") return `<ul>${rendered.map((line) => `<li>${line}</li>`).join("")}</ul>`;
  const tag = kind === "quote" ? flavor.quoteTag : flavor.textTag;
  return `<${tag}>${rendered.join("<br>")}${closeTag(tag)}`;
}

/** Renders a message to HTML with only the tags for what was written, and nothing else as markup. */
export function renderWrittenHtml(written: WrittenText, flavor: HtmlFlavor): string {
  return groupWritten(linkAddresses(written))
    .map((run) => renderRun(run, flavor))
    .join("");
}
