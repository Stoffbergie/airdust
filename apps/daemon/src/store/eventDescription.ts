import { dropMeetNotice } from "@airdust/shared/eventNotes";

import { decodeEntities, htmlToParagraphs } from "../adapters/mail/htmlText.ts";

const MARKUP_RE =
  /<\/?(?:html|body|p|div|br|span|a|b|i|u|strong|em|ul|ol|li|table|h[1-6])(?=[\s/>])[^>]*>/i;

/** The notes of an event as words. Google and Exchange keep them as HTML, others as plain text. */
export function toPlainDescription(description: string): string {
  const text = dropMeetNotice(description);
  return MARKUP_RE.test(text) ? htmlToParagraphs(text).join("\n") : decodeEntities(text).trim();
}
