import type { WrittenSpan, WrittenText } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";
import { isEveryoneMention } from "@airdust/shared/chat/everyoneMention";
import {
  groupWritten,
  isPlainWritten,
  joinMentions,
  linkAddresses,
  markLine,
  markWords,
  splitAtPictures,
  toPlainText,
  type WrittenRun,
} from "@airdust/shared/writing/writtenText";

/** Slack refuses blocks with more text than this. */
const MAX_BLOCK_TEXT = 12_000;
/** Slack cuts off a message with more text than this. */
const MAX_TEXT = 40_000;
const USER_ID_RE = /^[UW][A-Z0-9]+$/;
const GROUP_ID_RE = /^S[A-Z0-9]+$/;
const TYPED_EMOJI_RE = /(?<![^\s]):(?<name>[a-z0-9_+'-]*[a-z+][a-z0-9_+'-]*|-1|100):(?![^\s])/g;
const LIST_MARKS = { text: "", item: "• ", quote: "> " } as const;
const SECTION_TYPES = { text: "rich_text_section", quote: "rich_text_quote" } as const;

type RichTextElement = Record<string, unknown>;

/** What a message is posted as. Blocks win over the text where Slack shows both. */
export interface SlackContent {
  readonly text: string;
  readonly blocks?: ReadonlyArray<RichTextElement> | undefined;
}

/** Keeps text from being read as a link or mention. */
export function escapeSlackText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function styleOf({ bold, italic, underline }: WrittenSpan) {
  const style = {
    ...(bold === true && { bold }),
    ...(italic === true && { italic }),
    ...(underline === true && { underline }),
  };
  return Object.keys(style).length === 0 ? {} : { style };
}

/** Slack turns a typed `:tada:` into an emoji in its own text box, so blocks have to name it. */
function toTextElements(span: WrittenSpan): ReadonlyArray<RichTextElement> {
  const elements: Array<RichTextElement> = [];
  const addText = (text: string) => {
    if (text.length > 0) elements.push({ type: "text", text, ...styleOf(span) });
  };
  let cursor = 0;
  for (const match of span.text.matchAll(TYPED_EMOJI_RE)) {
    addText(span.text.slice(cursor, match.index));
    elements.push({ type: "emoji", name: match.groups?.["name"] });
    cursor = match.index + match[0].length;
  }
  addText(span.text.slice(cursor));
  return elements;
}

/** Reads whom a span names. Ids are kept in lower case here, whichever app they are from. */
function readNamed({ mentionId = "" }: WrittenSpan) {
  if (isEveryoneMention(mentionId)) {
    return { element: { type: "broadcast", range: mentionId }, markup: `<!${mentionId}>` };
  }
  const id = mentionId.toUpperCase();
  if (USER_ID_RE.test(id)) return { element: { type: "user", user_id: id }, markup: `<@${id}>` };
  if (!GROUP_ID_RE.test(id)) return undefined;
  return { element: { type: "usergroup", usergroup_id: id }, markup: `<!subteam^${id}>` };
}

function toElements(span: WrittenSpan): ReadonlyArray<RichTextElement> {
  const { text, href, emoji } = span;
  const named = readNamed(span);
  if (named !== undefined) return [{ ...named.element, ...styleOf(span) }];
  if (emoji !== undefined) return [{ type: "emoji", name: emoji }];
  if (href !== undefined) return [{ type: "link", url: href, text, ...styleOf(span) }];
  return toTextElements(span);
}

/** Slack may refuse a part without any elements, such as an empty entry of a list. */
function fillEmpty(elements: ReadonlyArray<RichTextElement>): ReadonlyArray<RichTextElement> {
  return elements.length > 0 ? elements : [{ type: "text", text: " " }];
}

function toRichTextPart({ kind, lines, start = 1 }: WrittenRun): RichTextElement {
  if (kind === "item" || kind === "number") {
    const elements = lines.map((spans) => ({
      type: SECTION_TYPES.text,
      elements: fillEmpty(spans.flatMap(toElements)),
    }));
    if (kind === "item") return { type: "rich_text_list", style: "bullet", elements };
    const offset = start > 1 ? { offset: start - 1 } : {};
    return { type: "rich_text_list", style: "ordered", ...offset, elements };
  }
  const elements = lines.flatMap((spans, index) => [
    ...(index === 0 ? [] : [{ type: "text", text: "\n" }]),
    ...spans.flatMap(toElements),
  ]);
  return { type: SECTION_TYPES[kind], elements: fillEmpty(elements) };
}

function toMarkup(span: WrittenSpan): string {
  const { href } = span;
  const named = readNamed(span);
  if (named !== undefined) return named.markup;
  let text = escapeSlackText(span.text);
  if (href !== undefined) {
    const isBare = href === span.text;
    text = isBare ? `<${escapeSlackText(href)}>` : `<${escapeSlackText(href)}|${text}>`;
  }
  if (span.italic === true) text = markWords(text, "_");
  return span.bold === true ? markWords(text, "*") : text;
}

/**
 * Writes a message as Slack blocks, with the text that notifications and older apps show. A long
 * one without formatting goes as that text alone, which may be longer than blocks.
 */
export function toSlackContent(written: WrittenText): SlackContent {
  const linked = linkAddresses(joinMentions(written));
  const text = linked
    .map((line) => `${markLine(line, LIST_MARKS)}${line.spans.map(toMarkup).join("")}`)
    .join("\n");
  if (isPlainWritten(written) && toPlainText(written).length > MAX_BLOCK_TEXT) return { text };
  return {
    text,
    blocks: [{ type: "rich_text", elements: groupWritten(linked).map(toRichTextPart) }],
  };
}

function requirePostLength(written: WrittenText): void {
  const { length } = toPlainText(written);
  const limit = isPlainWritten(written) ? MAX_TEXT : MAX_BLOCK_TEXT;
  if (length <= limit) return;
  const [most, given] = [limit, length].map((count) => count.toLocaleString("en-US"));
  throw new KnownFailure(`Slack takes ${most} characters in one message. This one has ${given}.`);
}

/**
 * Refuses what Slack would refuse or cut off, while it is still in the box it was written in. The
 * words behind a picture go out as a message of their own.
 */
export function requireSlackLength(written: WrittenText): void {
  for (const part of splitAtPictures(written)) requirePostLength(part.written);
}
