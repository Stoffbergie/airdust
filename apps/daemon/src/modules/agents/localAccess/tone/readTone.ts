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
/** As many are looked through for some to the same kind of receiver. */
const MAILS_COMPARED = 40;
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

const readAddress = (person: string) =>
  (parseMailAddresses(person).addresses[0]?.address ?? "").toLowerCase();

/** Finds all mails of the person in some conversations, as a search gives only one of each. */
function listOwnMailsIn(
  conversations: ReadonlyArray<OwnMail>,
  isReceiver: (address: string) => boolean,
  { scoped }: Reader,
): ReadonlyArray<OwnMail> {
  return conversations.flatMap(({ id, subject }) => {
    const mail = scoped.read({ id, offset: undefined, limit: undefined, isFull: false });
    return readEntryList(mail ?? {}, "messages")
      .filter(
        (one) =>
          scoped.writing.isOwnAddress(readAddress(readEntryText(one, "from"))) &&
          readEntryTexts(one, "to").some((to) => isReceiver(readAddress(to))),
      )
      .map((one) => ({ id: readEntryText(one, "id"), subject }))
      .toReversed();
  });
}

/** Finds the mails the person wrote last from an account, or only those to one address. */
async function findOwnMails(
  { accountId, receiver }: { readonly accountId: string; readonly receiver?: string },
  { scoped }: Reader,
): Promise<ReadonlyArray<OwnMail>> {
  const people = { name: "", names: [], addresses: [receiver ?? ""], chatIds: [], authors: [] };
  const { results } = await scoped.search({
    query: "",
    from: "me",
    people: receiver === undefined ? undefined : people,
    kind: "mail",
    accountIds: [accountId],
    page: { offset: 0, limit: receiver === undefined ? MAILS_COMPARED : MAILS_READ },
  });
  return results
    .map((mail) => ({ id: readEntryText(mail, "id"), subject: readEntryText(mail, "title") }))
    .filter(({ subject }) => !isForwardSubject(subject));
}

/** Reads only the person's own words of some mails. */
function readMails(
  accountId: string,
  mails: ReadonlyArray<OwnMail>,
  reader: Reader,
): ReadonlyArray<OwnMessageText> {
  const { signature } = reader.scoped.messages.describeText({ accountId, text: "" });
  return mails
    .map(({ id, subject }) => {
      const text = withoutHistory(readWholeMail(id, reader), subject);
      return { id, text: withoutSignature(text, signature) };
    })
    .filter(({ text }) => text !== "");
}

/** Leaves out what an assistant wrote, unless the person saw it and too few are their own. */
function pickOwn(
  accountId: string,
  sent: ReadonlyArray<OwnMessageText>,
  { scoped }: Reader,
): ReadonlyArray<OwnMessageText> {
  const own = scoped.writing.leaveOutAssistants(accountId, sent);
  if (own.length >= ENOUGH) return own;
  const seen = scoped.writing.leaveOutAssistants(accountId, sent, { isSeenKept: true });
  return [...own, ...seen.filter((message) => !own.includes(message))].slice(0, ENOUGH);
}

/** Reads mails, the newest first, until enough of them are in the person's own words. */
function readOwnMails(
  accountId: string,
  mails: ReadonlyArray<OwnMail>,
  reader: Reader,
): ReadonlyArray<OwnMessageText> {
  const sent: Array<OwnMessageText> = [];
  for (let start = 0; start < mails.length; start += MAILS_READ) {
    sent.push(...readMails(accountId, mails.slice(start, start + MAILS_READ), reader));
    const own = reader.scoped.writing.leaveOutAssistants(accountId, sent);
    if (own.length >= ENOUGH) return own;
  }
  return pickOwn(accountId, sent, reader);
}

/** Reads what the person sent to somebody, newest first and their own words before others. */
async function readOwn(
  { accountId, receiver, kind }: WritingPlace,
  reader: Reader,
): Promise<ReadonlyArray<OwnMessageText>> {
  if (kind !== "mail") {
    return pickOwn(accountId, reader.scoped.writing.listOwnMessages(receiver), reader);
  }
  const found = await findOwnMails({ accountId, receiver }, reader);
  const isReceiver = (address: string) => address === receiver;
  const mails = found.length >= ENOUGH ? found : listOwnMailsIn(found, isReceiver, reader);
  return readOwnMails(accountId, mails, reader);
}

/** Reads a little of the newest mails to the same kind of receiver, or else to anyone. */
async function readRecentMails(
  { accountId, receiver }: WritingPlace,
  reader: Reader,
): Promise<ReadonlyArray<TextsToOther>> {
  const { scoped } = reader;
  const wanted = scoped.writing.readMailKind(accountId, receiver);
  const isSameKind = (address: string) =>
    address !== "" && scoped.writing.readMailKind(accountId, address) === wanted;
  const recent = await findOwnMails({ accountId }, reader);
  const readExamples = (mails: ReadonlyArray<OwnMail>) => {
    const texts = readOwnMails(accountId, mails, reader).map(({ text }) => text);
    return pickExamples(texts).slice(0, TEXTS_TO_OTHERS);
  };
  const same = readExamples(listOwnMailsIn(recent, isSameKind, reader));
  if (same.length === TEXTS_TO_OTHERS) return [{ name: `others, each ${wanted}`, texts: same }];
  const any = readExamples(recent);
  return any.length === 0 ? [] : [{ name: "others", texts: any }];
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
  return place.kind === "mail" ? readRecentMails(place, reader) : [];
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
      missing.length === 0 ? "" : `The person sent there before: ${quoteAll(missing)}`,
      ...near.map(
        ({ name, texts }) => `The person wrote ${to} ${oneLine(name)}: ${quoteAll(texts)}`,
      ),
    ],
    "\n",
  );
}

/** Stands beside the person's own messages in a look at one person or chat, and nowhere else. */
const WRITE_LIKE_THIS = "Write like this: the same length, greeting, closing and punctuation.";

function adviseOn({ own, near }: Tone, { isSearch = false }: Reader): string {
  const hasExamples = own.length > 0 || near.length > 0;
  return hasExamples && !isSearch ? WRITE_LIKE_THIS : "";
}

/** A part of an answer about one person or chat, and which messages are in there. */
interface ShownPart {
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
  const isLeftOut = place === undefined || scoped.levelIn(place.accountId) === "read";
  if (!isAboutOne && !isLeftOut) reader.placesShown?.push({ place, shownIds: usual.shownIds });
  if (!isAboutOne || isLeftOut) return { ...usual, ownWords: "" };
  const tone = await readTone(place, reader);
  const advice = adviseOn(tone, reader);
  const writeWords = (shownIds: ReadonlyArray<string>) =>
    joinParts([writeTone(tone, place, shownIds), advice], "\n");
  let part = usual;
  let ownWords = writeWords(part.shownIds);
  for (let cuts = 0; cuts < ENOUGH && ownWords !== ""; cuts += 1) {
    part = write(ownWords.length);
    const next = writeWords(part.shownIds);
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
  return writeTone(await readTone(place, reader), place, []) || undefined;
}
