import type { ChatTextSpan } from "@airdust/contracts";

import type { ChatBodyBuilder } from "../../chat/messages/chatBody.ts";

type SpanStyle = Omit<ChatTextSpan, "text">;

const INLINE_TOKEN_RE =
  /\\([*`[\]\\])|\[([^\]]+)\]\(((?:https?:\/\/|mailto:)(?:[^\s()]|\([^\s()]*\))+)\)|<(https?:\/\/[^>\s]+)>|\*\*([^*\n]+)\*\*|`([^`\n]+)`|(?<!\*)\*([^*\n]+)\*(?!\*)|<at>([^<]+)<\/at>/g;

/** Appends Adaptive Card / Bot Framework inline markdown into styled chat body spans. */
export function appendCardMarkdown(
  body: ChatBodyBuilder,
  text: string,
  baseStyle: SpanStyle = {},
): void {
  const normalized = text.replace(/\r\n?/g, "\n");
  let lastIndex = 0;
  for (const match of normalized.matchAll(INLINE_TOKEN_RE)) {
    const start = match.index;
    if (start > lastIndex) {
      body.append("text", normalized.slice(lastIndex, start), baseStyle);
    }
    const [
      ,
      escapedChar,
      linkLabel,
      linkHref,
      autoHref,
      boldText,
      codeText,
      italicText,
      mentionText,
    ] = match;
    if (escapedChar !== undefined) {
      body.append("text", escapedChar, baseStyle);
    } else if (linkLabel !== undefined && linkHref !== undefined) {
      body.append("text", linkLabel, { ...baseStyle, href: linkHref });
    } else if (autoHref !== undefined) {
      body.append("text", autoHref, { ...baseStyle, href: autoHref });
    } else if (boldText !== undefined) {
      body.append("text", boldText, { ...baseStyle, bold: true });
    } else if (codeText !== undefined) {
      body.append("text", codeText, { ...baseStyle, code: true });
    } else if (italicText !== undefined) {
      body.append("text", italicText, { ...baseStyle, italic: true });
    } else if (mentionText !== undefined) {
      body.append("text", mentionText, { ...baseStyle, mention: true });
    }
    lastIndex = start + match[0].length;
  }
  if (lastIndex < normalized.length) {
    body.append("text", normalized.slice(lastIndex), baseStyle);
  }
}

/** Appends a single line of Adaptive Card markdown, starting on a fresh line when needed. */
export function appendCardLine(
  body: ChatBodyBuilder,
  text: string,
  baseStyle: SpanStyle = {},
): void {
  const trimmed = text.trim();
  if (trimmed.length === 0) return;
  if (!body.isAtLineStart("text")) body.append("text", "\n");
  appendCardMarkdown(body, trimmed, baseStyle);
}
