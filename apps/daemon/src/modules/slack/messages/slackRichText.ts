import type { ChatBodyBlock, ChatTextSpan } from "@airdust/contracts";

import {
  type ChatBodyBuilder,
  chatListContinuation,
  chatListMarker,
} from "../../chat/messages/chatBody.ts";
import { shortcodeToEmoji } from "../../emoji/emojiShortcodes.ts";
import { asRecord, asRecords, asString } from "../slackHttp.ts";
import { readUserGroupMention, type SlackNames } from "./slackMarkup.ts";

type Fields = Record<string, unknown>;
type SpanReader = (element: Fields, names: SlackNames) => ChatTextSpan;

const LINK_RE = /^(?:https?|mailto):/i;
const DAY: Intl.DateTimeFormatOptions = { dateStyle: "medium" };
const TIMES: ReadonlyMap<string, Intl.DateTimeFormatOptions> = new Map([
  ["time", { timeStyle: "short" }],
  ["time_secs", { timeStyle: "medium" }],
]);
const DATE_TOKEN_RE = /\{(\w+)\}/g;

/** Reads text with the spaces at its edges, which stand between it and the text beside it. */
function readText(element: Fields, key = "text"): string {
  const text = element[key];
  return typeof text === "string" ? text : "";
}

function linkText(text: string, url: string): ChatTextSpan {
  return LINK_RE.test(url) ? { text, href: url } : { text };
}

/** The time zone a date is in, or nothing for one that is not known here. */
function readTimeZone(element: Fields): string | undefined {
  const timeZone = asString(element["timezone"]) || undefined;
  try {
    Intl.DateTimeFormat("en-GB", { timeZone });
    return timeZone;
  } catch {
    return undefined;
  }
}

/**
 * Writes a date the way its app asks for. Every way to write a day looks the same here, and how
 * long ago it was would not stay true.
 */
function readDate(element: Fields): string {
  const { timestamp } = element;
  const fallback = readText(element, "fallback");
  const format = readText(element, "format");
  const isRelative = format.includes("{ago}") && fallback.length > 0;
  if (typeof timestamp !== "number" || isRelative) return fallback;
  const timeZone = readTimeZone(element);
  return format.replace(DATE_TOKEN_RE, (_, token: string) => {
    const look = TIMES.get(token) ?? DAY;
    return new Intl.DateTimeFormat("en-GB", { ...look, timeZone }).format(timestamp * 1000);
  });
}

const SPAN_READERS: Record<string, SpanReader> = {
  text: (element) => ({ text: readText(element) }),
  link: (element) => {
    const url = asString(element["url"]);
    return linkText(readText(element) || url, url);
  },
  date: (element) => linkText(readDate(element), asString(element["url"])),
  color: (element) => ({ text: asString(element["value"]) }),
  emoji: (element) => {
    const tone = Number(element["skin_tone"] ?? 0);
    const suffix = tone > 0 ? `::skin-tone-${String(tone)}` : "";
    return { text: shortcodeToEmoji(`${asString(element["name"])}${suffix}`) };
  },
  user: (element, names) => {
    const id = asString(element["user_id"]);
    const text = `@${names.userName(id) ?? id}`;
    return { text, mention: true, personId: id.toLowerCase() };
  },
  channel: (element, names) => ({
    text: `#${names.channelName(asString(element["channel_id"])) ?? "channel"}`,
    mention: true,
  }),
  usergroup: (element, names) => readUserGroupMention(asString(element["usergroup_id"]), names),
  broadcast: (element, names) => {
    names.onEveryone?.();
    const everyoneId = asString(element["range"]);
    return { text: `@${everyoneId}`, mention: true, everyoneId };
  },
};

function readStyle(value: unknown): Omit<ChatTextSpan, "text"> {
  const style = asRecord(value);
  return {
    ...(style["bold"] === true && { bold: true }),
    ...(style["italic"] === true && { italic: true }),
    ...(style["underline"] === true && { underline: true }),
    ...(style["strike"] === true && { strike: true }),
    ...(style["code"] === true && { code: true }),
  };
}

/** Whether every element is one that is read here, so that nothing of the message goes missing. */
export function isKnownSlackRichText(part: Fields): boolean {
  const elements = asRecords(part["elements"]);
  switch (part["type"]) {
    case "rich_text":
    case "rich_text_list":
      return elements.every(isKnownSlackRichText);
    case "rich_text_section":
    case "rich_text_quote":
    case "rich_text_preformatted":
      return elements.every(({ type }) => Object.hasOwn(SPAN_READERS, asString(type)));
    default:
      return false;
  }
}

interface SpanTarget {
  readonly body: ChatBodyBuilder;
  readonly kind: ChatBodyBlock["kind"];
  /** What stands in front of each further line. */
  readonly lineIndent?: string;
}

function appendSpans(target: SpanTarget, part: Fields, names: SlackNames): void {
  const { body, kind, lineIndent = "" } = target;
  for (const element of asRecords(part["elements"])) {
    const span = SPAN_READERS[asString(element["type"])]?.(element, names);
    if (span === undefined) continue;
    const { text: rawText, ...own } = span;
    const text = rawText.replaceAll("\n", `\n${lineIndent}`);
    body.append(kind, text, kind === "code" ? {} : { ...readStyle(element["style"]), ...own });
  }
}

function appendList(body: ChatBodyBuilder, list: Fields, names: SlackNames): void {
  const indent = Number(list["indent"] ?? 0) || 0;
  const firstNumber = (Number(list["offset"] ?? 0) || 0) + 1;
  asRecords(list["elements"]).forEach((entry, index) => {
    const isNumbered = list["style"] === "ordered";
    body.append("text", chatListMarker(indent, isNumbered ? firstNumber + index : undefined));
    appendSpans({ body, kind: "text", lineIndent: chatListContinuation(indent) }, entry, names);
    body.append("text", "\n");
  });
}

function appendPart(body: ChatBodyBuilder, part: Fields, names: SlackNames): void {
  if (part["type"] === "rich_text_list") {
    appendList(body, part, names);
    return;
  }
  if (part["type"] === "rich_text_preformatted") {
    body.startCode(asString(part["language"]) || undefined);
    appendSpans({ body, kind: "code" }, part, names);
    return;
  }
  const kind = part["type"] === "rich_text_quote" ? "quote" : "text";
  appendSpans({ body, kind }, part, names);
  body.append(kind, "\n");
}

/** Adds the formatted text of a message. */
export function appendSlackRichText(
  body: ChatBodyBuilder,
  richText: Fields,
  names: SlackNames,
): void {
  for (const part of asRecords(richText["elements"])) appendPart(body, part, names);
}
