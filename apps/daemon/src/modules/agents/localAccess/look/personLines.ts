import type { PersonOutcome } from "../../scoped/scopedPerson.ts";
import { type Entry, type Reader, readEntryList, readEntryText, writeEntry } from "./entryLines.ts";
import { writeEventLine } from "./eventLines.ts";
import { joinParts, quote, writeTime } from "./plainLines.ts";

const MESSAGES = 12;
const MEETINGS = 3;

export type OnePerson = Extract<PersonOutcome, { readonly found: "one" }>;

/** A line about something, and when it was. */
interface TimedLine {
  readonly at: string;
  readonly line: string;
}

function writeMessage(message: Entry, chatName: string, { scoped, now }: Reader): TimedLine {
  const at = readEntryText(message, "at");
  const id = scoped.shortenId("message", readEntryText(message, "id"));
  const from = `${readEntryText(message, "from")} in ${chatName}`;
  const line = `${id} ${joinParts([from, writeTime(at, now)])}: ${quote(readEntryText(message, "text"))}`;
  return { at, line };
}

/** Writes a mail from them. Its sender has the kind of thing behind the name. */
function writeTheirMail(mail: Entry, reader: Reader): TimedLine {
  const [from] = readEntryText(mail, "from").split(" · ");
  return { at: readEntryText(mail, "at"), line: writeEntry({ ...mail, from }, reader) };
}

/** Writes what is recent with one person as one list, whichever app it was in. */
export function writePerson(person: OnePerson, reader: Reader): string {
  const { name, email, mail, chats, inChannels, nextMeetings, lastMeetings } = person;
  const messages = [
    ...mail.map((one) => writeTheirMail(one, reader)),
    ...chats.flatMap((chat) =>
      readEntryList(chat, "messages").map((one) =>
        writeMessage(one, `direct chat, ${readEntryText(chat, "source")}`, reader),
      ),
    ),
    ...inChannels.map((one) => writeMessage(one, readEntryText(one, "chat"), reader)),
  ].toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const meetings = [...nextMeetings.slice(0, MEETINGS), ...lastMeetings.slice(0, 1)];
  const isCut = messages.length > MESSAGES;
  return joinParts(
    [
      joinParts([name, email]),
      email === undefined
        ? "Their address is not known, so mail and most meetings are left out."
        : "",
      ...messages.slice(0, MESSAGES).map(({ line }) => line),
      messages.length === 0 ? "Nothing from the last 30 days." : "",
      isCut ? `[more: look ${JSON.stringify(`from:${email ?? quote(name)}`)}]` : "",
      meetings.length === 0 ? "" : "Meetings, the next ones and the last:",
      ...meetings.map((meeting) => writeEventLine(meeting, reader)),
    ],
    "\n",
  );
}
