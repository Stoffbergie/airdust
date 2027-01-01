import { decodeEntities, htmlToParagraphs } from "../adapters/formats/htmlText.ts";

const LINK_LIMIT = 20;
const WEB_LINK =
  /<a\s(?:(?:[^>"]|"[^"]*")*\s)?href="(https?:[^"]*)"(?:[^>"]|"[^"]*")*>([\s\S]*?)<\/a>/gi;
const LINK_ADDRESS = /\bhref="((?:https?|mailto):[^"]*)"/i;
const ADDRESS_END = /^(?:$|[\s<>()[\]"']|[.,;:!?](?:$|[\s<>()[\]"']))/;
const MARK = /\uE000(\d+)\uE001/g;

/** Where the linked words of a mail lead. */
export interface MailLinks {
  readonly links?: ReadonlyArray<string>;
  readonly moreLinks?: number;
}

const withoutLineBreaks = (text: string) => text.replaceAll(/\s+/g, " ");

/** Whether a text has an address as a whole, and not only as the start of a longer one. */
function hasAddress(lowerCaseText: string, address: string): boolean {
  const wanted = address.toLowerCase();
  for (
    let at = lowerCaseText.indexOf(wanted);
    at >= 0;
    at = lowerCaseText.indexOf(wanted, at + 1)
  ) {
    const end = at + wanted.length;
    if (ADDRESS_END.test(lowerCaseText.slice(end, end + 2))) return true;
  }
  return false;
}

/** Gives the numbers of the marks that stand in the first part of a text, without the marks. */
function listMarks(text: string, maxLength: number): ReadonlyArray<number> {
  let marksLength = 0;
  return [...text.matchAll(MARK)].flatMap((mark) => {
    const position = mark.index - marksLength;
    marksLength += mark[0].length;
    return position <= maxLength ? [Number(mark[1])] : [];
  });
}

/**
 * Lists where the linked words of a mail lead, as `the current fee: https://example.com/fee`.
 * Leaves out an address the text has already, and words it does not have. `cut` leaves out the
 * older mails below a text, and so the links in them, as a mark behind every link goes with it.
 */
export function listMailLinks(
  html: string,
  {
    shownText,
    maxLength,
    cut,
  }: {
    readonly shownText: string;
    readonly maxLength: number;
    readonly cut: (text: string) => string;
  },
): MailLinks {
  const found: Array<{ readonly words: string; readonly address: string }> = [];
  const marked = html.replace(WEB_LINK, (_, address: string, inside: string) => {
    found.push({
      words: withoutLineBreaks(htmlToParagraphs(inside).join(" ")),
      address: decodeEntities(address),
    });
    return `${inside}\uE000${String(found.length - 1)}\uE001`;
  });
  const shown = cut(htmlToParagraphs(marked).join("\n\n"));
  const shownWords = withoutLineBreaks(shownText);
  const lowerCaseText = shownText.toLowerCase();
  const written = listMarks(shown, maxLength)
    .flatMap((index) => found[index] ?? [])
    .filter(
      ({ words, address }) =>
        words !== "" && shownWords.includes(words) && !hasAddress(lowerCaseText, address),
    )
    .map(({ words, address }) => `${words}: ${address}`);
  const links = [...new Set(written)];
  if (links.length === 0) return {};
  const left = links.length - LINK_LIMIT;
  return { links: links.slice(0, LINK_LIMIT), ...(left > 0 && { moreLinks: left }) };
}

/** Whether a mail has a link to end a subscription, by its words or its address. */
export function hasUnsubscribeLink(html: string): boolean {
  const [, ...startsWithLink] = html.split(/<a\s/i);
  return startsWithLink.some((part) => {
    const [link = ""] = part.split(/<\/a>/i, 1);
    const address = LINK_ADDRESS.exec(link)?.[1];
    const words = link.slice(link.indexOf(">"));
    return address !== undefined && /unsubscribe/i.test(`${address} ${words}`);
  });
}
