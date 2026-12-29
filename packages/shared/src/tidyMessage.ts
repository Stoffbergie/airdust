import type { ChatBodyBlock, ChatTextSpan } from "@airdust/contracts";

import { nameAddress, namesOtherSite, readHost, removeTracking } from "./webAddressNames.ts";
import { splitWebLinks } from "./webLinks.ts";

type Spans = ReadonlyArray<ChatTextSpan>;

interface TidyRule {
  readonly pattern: RegExp;
  /** What stands there instead, given the spans that matched. Nothing leaves them as they are. */
  readonly replace: (match: RegExpExecArray, spans: Spans) => Spans | undefined;
}

const MAY_BE_UNTIDY = /https?:\/\/|\*\S|^#{2,6} |\\[&.*#]/im;
const ADDRESS = /^https?:\/\/\S+$/i;
const ESCAPED_IN_ADDRESS = /\\(?=[&_*~()[\]#.-])/g;

function sliceSpans(spans: Spans, from: number, to: number): Spans {
  let start = 0;
  return spans.flatMap((span) => {
    const text = span.text.slice(Math.max(0, from - start), Math.max(0, to - start));
    start += span.text.length;
    return text === "" ? [] : [{ ...span, text }];
  });
}

const joinText = (spans: Spans) => spans.map(({ text }) => text).join("");

/** Names of people and channels, and code, are never read as marks. */
function isFixed({ code, mention, channelId }: ChatTextSpan): boolean {
  return code === true || mention === true || channelId !== undefined;
}

/** A name that mentions another site than the link opens gets the real one beside it. */
function nameLink(label: string, href: string): string {
  if (ADDRESS.test(label.trim())) return nameAddress(href);
  return namesOtherSite(label, href) ? `${label} (${readHost(href)})` : label;
}

function toNamedLink(label: string, target: string, look: ChatTextSpan): ChatTextSpan {
  const href = removeTracking(target.replaceAll(ESCAPED_IN_ADDRESS, ""));
  return { ...look, text: nameLink(label, href), href };
}

const MARK_RULES: ReadonlyArray<TidyRule> = [
  {
    pattern: /\[([^\]\n]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/gi,
    replace: ([, label = "", target = ""], [look]) => look && [toNamedLink(label, target, look)],
  },
  {
    pattern: /(?<![^\s([{"'“‘])\*\*(?=\S)([^\n]+?)(?<=\S)\*\*(?![^\s.,;:!?)\]}"'”’])/g,
    replace: ([whole], spans) =>
      sliceSpans(spans, 2, whole.length - 2).map((span) => ({ ...span, bold: true })),
  },
  {
    pattern: /(?<![^\s([{"'“‘])\*(?=\S)([^*\n]+)(?<=\S)\*(?![^\s.,;:!?)\]}"'”’])/g,
    replace: ([whole], spans) => {
      const words = sliceSpans(spans, 0, whole.length - 1);
      const isHalfRead = words.every(({ bold }) => bold === true) && spans.at(-1)?.bold !== true;
      return isHalfRead ? sliceSpans(spans, 1, whole.length - 1) : undefined;
    },
  },
  {
    pattern: /^#{2,6} (?=\S)[^\n]+$/gm,
    replace: ([whole], spans) =>
      sliceSpans(spans, whole.indexOf(" ") + 1, whole.length).map((span) => ({
        ...span,
        heading: 3 as const,
      })),
  },
];

const ESCAPE_RULE: TidyRule = {
  pattern: /\\[&*#]|(?<=^\d+)\\\.(?= )/gm,
  replace: (_match, spans) =>
    spans.some(({ href }) => href !== undefined) ? undefined : sliceSpans(spans, 1, 2),
};

function applyRule(spans: Spans, { pattern, replace }: TidyRule): Spans {
  const text = joinText(spans);
  const tidied: Array<ChatTextSpan> = [];
  let done = 0;
  for (const match of text.matchAll(pattern)) {
    const end = match.index + match[0].length;
    const matched = sliceSpans(spans, match.index, end);
    const words = matched.some(isFixed) ? undefined : replace(match, matched);
    if (words === undefined) continue;
    tidied.push(...sliceSpans(spans, done, match.index), ...words);
    done = end;
  }
  return done === 0 ? spans : [...tidied, ...sliceSpans(spans, done, text.length)];
}

/** Shortens a link that shows its own address. One with a name of its own keeps it. */
function shortenLinks(span: ChatTextSpan): Spans {
  if (isFixed(span)) return [span];
  if (span.href !== undefined) {
    const isOwnAddress = span.text === span.href && ADDRESS.test(span.text);
    return isOwnAddress ? [toNamedLink(span.text, span.href, span)] : [span];
  }
  return splitWebLinks(span.text).map(({ text, href }) =>
    href === undefined || !ADDRESS.test(text)
      ? { ...span, text, ...(href !== undefined && { href }) }
      : toNamedLink(text, href, span),
  );
}

function isSameSpan(a: ChatTextSpan, b: ChatTextSpan | undefined): boolean {
  return b !== undefined && JSON.stringify(a) === JSON.stringify(b);
}

function tidyBlock(block: ChatBodyBlock): ChatBodyBlock {
  if (block.kind !== "text" && block.kind !== "quote") return block;
  if (!MAY_BE_UNTIDY.test(joinText(block.spans))) return block;
  const linked = MARK_RULES.reduce(applyRule, block.spans).flatMap(shortenLinks);
  const spans = applyRule(linked, ESCAPE_RULE);
  const isSame =
    spans.length === block.spans.length &&
    spans.every((span, index) => isSameSpan(span, block.spans[index]));
  return isSame ? block : { ...block, spans };
}

/**
 * Takes marks that were pasted into a message out of its words, and shortens long addresses. No
 * word changes. Gives back the same blocks when there is nothing to tidy.
 */
export function tidyMessage(blocks: ReadonlyArray<ChatBodyBlock>): ReadonlyArray<ChatBodyBlock> {
  const tidied = blocks.map(tidyBlock);
  return tidied.some((block, index) => block !== blocks[index]) ? tidied : blocks;
}
