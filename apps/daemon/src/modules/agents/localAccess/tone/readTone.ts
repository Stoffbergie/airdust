import { parseMailAddresses } from "@airdust/shared/mail/mailAddresses";
import { isForwardSubject, withoutHistory } from "@airdust/shared/mail/mailHistory";

import type { CloseReceiver, WritingPlace } from "../../scoped/scopedWriting.ts";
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
  /** Whether the answer shows some of their messages there already. */
  readonly isShown: boolean;
  /** What they said about it themselves. */
  readonly said: string | undefined;
  /** What they wrote there last. */
  readonly own: ReadonlyArray<string>;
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
): Promise<ReadonlyArray<string>> {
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
    .map(({ id, subject }) => withoutHistory(readWholeMail(id, reader), subject));
  return scoped.writing
    .leaveOutAssistants(accountId, written)
    .map((text) => withoutSignature(text, signature))
    .filter((text) => text !== "");
}

/** Reads what the person wrote to somebody, without what an assistant wrote for them. */
async function readOwnTexts(
  place: WritingPlace,
  shownIds: ReadonlyArray<string>,
  reader: Reader,
): Promise<ReadonlyArray<string>> {
  const { writing } = reader.scoped;
  const texts =
    place.kind === "mail"
      ? await readMailTo(place, reader)
      : writing.listOwnTexts(place.receiver, shownIds);
  return pickExamples(writing.leaveOutAssistants(place.accountId, texts));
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
    const texts = await readOwnTexts({ ...place, receiver }, [], reader);
    if (texts.length >= TEXTS_TO_OTHERS) return [{ name, texts: texts.slice(0, TEXTS_TO_OTHERS) }];
  }
  return [];
}

/** Finds how the person writes to somebody, besides what is shown of it already. */
async function readTone(
  place: WritingPlace,
  shownIds: ReadonlyArray<string>,
  reader: Reader,
): Promise<Tone> {
  const { writing } = reader.scoped;
  const said = writing.readTone(place);
  const shown = place.kind === "mail" ? 0 : writing.countOwn(place.receiver, shownIds);
  if (shown >= ENOUGH) return { isShown: true, said, own: [], near: [] };
  const own = (await readOwnTexts(place, shownIds, reader)).slice(0, ENOUGH - shown);
  const isNew = shown + own.length === 0;
  return {
    isShown: shown > 0,
    said,
    own,
    near: isNew ? await readTextsToOthers(place, reader) : [],
  };
}

function writeTone({ said, own, near }: Tone, { kind }: WritingPlace): string {
  const quoteAll = (texts: ReadonlyArray<string>) => texts.map(quoteExample).join(", ");
  const to = kind === "group" ? "in" : "to";
  return joinParts(
    [
      said === undefined ? "" : `The person said about them: ${quoteExample(said)}`,
      own.length === 0 ? "" : `The person wrote there before: ${quoteAll(own)}`,
      ...near.map(
        ({ name, texts }) => `The person wrote ${to} ${oneLine(name)}: ${quoteAll(texts)}`,
      ),
    ],
    "\n",
  );
}

/**
 * Gives a few of the person's own messages to somebody, for an answer about only them that shows
 * too few. Nothing where the connection may not write.
 */
export async function writeOwnWords(
  place: WritingPlace | undefined,
  shownIds: ReadonlyArray<string>,
  reader: Reader,
): Promise<string> {
  const { isAboutOne = false, scoped } = reader;
  if (!isAboutOne || place === undefined || scoped.levelIn(place.accountId) === "read") return "";
  const tone = await readTone(place, shownIds, reader);
  const words = writeTone(tone, place);
  if (tone.isShown || words !== "") scoped.writing.noteToneSeen(place);
  return words;
}

/**
 * Gives the same for the answer about a draft to somebody the assistant did not look at. Nothing
 * when nothing is known, as that is never a reason to ask the person.
 */
export async function describeTone(
  place: WritingPlace,
  reader: Reader,
): Promise<string | undefined> {
  const words = writeTone(await readTone(place, [], reader), place);
  if (words === "") return undefined;
  return `${words}\nIf your draft reads differently, change it with edit, and keep every fact, name and question`;
}
