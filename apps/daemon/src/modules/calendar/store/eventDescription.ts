import { dropMeetNotice } from "@airdust/shared/calendar/eventNotes";

import { decodeEntities, htmlToParagraphs } from "../../../formats/htmlText.ts";

const MARKUP_RE =
  /<\/?(?:html|body|p|div|br|span|a|b|i|u|strong|em|ul|ol|li|table|pre|font|blockquote|h[1-6])(?=[\s/>])[^>]*>/i;

/** Plain text can hold a web address, where `&region=eu` is not an escape. */
const ESCAPE_RE = /&(?:#\d+|#x[\da-f]+|[a-z][a-z\d]*);/gi;

/** The notes of an event as words. Google and Exchange keep them as HTML, others as plain text. */
export function toPlainDescription(description: string): string {
  const text = dropMeetNotice(description);
  if (MARKUP_RE.test(text)) return htmlToParagraphs(text).join("\n");
  return text.replace(ESCAPE_RE, decodeEntities).trim();
}
