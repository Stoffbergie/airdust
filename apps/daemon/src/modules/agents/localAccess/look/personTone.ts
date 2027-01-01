import type { WritingPlace } from "../../scoped/scopedWriting.ts";
import { writeWithOwnWords } from "../tone/readTone.ts";
import { type Reader, readEntryText } from "./entryLines.ts";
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
  const place = findPlace(person, reader);
  const write = (room: number) => writePerson(person, room, reader);
  const { text, ownWords } = await writeWithOwnWords(place, write, reader);
  return joinParts([text, ownWords], "\n");
}
