import { parseEmlxBuffer } from "./emlxParser.ts";
import { htmlToParagraphs } from "./htmlText.ts";
import { isAnotherMessage } from "./storedMailFiles.ts";

const MAX_TEXT_LENGTH = 100_000;

/**
 * Reads the text to search from the start of a message file, or nothing when Apple Mail has not
 * downloaded it or the file is another message.
 */
export function readMailText(contents: Buffer, messageId: string): string | undefined {
  const file = parseEmlxBuffer(contents);
  if (isAnotherMessage(file, messageId)) return undefined;
  const text = file.textBody || htmlToParagraphs(file.htmlBody).join("\n");
  if (text === "" && file.isTextOmitted) return undefined;
  return text.slice(0, MAX_TEXT_LENGTH);
}
