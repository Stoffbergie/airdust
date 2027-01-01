import { parseMailAddresses } from "@airdust/shared/mail/mailAddresses";
import { isForwardSubject, withoutHistory } from "@airdust/shared/mail/mailHistory";

import type { CloseReceiver, OwnMessageText, WritingPlace } from "../../scoped/scopedWriting.ts";
import { type Reader, readEntryList, readEntryText, readEntryTexts } from "../look/entryLines.ts";
import { readWholeMail } from "../look/openMail.ts";
import { joinParts, oneLine } from "../look/plainLines.ts";
import { pickExamples, quoteExample } from "./writingFacts.ts";

/** As many of their messages show how the person writes to somebody. */
const ENOUGH = 3;
const MAILS_READ = 8;
const TEXTS_TO_OTHERS = 2;
const SENT_FROM_PHONE = /^sent from my .*$|^gestuur vanaf my .*$/i;

/** What is known of how the person writes to somebody, as little as that may be. */
interface Tone {
  /** What they said about it themselves. */
  readonly said: string | undefined;
  /** What they wrote there last, newest first. */
  readonly own: ReadonlyArray<OwnMessageText>;
  /** What they wrote to others, when they never wrote there. */
  readonly near: ReadonlyArray<TextsToOther>;
}

interface TextsToOther {
  readonly name: string;
  readonly texts: ReadonlyArray<string>;
}

/** Cuts off the signature, which Apple Mail puts below and the person does not type. */
function withoutSignature(text: string, signature: string | undefined): string {
  const lines = text.split("\n");
  const [first] = (signature ?? "").split("\n").map(oneLine).filter(Boolean);
  const start = lines.findIndex((line) => {
    const words = oneLine(line);
    return words === "--" || SENT_FROM_PHONE.test(words) || words === first;
  });
  return (start < 0 ? lines : lines.slice(0, start)).join("\n").trim();
}

interface OwnMail {
  readonly id: string;
  readonly subject: string;
}

/** Finds all mails of the person in some conversations, as a search gives only one of each. */
function listOwnMailsIn(
  conversations: ReadonlyArray<OwnMail>,
  receiver: string,
  { scoped }: Reader,
): ReadonlyArray<OwnMail> {
  const readAddress = (person: string) => parseMailAddresses(person).addresses[0]?.address ?? "";
  return conversations.flatMap(({ id, subject }) => {
    const mail = scoped.read({ id, offset: undefined, limit: undefined, isFull: false });
    return readEntryList(mail ?? {}, "messages")
      .filter(
        (one) =>
          scoped.writing.isOwnAddress(readAddress(readEntryText(one, "from"))) &&
          readEntryTexts(one, "to").some((to) => readAddress(to).toLowerCase() === receiver),
      )
      .map((one) => ({ id: readEntryText(one, "id"), subject }))
      .toReversed();
  });
}

/** Reads what the person wrote to an address last, newest first and only their own words. */
async function readMailTo(
  { accountId, receiver }: Pick<WritingPlace, "accountId" | "receiver">,
  reader: Reader,
): Promise<ReadonlyArray<OwnMessageText>> {
  const { scoped } = reader;
  const { results } = await scoped.search({
    query: "",
    from: "me",
    people: { name: "", names: [], addresses: [receiver], chatIds: [], authors: [] },
    kind: "mail",
    accountIds: [accountId],
    page: { offset: 0, limit: MAILS_READ },
  });
  const { signature } = scoped.messages.describeText({ accountId, text: "" });
  const found = results
    .map((mail) => ({ id: readEntryText(mail, "id"), subject: readEntryText(mail, "title") }))
    .filter(({ subject }) => !isForwardSubject(subject));
  const mails = found.length >= ENOUGH ? found : listOwnMailsIn(found, receiver, reader);
  const written = mails
    .slice(0, MAILS_READ)
    .map(({ id, subject }) => ({ id, text: withoutHistory(readWholeMail(id, reader), subject) }));
  return scoped.writing
    .leaveOutAssistants(accountId, written)
    .map(({ id, text }) => ({ id, text: withoutSignature(text, signature) }))
    .filter(({ text }) => text !== "");
}

/** Reads what the person wrote to somebody, without what an assistant wrote for them. */
async function readOwn(
  place: WritingPlace,
  reader: Reader,
): Promise<ReadonlyArray<OwnMessageText>> {
  const { writing } = reader.scoped;
  const sent =
    place.kind === "mail"
      ? await readMailTo(place, reader)
      : writing.listOwnMessages(place.receiver);
  return writing.leaveOutAssistants(place.accountId, sent);
}

/** Reads a little of what the person wrote to those who are close to somebody. */
async function readTextsToOthers(
  place: WritingPlace,
  reader: Reader,
): Promise<ReadonlyArray<TextsToOther>> {
  const { writing } = reader.scoped;
  const close: ReadonlyArray<CloseReceiver> =
    place.kind === "mail" ? writing.listCloseAddresses(place) : writing.listCloseChats(place);
  for (const { receiver, name } of close) {
    const own = await readOwn({ ...place, receiver }, reader);
    const texts = pickExamples(own.map(({ text }) => text));
    if (texts.length >= TEXTS_TO_OTHERS) return [{ name, texts: texts.slice(0, TEXTS_TO_OTHERS) }];
  }
  return [];
}

/** Finds how the person writes to somebody: from what they said, wrote, or write to others. */
async function readTone(place: WritingPlace, reader: Reader): Promise<Tone> {
  const own = await readOwn(place, reader);
  return {
    said: reader.scoped.writing.readTone(place),
    own,
    near: own.length === 0 ? await readTextsToOthers(place, reader) : [],
  };
}

/** Writes what an answer lacks of how the person writes to somebody, besides what it shows. */
function writeTone(
  { said, own, near }: Tone,
  { kind }: WritingPlace,
  shownIds: ReadonlyArray<string>,
): string {
  const quoteAll = (texts: ReadonlyArray<string>) => texts.map(quoteExample).join(", ");
  const others = own.filter(({ id }) => !shownIds.includes(id)).map(({ text }) => text);
  const shown = own.length - others.length;
  const missing = pickExamples(others).slice(0, Math.max(0, ENOUGH - shown));
  const to = kind === "group" ? "in" : "to";
  return joinParts(
    [
      said === undefined ? "" : `The person said about them: ${JSON.stringify(oneLine(said))}`,
      missing.length === 0 ? "" : `The person wrote there before: ${quoteAll(missing)}`,
      ...near.map(
        ({ name, texts }) => `The person wrote ${to} ${oneLine(name)}: ${quoteAll(texts)}`,
      ),
    ],
    "\n",
  );
}

/** A part of an answer about one person or chat, and which messages are in there. */
interface ShownPart {
  readonly text: string;
  readonly shownIds: ReadonlyArray<string>;
}

/**
 * Writes an answer about one person or chat with a few of the person's own messages there, which
 * take the room of others when it shows too few. Nothing is added where the connection may not
 * write, or when the answer is about more.
 */
export async function writeWithOwnWords<Part extends ShownPart>(
  place: WritingPlace | undefined,
  write: (room: number) => Part,
  reader: Reader,
): Promise<Part & { readonly ownWords: string }> {
  const { isAboutOne = false, scoped } = reader;
  const usual = write(0);
  if (!isAboutOne || place === undefined || scoped.levelIn(place.accountId) === "read") {
    return { ...usual, ownWords: "" };
  }
  const tone = await readTone(place, reader);
  let part = usual;
  let ownWords = writeTone(tone, place, part.shownIds);
  for (let cuts = 0; cuts < ENOUGH && ownWords !== ""; cuts += 1) {
    part = write(ownWords.length);
    const next = writeTone(tone, place, part.shownIds);
    if (next === ownWords) break;
    ownWords = next;
  }
  const isToneShown = tone.own.length > 0 || ownWords !== "";
  if (isToneShown) scoped.writing.noteToneSeen(place);
  return { ...part, ownWords };
}

/**
 * Gives the same for the answer about a draft to somebody the assistant did not look at. Nothing
 * when nothing is known, as that is never a reason to ask the person.
 */
export async function describeTone(
  place: WritingPlace,
  reader: Reader,
): Promise<string | undefined> {
  const words = writeTone(await readTone(place, reader), place, []);
  if (words === "") return undefined;
  return `${words}\nIf your draft reads differently, change it with edit, and keep every fact, name and question`;
}
