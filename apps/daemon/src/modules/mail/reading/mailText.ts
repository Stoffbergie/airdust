import { htmlToParagraphs } from "../../../formats/htmlText.ts";
import type { MailEnvelopeRecord } from "../../mailReading.ts";
import { foldText } from "../../search/searchText.ts";
import { parseEmlxBuffer } from "./emlxParser.ts";
import { isAnotherMessage } from "./storedMailFiles.ts";

const MAX_TEXT_LENGTH = 100_000;

/** What is found of a message, folded, and whether Apple Mail has downloaded all of it. */
export interface MailText {
  readonly text: string;
  readonly isComplete: boolean;
}

/**
 * Adds what only the plain text has to the HTML that is shown. Most mail has the same text in both,
 * but either one can be no more than a line that points to the other.
 */
function joinParts(html: string, plain: string): string {
  const words = new Set(html.split(" "));
  const onlyInPlain = plain.split(" ").filter((word) => !words.has(word));
  return [html, ...onlyInPlain].join(" ").trim();
}

/**
 * Reads what to search of a message from the start of its file, or nothing when that is another
 * message. The subject and people are part of it, so that a search can name them next to a word of
 * the text.
 */
export function readMailText(contents: Buffer, mail: MailEnvelopeRecord): MailText | undefined {
  const file = parseEmlxBuffer(contents);
  if (isAnotherMessage(file, mail.rfcMessageId)) return undefined;
  const fold = (text: string) => foldText(text.slice(0, MAX_TEXT_LENGTH));
  const html = fold(htmlToParagraphs(file.htmlBody).join("\n"));
  const people = [mail.senderName, mail.senderEmail, ...(mail.inSent ? file.to : [])];
  const heading = fold([mail.subject, ...people].join(" "));
  const text = `${heading} ${joinParts(html, fold(file.textBody))}`;
  return { text, isComplete: !file.isTextOmitted };
}
