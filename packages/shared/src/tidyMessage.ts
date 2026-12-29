import type { ChatBodyBlock, ChatTextSpan } from "@airdust/contracts";

import { nameAddress, namesOtherSite, readHost, removeTracking } from "./webAddressNames.ts";
import { splitWebLinks } from "./webLinks.ts";

type Spans = ReadonlyArray<ChatTextSpan>;

interface TidyRule {
  readonly pattern: RegExp;
  /** Whether the marks are part of a name or of code. Without it no part of the match may be. */
  readonly isBlocked?: (spans: Spans) => boolean;
  /** What stands there instead, given the spans that matched. Nothing leaves them as they are. */
  readonly replace: (match: RegExpExecArray, spans: Spans) => Spans | undefined;
}

const MAY_BE_UNTIDY = /https?:\/\/|\*\S|^#{2,6} |\\[&.*#]/im;
const RAW_CODE = /```|`[^`\n]+`/;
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
  const isAddress = ADDRESS.test(label.trim());
  if (isAddress && readHost(label.trim()) === readHost(href)) return nameAddress(href);
  return isAddress || namesOtherSite(label, href) ? `${label} (${readHost(href)})` : label;
}

/** Makes a link of the words, which keep their look unless the link gets another name. */
function toNamedLink(words: Spans, target: string): Spans | undefined {
  const href = removeTracking(target.replaceAll(ESCAPED_IN_ADDRESS, ""));
  const [first] = words;
  if (first === undefined || !URL.canParse(href)) return undefined;
  const label = joinText(words);
  const name = nameLink(label, href);
  if (name === label) return words.map((span) => ({ ...span, href }));
  return [{ ...first, text: name, href }];
}

const isFirstFixed = ([first]: Spans) => first !== undefined && isFixed(first);
const isEitherEndFixed = (spans: Spans) => isFirstFixed(spans) || isFirstFixed(spans.slice(-1));

const MARK_RULES: ReadonlyArray<TidyRule> = [
  {
    pattern: /\[([^\]\n]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/gi,
    replace: ([, label = "", target = ""], spans) =>
      spans[0]?.href === undefined
        ? toNamedLink(sliceSpans(spans, 1, 1 + label.length), target)
        : undefined,
  },
  {
    pattern: /(?<![^\s([{"'“‘])\*{3}(?=\S)([^*\n]+)(?<=\S)\*{3}(?![^\s.,;:!?)\]}"'”’])/g,
    isBlocked: isEitherEndFixed,
    replace: ([whole], spans) =>
      sliceSpans(spans, 3, whole.length - 3).map((span) => ({
        ...span,
        bold: true,
        italic: true,
      })),
  },
  {
    pattern: /(?<![^\s([{"'“‘])\*\*(?=\S)([^\n]+?)(?<=\S)\*\*(?![^\s.,;:!?)\]}"'”’])/g,
    isBlocked: isEitherEndFixed,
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
    isBlocked: isFirstFixed,
    replace: ([whole], spans) =>
      sliceSpans(spans, whole.indexOf(" ") + 1, whole.length).map((span) => ({
        ...span,
        bold: true,
        heading: whole.startsWith("## ") ? (2 as const) : (3 as const),
      })),
  },
];

const ESCAPE_RULE: TidyRule = {
  pattern: /\\[&*#]|(?<=^\d+)\\\.(?= )/gm,
  replace: (_match, spans) => sliceSpans(spans, 1, 2),
};

function applyRule(spans: Spans, rule: TidyRule): Spans {
  const { pattern, replace, isBlocked = (matched) => matched.some(isFixed) } = rule;
  const text = joinText(spans);
  const addresses = splitWebLinks(text).filter(({ href }) => href !== undefined);
  const isInAddress = (index: number) =>
    addresses.some(({ start, text: address }) => start < index && index < start + address.length);
  const tidied: Array<ChatTextSpan> = [];
  let done = 0;
  for (const match of text.matchAll(pattern)) {
    const end = match.index + match[0].length;
    const matched = sliceSpans(spans, match.index, end);
    const isKept = isBlocked(matched) || isInAddress(match.index);
    const words = isKept ? undefined : replace(match, matched);
    if (words === undefined) continue;
    tidied.push(...sliceSpans(spans, done, match.index), ...words);
    done = end;
  }
  return done === 0 ? spans : [...tidied, ...sliceSpans(spans, done, text.length)];
}

/** Shortens a link that shows its own address. One with a name of its own keeps that name. */
function shortenLinks(span: ChatTextSpan): Spans {
  if (isFixed(span)) return [span];
  if (span.href !== undefined) {
    const isOwnAddress = span.text === span.href && ADDRESS.test(span.text);
    if (isOwnAddress) return toNamedLink([span], span.href) ?? [span];
    return [{ ...span, href: removeTracking(span.href) }];
  }
  return splitWebLinks(span.text).flatMap(({ text, href }) => {
    const piece = { ...span, text };
    return href === undefined ? [piece] : (toNamedLink([piece], href) ?? [piece]);
  });
}

function isSameSpan(a: ChatTextSpan, b: ChatTextSpan | undefined): boolean {
  return b !== undefined && JSON.stringify(a) === JSON.stringify(b);
}

function tidyBlock(block: ChatBodyBlock): ChatBodyBlock {
  if (block.kind !== "text" && block.kind !== "quote") return block;
  const text = joinText(block.spans);
  const hasLink = block.spans.some(({ href }) => href !== undefined);
  if (RAW_CODE.test(text) || (!hasLink && !MAY_BE_UNTIDY.test(text))) return block;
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
