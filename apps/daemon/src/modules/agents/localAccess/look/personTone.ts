import type { WritingPlace } from "../../scoped/scopedWriting.ts";
import { writeOwnWords } from "../tone/readTone.ts";
import { type Reader, readEntryList, readEntryText } from "./entryLines.ts";
import { type OnePerson, writePerson } from "./personLines.ts";
import { joinParts } from "./plainLines.ts";

/** Finds where the person last was in touch with someone: in their chat, or else by mail. */
function findPlace(person: OnePerson, { scoped }: Reader): WritingPlace | undefined {
  const { name, email, chats, mail } = person;
  const [chat] = chats;
  if (chat !== undefined) return scoped.writing.findChatPlace(readEntryText(chat, "id"));
  const accountId = readEntryText(mail[0] ?? {}, "accountId");
  if (email === undefined || accountId === "") return undefined;
  return { accountId, receiver: email.toLowerCase(), name, kind: "mail" };
}

/** Writes what is recent with someone, and a few of the person's own words to them in there. */
export async function writePersonWithOwnWords(person: OnePerson, reader: Reader): Promise<string> {
  const shown = person.chats.flatMap((chat) => readEntryList(chat, "messages"));
  const shownIds = shown.map((message) => readEntryText(message, "id"));
  const ownWords = await writeOwnWords(findPlace(person, reader), shownIds, reader);
  return joinParts([writePerson(person, ownWords.length, reader), ownWords], "\n");
}
