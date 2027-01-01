import type { ChatBodyBlock, ChatTextSpan } from "@airdust/contracts";

import { nameAddress, namesOtherSite, readHost, removeTracking } from "../links/webAddressNames.ts";
import { splitWebLinks } from "../links/webLinks.ts";

interface TidySpan extends ChatTextSpan {
  /** Code between backticks that nobody made into code. It stays as it was sent. */
  readonly isRawCode?: boolean;
}
type Spans = ReadonlyArray<TidySpan>;

interface TidyRule {
  readonly pattern: RegExp;
  /** Whether the marks are part of a name or of code. Without it no part of the match may be. */
  readonly isBlocked?: (spans: Spans) => boolean;
  /** What stands there instead, given the spans that matched. Nothing leaves them as they are. */
  readonly replace: (match: RegExpExecArray, spans: Spans) => Spans | undefined;
}

const MAY_BE_UNTIDY = /https?:\/\/|\*\S|^#{2,6} |\\[&.*#]/im;
const CODE_BLOCK = /```/;
const RAW_CODE = /(?<![\\`])(?:`[^`\n]+`|``(?!`)[^\n]{1,500}?``)(?!`)/g;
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

const isName = ({ mention, channelId }: TidySpan) => mention === true || channelId !== undefined;

/** Names of people and channels, and code, are never read as marks. */
function isFixed(span: TidySpan): boolean {
  return isName(span) || span.code === true || span.isRawCode === true;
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

/** Whether one of the marks around the words is itself part of a name or of code. */
function hasFixedMarks(spans: Spans, size: number): boolean {
  const { length } = joinText(spans);
  const marks = [...sliceSpans(spans, 0, size), ...sliceSpans(spans, length - size, length)];
  return marks.some(isFixed);
}

const MARK_RULES: ReadonlyArray<TidyRule> = [
  {
    pattern: /\[([^\]\n]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)/gi,
    isBlocked: (spans) => spans.some(isName) || hasFixedMarks(spans, 1),
    replace: ([, label = "", target = ""], spans) =>
      spans[0]?.href === undefined
        ? toNamedLink(sliceSpans(spans, 1, 1 + label.length), target)
        : undefined,
  },
  {
    pattern:
      /(?<![^\s([{"'“‘])\*{3}(?=\S)((?:(?!\*{3})[^\n]){1,2000}?)(?<=\S)\*{3}(?![^\s.,;:!?)\]}"'”’])/g,
    isBlocked: (spans) => hasFixedMarks(spans, 3),
    replace: ([whole], spans) =>
      sliceSpans(spans, 3, whole.length - 3).map((span) => ({
        ...span,
        bold: true,
        italic: true,
      })),
  },
  {
    pattern: /(?<![^\s([{"'“‘])\*\*(?=\S)([^\n]{1,2000}?)(?<=\S)\*\*(?![^\s.,;:!?)\]}"'”’])/g,
    isBlocked: (spans) => hasFixedMarks(spans, 2),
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
    isBlocked: (spans) => sliceSpans(spans, 0, joinText(spans).indexOf(" ")).some(isFixed),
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

/** Where addresses stand. Words beside a link are not part of the address it shows. */
function listAddresses(
  spans: Spans,
): ReadonlyArray<{ readonly from: number; readonly to: number }> {
  const runs: Array<{ readonly start: number; readonly href: string | undefined; text: string }> =
    [];
  let start = 0;
  for (const { text, href } of spans) {
    const last = runs.at(-1);
    if (last !== undefined && last.href === href) last.text += text;
    else runs.push({ start, href, text });
    start += text.length;
  }
  return runs.flatMap((run) =>
    splitWebLinks(run.text)
      .filter(({ href }) => href !== undefined)
      .map((link) => ({
        from: run.start + link.start,
        to: run.start + link.start + link.text.length,
      })),
  );
}

function applyRule(spans: Spans, rule: TidyRule): Spans {
  const { pattern, replace, isBlocked = (matched) => matched.some(isFixed) } = rule;
  const text = joinText(spans);
  const addresses = listAddresses(spans);
  const isInAddress = (index: number) =>
    addresses.some(({ from, to }) => from < index && index < to);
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
function shortenLinks(span: TidySpan): Spans {
  if (span.href !== undefined) {
    const isOwnAddress = !isFixed(span) && span.text === span.href && ADDRESS.test(span.text);
    if (isOwnAddress) return toNamedLink([span], span.href) ?? [span];
    return [{ ...span, href: removeTracking(span.href) }];
  }
  if (isFixed(span)) return [span];
  return splitWebLinks(span.text).flatMap(({ text, href }) => {
    const piece = { ...span, text };
    return href === undefined ? [piece] : (toNamedLink([piece], href) ?? [piece]);
  });
}

function isSameSpan(a: ChatTextSpan, b: ChatTextSpan | undefined): boolean {
  return b !== undefined && JSON.stringify(a) === JSON.stringify(b);
}

function markRawCode(spans: Spans): Spans {
  const text = spans
    .map((span) => (isFixed(span) ? " ".repeat(span.text.length) : span.text))
    .join("");
  let done = 0;
  const parts = [...text.matchAll(RAW_CODE)].flatMap(({ 0: code, index }) => {
    const before = sliceSpans(spans, done, index);
    done = index + code.length;
    return [
      ...before,
      ...sliceSpans(spans, index, done).map((span) => ({ ...span, isRawCode: true })),
    ];
  });
  return done === 0 ? spans : [...parts, ...sliceSpans(spans, done, text.length)];
}

function tidyBlock(block: ChatBodyBlock): ChatBodyBlock {
  if (block.kind !== "text" && block.kind !== "quote") return block;
  const text = joinText(block.spans);
  const hasLink = block.spans.some(({ href }) => href !== undefined);
  if (CODE_BLOCK.test(text) || (!hasLink && !MAY_BE_UNTIDY.test(text))) return block;
  const sent = markRawCode(block.spans);
  const linked = MARK_RULES.reduce(applyRule, sent).flatMap(shortenLinks);
  const spans = applyRule(linked, ESCAPE_RULE);
  const isSame =
    spans.length === sent.length && spans.every((span, index) => isSameSpan(span, sent[index]));
  if (isSame) return block;
  return { ...block, spans: spans.map(({ isRawCode: _isRawCode, ...span }) => span) };
}

/**
 * Takes marks that were pasted into a message out of its words, and shortens long addresses. No
 * word changes. Gives back the same blocks when there is nothing to tidy.
 */
export function tidyMessage(blocks: ReadonlyArray<ChatBodyBlock>): ReadonlyArray<ChatBodyBlock> {
  const tidied = blocks.map(tidyBlock);
  return tidied.some((block, index) => block !== blocks[index]) ? tidied : blocks;
}
