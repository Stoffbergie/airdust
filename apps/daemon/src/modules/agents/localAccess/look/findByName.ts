import { foldText } from "../../../search/searchText.ts";
import { findTopic } from "../../scoped/scopedSearchWords.ts";
import { describeSearch } from "../describeUse.ts";
import { type Entry, type Reader, readEntryText } from "./entryLines.ts";
import { openOne } from "./openItems.ts";
import { writePersonWithOwnWords } from "./personTone.ts";
import { joinParts } from "./plainLines.ts";
import type { Question } from "./question.ts";
import { FEW, RESULTS } from "./resultLines.ts";
import { isOwnName, isWithSelf, meansOwnChat, MOST_CHATS } from "./searchQuestion.ts";

/** Opens the first of some chats, and names the others. */
async function openFirst(
  [chat, ...others]: ReadonlyArray<Entry>,
  reader: Reader,
): Promise<string | undefined> {
  if (chat === undefined) return undefined;
  const opened = await openOne(readEntryText(chat, "id"), reader);
  const ids = others.map((one) => reader.scoped.shortenId("chat", readEntryText(one, "id")));
  const note = ids.length === 0 ? "" : `Other chats with this name: ${ids.join(", ")}`;
  return opened && joinParts([opened, note], "\n\n");
}

/** Opens the chat that is called exactly this, unless it is a direct one, which a person has. */
async function openChatCalled(name: string, reader: Reader): Promise<string | undefined> {
  const wanted = foldText(name).replace(/^#/, "");
  const isOwnMeant = meansOwnChat(name);
  const called = isOwnMeant ? undefined : wanted;
  const { items } = reader.scoped.listChats({ offset: 0, limit: MOST_CHATS, called });
  const isExact = (one: Entry) =>
    readEntryText(one, "name").toLowerCase() === name.toLowerCase().replace(/^#/, "");
  const isCalledThis = (one: Entry) =>
    isWithSelf(one)
      ? isOwnMeant || isOwnName(one, wanted)
      : one["kind"] !== "direct message" && foldText(readEntryText(one, "name")) === wanted;
  const chats = items.filter(isCalledThis);
  return openFirst(
    chats.toSorted((a, b) => Number(isExact(b)) - Number(isExact(a))),
    reader,
  );
}

/** Opens the chat the person has with themselves when this is a part of their name. */
async function openOwnChat(name: string, reader: Reader): Promise<string | undefined> {
  const page = { offset: 0, limit: MOST_CHATS, called: foldText(name) };
  return openFirst(reader.scoped.listChats(page).items.filter(isWithSelf), reader);
}

/** Whether these are whole words of a name, or an address, as the start of one can be any word. */
function isCalled(
  person: { readonly name?: unknown; readonly email?: unknown },
  who: string,
): boolean {
  const names = foldText(String(person.name)).split(" ");
  const isAddress = String(person.email).toLowerCase() === who.toLowerCase();
  return (
    isAddress ||
    foldText(who)
      .split(" ")
      .every((word) => names.includes(word))
  );
}

/** Tells what is recent with the person that is called this, the one heard from last if several. */
async function findPerson(who: string, reader: Reader, nowMs: number): Promise<string | undefined> {
  const { scoped } = reader;
  const outcome = await scoped.readPerson({ who, nowMs, limit: RESULTS });
  scoped.recordUse(describeSearch({ query: who }));
  if (outcome.found === "nobody") return undefined;
  if (outcome.found === "one") {
    return isCalled(outcome, who) ? writePersonWithOwnWords(outcome, reader) : undefined;
  }
  const choices = outcome.choices.filter((one) => isCalled(one, who));
  const heardAt = (one: Entry) => Date.parse(readEntryText(one, "lastHeardFrom")) || 0;
  const [first, ...others] = choices.toSorted((a, b) => heardAt(b) - heardAt(a));
  if (first === undefined) return undefined;
  const likelyWho = readEntryText(first, "who");
  const likely = await scoped.readPerson({ who: likelyWho, nowMs, limit: RESULTS });
  if (likely.found !== "one") return undefined;
  if (others.length === 0) return writePersonWithOwnWords(likely, reader);
  const names = others.map((one) =>
    joinParts([readEntryText(one, "name"), readEntryText(one, "who")], " "),
  );
  return `${await writePersonWithOwnWords(likely, reader)}\nOthers with this name: ${names.slice(0, FEW).join(", ")}`;
}

/** Finds a chat or a person when the question is about nothing more than their name. */
export async function findByName(
  { words, allWords, times, skip, hasAlternatives }: Question,
  nowMs: number,
  reader: Reader,
): Promise<string | undefined> {
  const hasTimeLimit = times.length > 0 && words === allWords;
  if (words === "" || words.includes('"') || hasTimeLimit || skip > 0) return undefined;
  if (hasAlternatives) return undefined;
  const name = findTopic(allWords);
  if (name === "") return undefined;
  const chat = (await openChatCalled(allWords, reader)) ?? (await openChatCalled(name, reader));
  return chat ?? (await findPerson(name, reader, nowMs)) ?? openOwnChat(name, reader);
}
