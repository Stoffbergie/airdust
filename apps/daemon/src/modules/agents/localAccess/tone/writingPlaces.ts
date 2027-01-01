import { parseMailAddresses } from "@airdust/shared/mail/mailAddresses";

import type { ScopedDb } from "../../scoped/ScopedDb.ts";
import type { WritingPlace } from "../../scoped/scopedWriting.ts";

/** Whether two are the same chat or address in the same account. */
export function isSamePlace(one: WritingPlace, other: WritingPlace): boolean {
  return one.accountId === other.accountId && one.receiver === other.receiver;
}

/** Finds the chat, or the person by mail, that an answer to something goes to. */
export function findPlaceToAnswer(id: string, scoped: ScopedDb): WritingPlace | undefined {
  return scoped.writing.isChat(id)
    ? scoped.writing.findChatPlace(id)
    : scoped.writing.findMailPlace(id);
}

interface NewMessage {
  readonly to: string;
  readonly subject: string;
  readonly accountId: string | undefined;
}

/** Finds the chat or address a new message is for. Nothing for a mail that cannot be written yet. */
export function findPlaceToWrite(
  { to, subject, accountId }: NewMessage,
  scoped: ScopedDb,
): WritingPlace | undefined {
  if (scoped.writing.isChat(to)) return scoped.writing.findChatPlace(to);
  const [person] = parseMailAddresses(to).addresses;
  const mailAccounts = scoped.accounts.filter(
    ({ id, source }) => source === "mail" && id === (accountId ?? id),
  );
  const [only] = mailAccounts;
  if (person === undefined || subject === "") return undefined;
  if (only === undefined || mailAccounts.length > 1) return undefined;
  const receiver = person.address.toLowerCase();
  return { accountId: only.id, kind: "mail", receiver, name: person.name || receiver };
}
