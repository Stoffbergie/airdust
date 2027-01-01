import {
  type Entry,
  type Reader,
  readEntryBody,
  readEntryList,
  readEntryText,
  withNotes,
} from "./entryLines.ts";
import { joinParts, oneLine, writeDay, writeTime } from "./plainLines.ts";
import { writeTextPart } from "./textPart.ts";

const CHAT_LENGTH = 2300;
const SIDE_MESSAGE_LENGTH = 600;
/** A chat keeps this much of itself when something else needs its room. */
const LENGTH_KEPT = 600;

/** What was asked for: the short id it was opened by, and the message to start from. */
export interface OpenedConversation {
  readonly shortId: string;
  readonly messageId: string;
  readonly beside: { readonly messageId: string; readonly isAfter: boolean } | undefined;
  /** How many characters to leave for what is added to it. */
  readonly room?: number;
}

/** A chat or thread as it is given, and the messages of it that are in there. */
interface WrittenChat {
  readonly text: string;
  readonly messages: ReadonlyArray<Entry>;
}

/** Reads the names of the files of a message exactly, as they are found by them. */
function readEntryFiles(message: Entry): ReadonlyArray<string> {
  const files = message["attachments"];
  return Array.isArray(files) ? files.map(String) : [];
}

/** Writes the files of a message with the short ids they open by. */
export function writeFiles(message: Entry, { scoped }: Reader): string {
  const messageId = readEntryBody(message, "id");
  return readEntryFiles(message)
    .map((name) => `file ${scoped.shortenId("file", `${messageId}\n${name}`)} ${oneLine(name)}`)
    .join(", ");
}

/** Finds the messages around one of them that fit in an answer together. */
function pickAround(
  lines: ReadonlyArray<string>,
  focus: number,
  length: number,
): { readonly start: number; readonly end: number } {
  let start = focus;
  let end = focus + 1;
  let left = length - (lines[focus]?.length ?? 0);
  const fits = (line: string | undefined) => line !== undefined && line.length <= left;
  while (fits(lines[end]) || fits(lines[start - 1])) {
    if (fits(lines[end])) {
      left -= lines[end]?.length ?? 0;
      end += 1;
    }
    if (fits(lines[start - 1])) {
      left -= lines[start - 1]?.length ?? 0;
      start -= 1;
    }
  }
  return { start, end };
}

/** Finds the messages that fit when some of their room goes to something else. */
function pickWithRoom(lines: ReadonlyArray<string>, focus: number, room: number) {
  const usual = pickAround(lines, focus, CHAT_LENGTH);
  if (room === 0) return usual;
  const used = lines.slice(usual.start, usual.end).join("").length;
  return pickAround(lines, focus, Math.max(used - room, LENGTH_KEPT));
}

function writeMessage(
  message: Entry,
  {
    answered,
    isFocus,
    givenId,
  }: {
    readonly answered: Entry | undefined;
    readonly isFocus: boolean;
    /** The id it is given with, or nothing. */
    readonly givenId: string;
  },
  reader: Reader,
): string {
  const { scoped } = reader;
  const shortId = () => scoped.shortenId("message", readEntryBody(message, "id"));
  const replyTo = readEntryText(message, "replyTo");
  const answers =
    answered === undefined
      ? `answers ${replyTo === "" ? "" : scoped.shortenId("message", replyTo)}`
      : `answers ${readEntryText(answered, "from")} ${writeTime(readEntryText(answered, "at"), readEntryText(message, "at"))}`;
  const from = `${readEntryText(message, "at").slice(11, 16)} ${readEntryText(message, "from")}`;
  const line = withNotes(from, [
    givenId,
    replyTo === "" ? "" : answers,
    message["asked"] === true ? "asked for" : "",
    message["edited"] === true ? "edited" : "",
    message["deleted"] === true ? "deleted" : "",
    readEntryText(message, "reactions"),
    typeof message["replies"] === "number"
      ? `${String(message["replies"])} in thread ${shortId()}`
      : "",
    writeFiles(message, reader),
  ]);
  const text = readEntryBody(message, "text");
  const isLong = !isFocus && text.length > SIDE_MESSAGE_LENGTH;
  const part = isLong ? { length: SIDE_MESSAGE_LENGTH } : {};
  return `${line}: ${writeTextPart(text, text.length > SIDE_MESSAGE_LENGTH ? shortId() : "", part)}`;
}

function withDays(
  messages: ReadonlyArray<Entry>,
  lines: ReadonlyArray<string>,
  now: string,
): string {
  const days = messages.map((message) => writeDay(readEntryText(message, "at"), now));
  return lines
    .flatMap((line, index) => (days[index] === days[index - 1] ? [line] : [days[index], line]))
    .join("\n");
}

const readId = (message: Entry | undefined) => readEntryBody(message ?? {}, "id");

/** Writes the links from longer ago that belong with the message that was asked for. */
function writeEarlierLinks(chat: Entry, { now }: Reader): string {
  const lines = readEntryList(chat, "earlierLinks").map(
    (link) =>
      `  ${writeTime(readEntryText(link, "at"), now)} ${readEntryText(link, "from")}: ${readEntryText(link, "link")}`,
  );
  return lines.length === 0 ? "" : `Links from before:\n${lines.join("\n")}`;
}

/** Sorts out the messages of an answer: the start of its thread, and those the page is about. */
function readMessages(chat: Entry) {
  const all = readEntryList(chat, "messages");
  const threadId = readEntryBody(chat, "threadId");
  const starts = all.filter((message) => readId(message) === threadId);
  const farAway = all.filter((message) => message["fromFurtherAway"] === true);
  const messages = all.filter(
    (message) => readId(message) !== threadId && message["fromFurtherAway"] !== true,
  );
  return { all, starts, farAway, messages };
}

/** Picks the message a page starts from: the one asked for, or the one next to where it goes on. */
function pickFocus(
  messages: ReadonlyArray<Entry>,
  { messageId, beside }: OpenedConversation,
): number {
  if (beside?.isAfter === true) return 0;
  const asked =
    beside === undefined ? messages.findIndex((message) => readId(message) === messageId) : -1;
  return asked < 0 ? messages.length - 1 : asked;
}

/** Writes the messages of a chat or thread that fit, around the one that was asked for. */
export function writeChat(chat: Entry, opened: OpenedConversation, reader: Reader): WrittenChat {
  const { shortId } = opened;
  const { all, starts, farAway, messages } = readMessages(chat);
  const focus = pickFocus(messages, opened);
  const mayAct = reader.scoped.levelIn(readEntryText(chat, "accountId")) !== "read";
  const write = (message: Entry, isFocus: boolean) => {
    const answered = all.find((one) => readId(one) === readEntryBody(message, "replyTo"));
    const givenId = mayAct ? reader.scoped.shortenId("message", readId(message)) : "";
    return writeMessage(message, { answered, isFocus, givenId }, reader);
  };
  const lines = messages.map((message, index) => write(message, index === focus));
  const { start, end } = pickWithRoom(lines, focus, opened.room ?? 0);
  const shown = messages.slice(start, end);
  const goOn = (label: string, message: Entry | undefined, mark: string) =>
    `[${label}: open "${shortId}@${reader.scoped.shortenId("message", readId(message))}${mark}"]`;
  const isEmpty = messages.length === 0;
  const hasEarlier = start > 0 || chat["hasEarlierMessages"] === true;
  const hasLater = end < messages.length || chat["hasLaterMessages"] === true;
  const writeApart = (apart: ReadonlyArray<Entry>, isWhole: boolean) =>
    withDays(
      apart,
      apart.map((message) => write(message, isWhole)),
      reader.now,
    );
  const text = joinParts(
    [
      writeApart(starts, true),
      hasEarlier && !isEmpty ? goOn("earlier", shown[0], "") : "",
      isEmpty ? "No more messages here." : withDays(shown, lines.slice(start, end), reader.now),
      hasLater && !isEmpty ? goOn("later", shown.at(-1), "+") : "",
      farAway.length === 0
        ? ""
        : `Further away, but about the same:\n${writeApart(farAway, false)}`,
      writeEarlierLinks(chat, reader),
    ],
    "\n",
  );
  return { text, messages: [...starts, ...shown, ...farAway] };
}
