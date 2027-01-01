import { parseMailAddresses } from "@airdust/shared/mail/mailAddresses";
import { isForwardSubject, withoutHistory } from "@airdust/shared/mail/mailHistory";

import type { ScopedDb } from "../../scoped/ScopedDb.ts";
import type { CloseReceiver, WritingPlace } from "../../scoped/scopedWriting.ts";
import { type Reader, readEntryList, readEntryText, readEntryTexts } from "../look/entryLines.ts";
import { readWholeMail } from "../look/openMail.ts";
import { joinParts, oneLine } from "../look/plainLines.ts";
import { describeWriting, pickExamples, quoteExample } from "./writingFacts.ts";

/** From this many texts on it is known how the person writes to somebody. */
const ENOUGH = 3;
const MAILS_READ = 8;
const CLOSE_RECEIVERS_USED = 2;
const SENT_FROM_PHONE = /^sent from my .*$|^gestuur vanaf my .*$/i;

const GUIDE =
  "Write like this: the same length, greeting, closing and punctuation. Do not copy what the examples say.";

/** How the person writes to somebody, and how sure that is. */
export type Tone =
  | { readonly state: "known"; readonly texts: ReadonlyArray<string> }
  | {
      readonly state: "said";
      readonly words: string;
      readonly texts: ReadonlyArray<string>;
    }
  | {
      readonly state: "guess";
      readonly texts: ReadonlyArray<string>;
      readonly from: ReadonlyArray<string>;
    }
  | { readonly state: "unknown" };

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
async function readOwnTexts(place: WritingPlace, reader: Reader): Promise<ReadonlyArray<string>> {
  const { writing } = reader.scoped;
  const texts =
    place.kind === "mail" ? await readMailTo(place, reader) : writing.listOwnTexts(place.receiver);
  return writing.leaveOutAssistants(place.accountId, texts);
}

/** Guesses from how the person writes to those who are close to somebody. */
async function guessTone(place: WritingPlace, reader: Reader): Promise<Tone> {
  const { writing } = reader.scoped;
  const close: ReadonlyArray<CloseReceiver> =
    place.kind === "mail" ? writing.listCloseAddresses(place) : writing.listCloseChats(place);
  const written = await Promise.all(
    close.map(async ({ receiver, name }) => ({
      name,
      texts: await readOwnTexts({ ...place, receiver }, reader),
    })),
  );
  const used = written.filter(({ texts }) => texts.length >= ENOUGH).slice(0, CLOSE_RECEIVERS_USED);
  if (used.length === 0) return { state: "unknown" };
  return {
    state: "guess",
    texts: used.flatMap(({ texts }) => texts.slice(0, MAILS_READ)),
    from: used.map(({ name }) => oneLine(name)),
  };
}

/** Finds how the person writes to somebody: from what they wrote, said, or write to others. */
export async function readTone(place: WritingPlace, reader: Reader): Promise<Tone> {
  const texts = await readOwnTexts(place, reader);
  if (texts.length >= ENOUGH) return { state: "known", texts };
  const words = reader.scoped.writing.readTone(place);
  return words === undefined ? guessTone(place, reader) : { state: "said", words, texts };
}

function describeSource(tone: Exclude<Tone, { readonly state: "unknown" }>, name: string): string {
  if (tone.state === "known") {
    return `How the person writes to ${name}, from ${String(tone.texts.length)} of their own messages:`;
  }
  if (tone.state === "said") {
    return `The person hardly wrote to ${name} yet, and said how they talk to them: "${oneLine(tone.words).replaceAll('"', "'")}".`;
  }
  return `The person hardly wrote to ${name} yet. This is a guess, from how they write to ${tone.from.join(" and ")}:`;
}

/** What to ask the person when nothing tells how they write to somebody. */
export function askForTone({ name, kind }: WritingPlace): string {
  const question =
    kind === "group"
      ? `how they talk in ${oneLine(name)}`
      : `who ${oneLine(name)} is to them and how they would talk to them`;
  return `Airdust does not know how the person writes here, as they hardly did yet. Ask them one short question, ${question}, and give their answer in tone with your message (on the command line: --tone before the command). Do not make the answer up`;
}

/** Writes how the person writes to somebody, for whoever is about to write for them. */
function writeTone(tone: Tone, place: WritingPlace): string {
  if (tone.state === "unknown") return `${askForTone(place)}.`;
  const { texts } = tone;
  return joinParts(
    [
      describeSource(tone, oneLine(place.name)),
      texts.length === 0 ? "" : `${describeWriting(texts)}.`.replace(/^u/, "U"),
      ...pickExamples(texts).map(quoteExample),
      GUIDE,
    ],
    "\n",
  );
}

/** Says in one line how a message should read, for an answer about that message. */
export function summarizeTone(tone: Tone, canBeEdited: boolean): string | undefined {
  if (tone.state === "unknown" || tone.texts.length === 0) return undefined;
  const whose = tone.state === "guess" ? `to ${tone.from.join(" and ")}, as a guess` : "there";
  return `How the person writes ${whose}: ${describeWriting(tone.texts)}`.concat(
    canBeEdited ? ". If yours reads differently, change it with edit" : "",
  );
}

/** Whether a connection may write drafts there, as it needs no examples where it only reads. */
const mayWriteTo = ({ accountId }: WritingPlace, scoped: ScopedDb): boolean =>
  scoped.levelIn(accountId) !== "read";

/** Gives how the person writes somewhere, when the connection may write there. */
export async function describeTone(
  place: WritingPlace | undefined,
  reader: Reader,
): Promise<string> {
  if (place === undefined || !mayWriteTo(place, reader.scoped)) return "";
  return writeTone(await readTone(place, reader), place);
}
