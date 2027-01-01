// @effect-diagnostics globalDate:off
import { isSameShownMessage } from "@airdust/shared/mail/mailMessageId";

import type { ScopedItem } from "./scoped/ScopedItem.ts";
import { excerpt } from "./scoped/scopedPages.ts";

const LONGEST_MESSAGE = 4_000;
const LONGEST_COPY = 30_000;
const LONGEST_EXTRACT = 80;

/** A message as `read` gives it, for mail and chats alike. */
interface CopiedMessage {
  readonly id: string;
  readonly from: string;
  readonly at: string;
  readonly text: string;
  readonly to?: ReadonlyArray<string> | undefined;
  readonly cc?: ReadonlyArray<string> | undefined;
  readonly deleted?: boolean | undefined;
  readonly historyLeftOut?: boolean | undefined;
  readonly textCutShort?: boolean | undefined;
  readonly notFullyDownloaded?: boolean | undefined;
  readonly attachments?: ReadonlyArray<string> | undefined;
}

interface CopiedLink {
  readonly link: string;
  readonly from: string;
  readonly at: string;
}

interface CopyPlace {
  /** What the person chose. */
  readonly ids: ReadonlyArray<string>;
  readonly accountName: string;
}

const KIND_NAMES: Readonly<Record<ScopedItem["kind"], string>> = {
  mail: "Mail",
  chat: "Chat",
  event: "Event",
  note: "Note",
  reminder: "Reminder",
  draft: "Draft",
};

/** What is said about something that has no messages, in this order. */
const DETAILS = [
  ["state", "Status"],
  ["answers", "Answers"],
  ["start", "Starts"],
  ["end", "Ends"],
  ["dueAt", "Due"],
  ["list", "List"],
  ["calendar", "Calendar"],
  ["location", "Where"],
  ["organizer", "Organiser"],
  ["joinUrl", "Call"],
  ["link", "Link"],
  ["myResponse", "My answer"],
  ["notes", "Notes"],
  ["text", "Text"],
] as const;

export function listMessages(item: ScopedItem | undefined): ReadonlyArray<CopiedMessage> {
  return (item?.["messages"] as ReadonlyArray<CopiedMessage> | undefined) ?? [];
}

/** Writes `2026-12-08T10:30:00+02:00` as `2026-12-08 10:30 +02:00`, and a day as it is. */
function writeTime(at: string): string {
  return [at.slice(0, 16).replace("T", " "), at.slice(19)].filter(Boolean).join(" ");
}

/** Says what is missing from the text of a mail. */
function listGaps(message: CopiedMessage): ReadonlyArray<string> {
  return [
    message.textCutShort === true ? "[cut short]" : "",
    message.historyLeftOut === true ? "[quoted older mails left out]" : "",
    message.notFullyDownloaded === true ? "[not fully downloaded]" : "",
  ].filter(Boolean);
}

function shorten(text: string): string {
  if (text.length <= LONGEST_MESSAGE) return text;
  return `${text.slice(0, LONGEST_MESSAGE).toWellFormed()} [cut short]`;
}

function writeMessage(message: CopiedMessage, isChosen: boolean): string {
  const to = message.to?.length ? ` to ${message.to.join(", ")}` : "";
  const cc = message.cc?.length ? `, cc ${message.cc.join(", ")}` : "";
  const mark = isChosen ? ">>> THIS ONE: " : "";
  const files = message.attachments?.length
    ? `\n[Files, not copied: ${message.attachments.join(", ")}]`
    : "";
  const wording = isChosen ? message.text : shorten(message.text);
  const text = message.deleted === true ? "[deleted]" : wording;
  const body = [text, ...listGaps(message)].join("\n");
  return `${mark}${writeTime(message.at)} ${message.from}${to}${cc}:\n${body}${files}`;
}

/** Leaves out the oldest messages nobody chose until the rest fits. */
function writeMessages(messages: ReadonlyArray<CopiedMessage>, chosenIds: ReadonlySet<string>) {
  const written = messages.map((message) => ({
    isChosen: chosenIds.has(message.id),
    text: writeMessage(message, chosenIds.has(message.id)),
  }));
  let length = written.reduce((sum, { text }) => sum + text.length, 0);
  const kept = written.filter(({ isChosen, text }) => {
    const isLeftOut = length > LONGEST_COPY && !isChosen;
    if (isLeftOut) length -= text.length;
    return !isLeftOut;
  });
  const leftOut = written.length - kept.length;
  const note = leftOut === 0 ? [] : [`[${String(leftOut)} older messages left out for length]`];
  return { lines: [...note, ...kept.map(({ text }) => text)], messageCount: kept.length };
}

/** Says that the conversation goes on before or after what was read of it. */
function listUnreadPages(item: ScopedItem) {
  const hasEarlier =
    item["hasEarlierMessages"] === true || Number(item["earlierMessagesLeftOut"]) > 0;
  const hasLater = item["hasLaterMessages"] === true || Number(item["laterMessagesLeftOut"]) > 0;
  return {
    before: hasEarlier ? ["[Earlier messages were not copied]"] : [],
    after: hasLater ? ["[Later messages were not copied]"] : [],
  };
}

function writeEarlierLinks(item: ScopedItem): ReadonlyArray<string> {
  const links = (item["earlierLinks"] as ReadonlyArray<CopiedLink> | undefined) ?? [];
  if (links.length === 0) return [];
  const lines = links.map(({ link, from, at }) => `- ${link} (${from}, ${writeTime(at)})`);
  return [["Links from before these messages, newest first:", ...lines].join("\n")];
}

function writeDetails(item: ScopedItem): ReadonlyArray<string> {
  const lines = DETAILS.flatMap(([key, name]) =>
    typeof item[key] === "string" && item[key] !== "" ? [`${name}: ${item[key]}`] : [],
  );
  const people = (["to", "cc"] as const).flatMap((key) => {
    const names = (item[key] as ReadonlyArray<string> | undefined) ?? [];
    return names.length === 0 ? [] : [`${key === "to" ? "To" : "Cc"}: ${names.join(", ")}`];
  });
  const steps = (item["steps"] as ReadonlyArray<string> | undefined) ?? [];
  const guests = Object.entries((item["attendees"] as Record<string, ReadonlyArray<string>>) ?? {});
  const writtenSteps = steps.length === 0 ? [] : [["Steps:", ...steps].join("\n")];
  return [
    ...(item["cancelled"] === true ? ["Cancelled"] : []),
    ...(item["completed"] === true ? ["Done"] : []),
    ...people,
    ...lines,
    ...writtenSteps,
    ...guests.map(([answer, people]) => `Guests, ${answer}: ${people.join(", ")}`),
  ];
}

/** Quotes the start of something on one line, without marks that could end the quote early. */
function quoteStart(text: string): string {
  return `"${excerpt(text.replaceAll(/\s+/g, " ").replaceAll('"', "'"), LONGEST_EXTRACT)}"`;
}

/** Says what a message is about: what was written in it, or else its files or what it quotes. */
function describeMessage({ text, deleted, attachments = [] }: CopiedMessage): string {
  if (deleted === true) return "a deleted message";
  const ownText = text.replaceAll(/^> .*$/gm, "").trim();
  const words = ownText || attachments.join(", ") || text.trim();
  return words === "" ? "a message without text" : quoteStart(words);
}

/** Says what was chosen: who said what, or what it is called. */
function describeChosen(item: ScopedItem, ids: ReadonlyArray<string>): string {
  const messages = listMessages(item);
  const chosen = messages.filter((one) => ids.some((id) => isSameShownMessage(one.id, id)));
  const message = chosen.at(0) ?? messages.at(-1);
  if (message === undefined) return `${KIND_NAMES[item.kind]} ${quoteStart(item.title)}`;
  const writeName = (name: string) => excerpt(name.replaceAll(/\s+/g, " "), LONGEST_EXTRACT);
  if (item.kind === "mail") {
    const withoutAddress = message.from.replace(/\s*<[^<>]*>$/, "") || message.from;
    return `Mail from ${writeName(withoutAddress)}: ${quoteStart(item.title)}`;
  }
  const others = chosen.length > 1 ? ` and ${String(chosen.length - 1)} more` : "";
  const place = item.title === message.from ? "" : ` in ${quoteStart(item.title)}`;
  return `${writeName(message.from)}${place}: ${describeMessage(message)}${others}`;
}

/**
 * Writes the one line that has an assistant open what was chosen in Airdust. What it is about comes
 * first, because the name of a new chat is made from its first words.
 */
export function writeReference(
  item: ScopedItem,
  { ids, shortId }: { readonly ids: ReadonlyArray<string>; readonly shortId: string },
): string {
  return `${describeChosen(item, ids)} (open ${shortId} in Airdust)`;
}

/** Writes who, where and when it is about, and all that was read of it. */
export function writeCopiedItem(item: ScopedItem, { ids, accountName }: CopyPlace) {
  const messages = listMessages(item);
  const chosenIds = new Set(ids);
  const names = [...new Set(messages.map(({ from }) => from))];
  const label = `${KIND_NAMES[item.kind]} in ${accountName}: ${item.title}`;
  const people = names.length === 0 ? [] : [`People: ${names.join(", ")}`];
  const { lines, messageCount } = writeMessages(messages, chosenIds);
  const unread = listUnreadPages(item);
  const content = [
    ...people,
    ...unread.before,
    ...lines,
    ...unread.after,
    ...writeEarlierLinks(item),
    ...writeDetails(item),
  ];
  return { label, content: content.join("\n\n"), messageCount };
}
