// @effect-diagnostics globalDate:off
import type { ScopedItem } from "../store/ScopedItem.ts";

const LONGEST_MESSAGE = 4_000;
const LONGEST_COPY = 30_000;

/** A message as `read` gives it, for mail and chats alike. */
interface CopiedMessage {
  readonly id: string;
  readonly from: string;
  readonly at: string;
  readonly text: string;
  readonly to?: ReadonlyArray<string> | undefined;
  readonly cc?: ReadonlyArray<string> | undefined;
  readonly deleted?: boolean | undefined;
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

/** Writes `2026-12-08T10:30:00+02:00` as `2026-12-08 10:30`. */
function writeTime(at: string): string {
  return at.slice(0, 16).replace("T", " ");
}

function writeZone(at: string | undefined): string {
  return at === undefined ? "" : `Times are in UTC${at.slice(19)}.`;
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
  return `${mark}${writeTime(message.at)} ${message.from}${to}${cc}:\n${text}${files}`;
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
  return [...note, ...kept.map(({ text }) => text)];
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
  const steps = (item["steps"] as ReadonlyArray<string> | undefined) ?? [];
  const guests = Object.entries((item["attendees"] as Record<string, ReadonlyArray<string>>) ?? {});
  const writtenSteps = steps.length === 0 ? [] : [["Steps:", ...steps].join("\n")];
  return [
    ...lines,
    ...writtenSteps,
    ...guests.map(([answer, people]) => `Guests, ${answer}: ${people.join(", ")}`),
  ];
}

/** Names what was chosen, so that an assistant that can read here finds exactly that. */
function writeChosen(
  chosen: ReadonlyArray<CopiedMessage>,
  ids: ReadonlyArray<string>,
): ReadonlyArray<string> {
  if (chosen.length === 0) return [`Airdust id: ${ids.join(", ")}`];
  return chosen.map(({ id, from, at }) => `${from}, ${writeTime(at)}, Airdust id: ${id}`);
}

/** Writes who, where and when it is about, and all that was read of it. */
export function writeCopiedItem(item: ScopedItem, { ids, accountName }: CopyPlace) {
  const messages = listMessages(item);
  const chosenIds = new Set(ids);
  const chosen = messages.filter(({ id }) => chosenIds.has(id));
  const names = [...new Set(messages.map(({ from }) => from))];
  const label = [
    `${KIND_NAMES[item.kind]} in ${accountName}: ${item.title}`,
    ...writeChosen(chosen, ids),
    writeZone(messages[0]?.at ?? (item["start"] as string | undefined)),
  ];
  const people = names.length === 0 ? [] : [`People: ${names.join(", ")}`];
  const content = [
    ...people,
    ...writeMessages(messages, chosenIds),
    ...writeEarlierLinks(item),
    ...writeDetails(item),
  ];
  return { label: label.filter(Boolean).join("\n"), content: content.join("\n\n") };
}
