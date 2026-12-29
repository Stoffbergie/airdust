import { decodeEntities, htmlToParagraphs } from "../adapters/mail/htmlText.ts";

const LINK_LIMIT = 20;
const WEB_LINK =
  /<a\s(?:(?:[^>"]|"[^"]*")*\s)?href="(https?:[^"]*)"(?:[^>"]|"[^"]*")*>([\s\S]*?)<\/a>/gi;
const ADDRESS_END = /[.,;:!?]+$/;
const MARK = /\uE000(\d+)\uE001/g;

/** Where the linked words of a mail lead. */
export interface MailLinks {
  readonly links?: ReadonlyArray<string>;
  readonly moreLinks?: number;
}

const withoutLineBreaks = (text: string) => text.replaceAll(/\s+/g, " ");

function listAddresses(text: string): ReadonlySet<string> {
  const words = text.split(/[\s<>()[\]"]+/).filter((word) => word.startsWith("http"));
  return new Set(words.flatMap((word) => [word, word.replace(ADDRESS_END, "")]));
}

/**
 * Lists where the linked words of a mail lead, as `the current fee: https://example.com/fee`.
 * Leaves out an address the text has already, and words it does not have. `cut` leaves out the
 * older mails below a text, and so the links in them, as a mark behind every link goes with it.
 */
export function listMailLinks(
  html: string,
  { shownText, cut }: { readonly shownText: string; readonly cut: (text: string) => string },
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
  const addresses = listAddresses(shownText);
  const written = [...shown.matchAll(MARK)]
    .flatMap(([, index]) => found[Number(index)] ?? [])
    .filter(
      ({ words, address }) => words !== "" && shownWords.includes(words) && !addresses.has(address),
    )
    .map(({ words, address }) => `${words}: ${address}`);
  const links = [...new Set(written)];
  if (links.length === 0) return {};
  const left = links.length - LINK_LIMIT;
  return { links: links.slice(0, LINK_LIMIT), ...(left > 0 && { moreLinks: left }) };
}
