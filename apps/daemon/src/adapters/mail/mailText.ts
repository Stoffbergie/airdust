import { parseEmlxBuffer } from "./emlxParser.ts";
import { htmlToParagraphs } from "./htmlText.ts";
import { isAnotherMessage } from "./storedMailFiles.ts";

const MAX_TEXT_LENGTH = 100_000;
const MAX_LINK_LENGTH = 100;
const LINK = /https?:\/\/([^\s/?#<>"]+)[^\s<>"]*/gi;
const BLOCKQUOTE_TAG = /<(\/?)blockquote\b[^>]*>/gi;
const QUOTED_MAIL = /type\s*=\s*["']?cite|gmail_quote/i;
const FROM_LINE = /^\W*(?:From|Van|Von|De|Da|Från|Fra|Od|От|差出人|发件人)\W*:/iu;
const HEADER_LINE = /^\W*\p{L}[\p{L} ]{0,20}\W*:/u;

/** Leaves out the mail that a mail program quoted in the HTML of an answer. */
function withoutQuotedHtml(html: string): string {
  let kept = "";
  let keptFrom = 0;
  let depth = 0;
  for (const tag of html.matchAll(BLOCKQUOTE_TAG)) {
    const isClosing = tag[1] === "/";
    if (depth === 0 && !isClosing && QUOTED_MAIL.test(tag[0])) {
      kept += `${html.slice(keptFrom, tag.index)}<br>`;
      depth = 1;
    } else if (depth > 0) {
      depth += isClosing ? -1 : 1;
      keptFrom = tag.index + tag[0].length;
    }
  }
  return depth > 0 ? kept : kept + html.slice(keptFrom);
}

/** Leaves out quoted lines, and everything after the copied headers of an earlier mail. */
function withoutQuotedLines(text: string): string {
  const lines = text.split("\n").filter((line) => line.trim() !== "" && !line.startsWith(">"));
  const historyStart = lines.findIndex((line, index) => {
    const next = lines.slice(index + 1, index + 4);
    return FROM_LINE.test(line) && next.filter((other) => HEADER_LINE.test(other)).length >= 2;
  });
  return (historyStart < 0 ? lines : lines.slice(0, historyStart)).join("\n");
}

/** Keeps only the site of a long link, which otherwise is mostly numbers that track the reader. */
function shortenLinks(text: string): string {
  return text.replace(LINK, (link, site: string) => (link.length > MAX_LINK_LENGTH ? site : link));
}

/**
 * Reads the text to search from the start of a message file, or nothing when Apple Mail has not
 * downloaded it or the file is another message. `hasEarlierMail` says that what an answer quotes is
 * a mail of its own, so that it is left out here.
 */
export function readMailText(
  contents: Buffer,
  mail: { readonly messageId: string; readonly hasEarlierMail: boolean },
): string | undefined {
  const file = parseEmlxBuffer(contents);
  if (isAnotherMessage(file, mail.messageId)) return undefined;
  const html = mail.hasEarlierMail ? withoutQuotedHtml(file.htmlBody) : file.htmlBody;
  const text = file.textBody || htmlToParagraphs(html).join("\n");
  if (text === "" && file.isTextOmitted) return undefined;
  const ownText = mail.hasEarlierMail ? withoutQuotedLines(text) : text;
  return shortenLinks(ownText.slice(0, MAX_TEXT_LENGTH));
}
